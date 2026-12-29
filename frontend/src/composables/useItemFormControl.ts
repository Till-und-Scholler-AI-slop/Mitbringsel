import { computed, inject, nextTick, provide, ref, watch, type InjectionKey } from 'vue'
import { useI18n } from 'vue-i18n'

import { CONTEXT_COLUMN_QUERY } from '@/components/list/contextColumn'
import { useCategoryChange } from '@/composables/useCategoryChange'
import type { NamedCategory } from '@/composables/useItemForm'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { useRemoveItems } from '@/composables/useRemoveItems'
import { controlAt, rowControlNow, rowPlaceOf, type RowPlace } from '@/services/rowControl'
import { useGroupsStore } from '@/stores/groups'
import { useItemsStore, type ItemChange } from '@/stores/items'
import { useListsStore } from '@/stores/lists'
import { useToastsStore } from '@/stores/toasts'
import type { Item, List, Unit } from '@/types/api'

/** What the form card offers to the control: moving the focus into its form. */
export interface ItemFormCardHandle {
  focusName(): void
}

/** What the overview card offers to the control: moving the focus into it. */
export interface OverviewCardHandle {
  focusStart(): void
}

/**
 * Which item form is open in the list view, and how it opens and closes: a
 * form for a new item (with the name typed into the quick-add bar) or for
 * editing an item. Below CONTEXT_COLUMN_QUERY the form is a dialog, from it on
 * a card in the context column next to the list. The card is always there:
 * "closed" means it shows an empty form for a new item. When the form closes
 * the control gives the focus back, also after a dialog where the browser
 * cannot.
 *
 * ListView creates it with provideItemFormControl; the parts of the view
 * that open the form (ListItems) or show it (ItemFormHost) take it with
 * useItemFormControl. The state belongs to the screen, not to the data, so
 * it lives as long as the view and not in a store.
 *
 * With an overview card above it (`hasOverview`) one of the two cards is
 * collapsed to a bar: the overview is open after loading and whenever the form
 * closes, the form opens for a new or edited item.
 *
 * `list` is the open list. Switching lists closes the form.
 */
