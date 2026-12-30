import { useI18n } from 'vue-i18n'

import { controlAt, formButtonOf, listRest, neighbourAt, rowPlaceOf } from '@/services/rowControl'
import { useItemsStore, type PendingRemoval } from '@/stores/items'
import { useToastsStore } from '@/stores/toasts'

/**
 * Removes items for every member without asking first: the checked items of
 * a list (design "markt2-erledigt-entfernen") or one item from its form.
 * The items disappear at once and a toast offers "Undo". The toast's clock
 * decides: undo shows the items again, every other end of the toast (time
 * out, closed, pushed out by a newer one) commits the removal. So hovering
 * the toast also holds the removal back, as undo must work as long as it is
 * offered.
 *
 * Both go through the outbox; a refusal reaches useItemRejections.
 *
 * The removal belongs to the stores, not to the view: leaving the list
 * before the toast ends still commits it.
 */
export function useRemoveItems() {
  const { t } = useI18n()
  const items = useItemsStore()
  const toasts = useToastsStore()

  // `fromKeyboard` moves the focus to "Undo" in the toast, as a keyboard
  // user would otherwise have to search for it; `focusAfterUndo` from there to
  // what came back, `focusAfterClose` to what is left.
  function offerUndo(
    removal: PendingRemoval,
    fromKeyboard: boolean,
    focusAfterUndo: () => HTMLElement | null,
    focusAfterClose?: () => HTMLElement | null,
  ) {
    const [only] = removal.items
    const count = removal.items.length
    toasts.show({
      kind: 'success',
      icon: 'trash',
      // One item is named, as the user may not remember which one it was.
      text:
        count === 1 && only
          ? t('list.done.removedOne', { name: only.name })
          : t('list.done.removed', { count }),
      actionLabel: t('list.done.undo'),
      focusAction: fromKeyboard,
      focusAfterAction: focusAfterUndo,
      focusAfterClose,
      onEnd: (reason) => (reason === 'action' ? removal.undo() : void removal.commit()),
    })
  }

  /**
   * Removes the checked items of the list; nothing happens without any. After
   * "Undo" the focus is on "Erledigt (n)", not on "Remove" next to it: a second
   * Enter would remove them again.
   */
  function removeChecked(listId: string, fromKeyboard = false) {
    const removal = items.startRemovingChecked(listId)
    if (removal) offerUndo(removal, fromKeyboard, listRest)
  }

  /**
   * Removes one item, open or checked; nothing happens if it is gone. After
   * "Undo" the focus is on its row, or on a neighbour if someone else deleted it
   * meanwhile. After × it is on the row that took its place, or on the one
   * before (#628).
   */
  function removeItem(itemId: string, fromKeyboard = false) {
    const button = formButtonOf(itemId)
    const place = button && rowPlaceOf(button)
    const removal = items.startRemovingItem(itemId)
    if (!removal) return
    offerUndo(
      removal,
      fromKeyboard,
      () => place && controlAt(place),
      () => place && neighbourAt(place),
    )
  }

  return { removeChecked, removeItem }
}