function createItemFormControl(list: () => List | undefined, hasOverview: () => boolean) {
  const { t } = useI18n()
  const groups = useGroupsStore()
  const items = useItemsStore()
  const lists = useListsStore()
  const toasts = useToastsStore()
  const { removeItem } = useRemoveItems()
  const { changeCategory } = useCategoryChange()

  const columnMode = useMediaQuery(CONTEXT_COLUMN_QUERY)
  // Set by ItemFormHost while the card is shown.
  const card = ref<ItemFormCardHandle | null>(null)
  const overviewCard = ref<OverviewCardHandle | null>(null)
  // Which card of the column is open. Not remembered: the overview is open
  // after every load (ADR 0008).
  const expanded = ref<'overview' | 'form'>('overview')
  // Without an overview the form card is the only one and always open.
  const formExpanded = computed(() => !hasOverview() || expanded.value === 'form')
  // Where the focus goes back to when the form closes: what opened it, and
  // for a dialog its place in the list, as the row may be gone by then.
  let opener: HTMLElement | null = null
  let openerPlace: RowPlace | null = null

  // The form for a new item. The key changes with every opening and closing,
  // so the card starts afresh even if it showed a new item already.
  const newItemOpen = ref(false)
  const newItemName = ref('')
  const newItemQuantity = ref<number | undefined>(undefined)
  const newItemUnit = ref<Unit | undefined>(undefined)
  const newItemKey = ref(0)
  // The item whose form is open, and its name for the case that someone else
  // deletes it meanwhile.
  const editingId = ref<string | null>(null)
  let editingName = ''
  const editing = computed(() => (editingId.value ? items.byId(editingId.value) : undefined))

  // The card stays while the list is used beside it, so opening the form for
  // something else just switches it.
  function rememberOpener() {
    const active = document.activeElement
    const element = active instanceof HTMLElement && active !== document.body ? active : null
    if (element) opener = element
    // Safari does not focus a button on click: nothing to give back then.
    openerPlace = element && rowPlaceOf(element)
  }

  // Opens the form card and moves the focus into it. Its content is inert
  // while collapsed, so a card that was collapsed gets the focus after the
  // next render.
  async function showForm() {
    const wasCollapsed = !formExpanded.value
    expanded.value = 'form'
    if (wasCollapsed) await nextTick()
    card.value?.focusName()
  }

  function startEdit(item: Item) {
    rememberOpener()
    newItemOpen.value = false
    if (editingId.value === item.id) {
      void showForm()
      return
    }
    expanded.value = 'form'
    editingName = item.name
    editingId.value = item.id
  }

  // In the card, pressing "new item" while it already shows the form for a new
  // item and nothing was typed in the quick-add bar only moves the focus into
  // it: what was typed in the card stays. Otherwise the form starts afresh.
  function openNew(name: string, quantity?: number, unit?: Unit) {
    rememberOpener()
    if (columnMode.value && editingId.value === null && name === '' && quantity === undefined) {
      newItemOpen.value = true
      void showForm()
      return
    }
    expanded.value = 'form'
    editingId.value = null
    newItemName.value = name
    newItemQuantity.value = quantity
    newItemUnit.value = unit
    newItemKey.value++
    newItemOpen.value = true
  }

  // The link "create a new item instead" in the edit card: an empty form,
  // whatever was typed is dropped. The focus goes into the name, not back to
  // where the edit was opened from.
  function switchToNew() {
    opener = null
    editingId.value = null
    newItemName.value = ''
    newItemQuantity.value = undefined
    newItemUnit.value = undefined
    newItemKey.value++
    newItemOpen.value = true
    void showForm()
  }

  // The browser gives the focus back to what opened a dialog, but not if the
  // open dialog is taken out of the document (every end of editing except × and
  // Escape), nor if that button is gone. It goes to the row then, or to its
  // neighbour, never to the quick-add bar: a phone would open its keyboard.
  // The page does not scroll, as when the browser does it.
  async function focusAfterDialog() {
    const place = openerPlace
    openerPlace = null
    await nextTick()
    // Back already, or "Undo" in the toast has it.
    if (!place || document.activeElement !== document.body) return
    controlAt(place)?.focus({ preventScroll: true })
  }

  // In the card the focus goes back to where the form was opened from, if
  // that is still there (a deleted item takes its row along). `undoHasFocus`:
  // it goes to "Undo" in the toast instead.
  async function close({ undoHasFocus = false } = {}) {
    newItemOpen.value = false
    editingId.value = null
    newItemName.value = ''
    newItemQuantity.value = undefined
    newItemUnit.value = undefined
    newItemKey.value++
    expanded.value = 'overview'
    if (!columnMode.value) return focusAfterDialog()
    const target = opener
    opener = null
    if (undoHasFocus) return
    await nextTick()
    // Saving may have moved the row to another group of the grouped view.
    const back = target && rowControlNow(target)
    if (back) back.focus()
    else if (hasOverview()) overviewCard.value?.focusStart()
  }

  // The bar of the collapsed form card, or the collapse button of the
  // overview card. Neither resets the form: what was typed stays.
  function expandForm() {
    void showForm()
  }

  // The bar of the collapsed overview card, or the collapse button of the form
  // card.
  async function expandOverview() {
    expanded.value = 'overview'
    await nextTick()
    overviewCard.value?.focusStart()
  }

  // Deleting closes the form; the list offers undo in a toast.
  function removeEditing(fromKeyboard: boolean) {
    const id = editingId.value
    void close({ undoHasFocus: fromKeyboard })
    if (id) removeItem(id, fromKeyboard)
  }

  // Moving closes the form first, so the item leaving the list (at once,
  // with the pending change) is not taken for a deletion by someone else.
  // One update carries the move and the edited fields (ADR 0008). In card
  // mode the focus goes to the overview, as the row is gone; after a dialog to
  // the neighbour of the row.
  // A category picked in the form belongs to the name, so it is a change of
  // its own, with its own toast and undo; the target list need not be grouped.
  function moveEditing(target: List, change: ItemChange, category?: NamedCategory) {
    const id = editingId.value
    if (!id) return
    const name = change.name ?? editing.value?.name ?? editingName
    void close()
    void items.update(id, { ...change, listId: target.id })
    toasts.show({
      kind: 'success',
      text: t('list.itemForm.moved', { name, list: target.name }),
    })
    if (category) {
      void changeCategory(target.groupId, category.name, category.category, { itemId: id })
    }
  }

  // Registered before watch(editing) so switching lists clears editingId
  // before editing becomes undefined and would show the deleted toast.
  watch(
    () => list()?.id,
    () => {
      openerPlace = null
      newItemOpen.value = false
      editingId.value = null
      newItemName.value = ''
      newItemQuantity.value = undefined
      newItemUnit.value = undefined
      newItemKey.value++
    },
  )

  // Someone else deleted the item while its form was open, or moved it to
  // another list: the form has nothing left to save here, so it closes and
  // says why. An item that is gone but not deleted was moved to a list that
  // is not loaded. If the list or household itself went away, their own
  // toast explains it instead.
  watch(editing, (now, before) => {
    const current = list()
    const id = editingId.value
    if (
      !before ||
      !id ||
      !current ||
      lists.deletionOf(current.id) ||
      groups.departureOf(current.groupId)
    ) {
      return
    }
    if (now && now.listId === current.id) return
    editingId.value = null
    if (!columnMode.value) void focusAfterDialog()
    const moved = now !== undefined || !items.isDeleted(id)
    toasts.show({
      kind: 'info',
      text: t(moved ? 'list.itemForm.movedMeanwhile' : 'list.itemForm.deletedMeanwhile', {
        name: editingName,
      }),
    })
  })

  return {
    columnMode,
    card,
    overviewCard,
    expanded,
    formExpanded,
    newItemOpen,
    newItemName,
    newItemQuantity,
    newItemUnit,
    newItemKey,
    editingId,
    editing,
    startEdit,
    openNew,
    close,
    removeEditing,
    moveEditing,
    switchToNew,
    expandForm,
    expandOverview,
  }
}

export type ItemFormControl = ReturnType<typeof createItemFormControl>

// An InjectionKey is a unique Symbol that carries the type, so inject()
// returns an ItemFormControl and not `unknown`.
const ITEM_FORM_CONTROL: InjectionKey<ItemFormControl> = Symbol('itemFormControl')

/** Creates the control and hands it to all components below the caller. */
export function provideItemFormControl(
  list: () => List | undefined,
  hasOverview: () => boolean,
): ItemFormControl {
  const control = createItemFormControl(list, hasOverview)
  provide(ITEM_FORM_CONTROL, control)
  return control
}

/** The control of the surrounding list view. */
export function useItemFormControl(): ItemFormControl {
  const control = inject(ITEM_FORM_CONTROL)
  if (!control) throw new Error('useItemFormControl() needs provideItemFormControl() in a parent')
  return control
}
