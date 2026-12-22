import { computed, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useMediaQuery } from '@/composables/useMediaQuery'
import type { ItemGroupView } from '@/services/itemCategory/grouping'
import { useToastsStore } from '@/stores/toasts'

/** How long the row stays tinted after "Zeigen". */
export const SHOWN_ROW_MS = 3000

/**
 * How long closing the bottom sheet takes until the phone keyboard is gone.
 * Until then the browser still reports the small screen above the keyboard.
 */
export const AFTER_DIALOG_MS = 400

/** The part of the screen that shows rows, in the coordinates of getBoundingClientRect(). */
export interface VerticalArea {
  top: number
  bottom: number
}

/** A row of the grouped view, as far as "Zeigen" needs it. */
export interface AddedItemRow {
  element: HTMLElement
  focus: (options: FocusOptions) => void
}

interface Options {
  /** What the grouped view shows; null for a flat list, which gets no message. */
  groups: () => readonly ItemGroupView[] | null
  rowOf: (itemId: string) => AddedItemRow | undefined
  area: () => VerticalArea
}

const nextFrame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

/**
 * Where a row is that is not in sight, or null if it is. In sight is a whole
 * row, or one that is higher than the area and fills it.
 */
function sideOutOfSight(row: DOMRect, area: VerticalArea): 'above' | 'below' | null {
  const visible = Math.min(row.bottom, area.bottom) - Math.max(row.top, area.top)
  // Positions have fractions, so a row right at the edge may miss a bit.
  if (visible >= Math.min(row.height, area.bottom - area.top) - 1) return null
  return row.top < area.top ? 'above' : 'below'
}

/**
 * Says where a new item went (#139, design "kat-neu-gelandet"): in the grouped
 * view it joins its group, which may be out of sight. The list does not scroll
 * by itself, as someone who types several items would lose their place each
 * time. A small message offers "Zeigen" instead; until it is pressed the focus
 * stays in the input, and with it the phone keyboard.
 *
 * There is one message at most, about the item added last. It goes away as
 * soon as there is no row left to show: the item was deleted, checked off or
 * moved, or the list switched. If the item gets another name or category, the
 * message follows.
 */
export function useAddedItem(options: Options) {
  const { t } = useI18n()
  const toasts = useToastsStore()
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

  // Added, but its row was not looked at yet.
  let pendingId: string | null = null
  const message = ref<{ itemId: string; toastId: number } | null>(null)
  /** The item whose row is tinted, as the user asked to see it. */
  const shownId = ref<string | null>(null)
  let shownTimer: ReturnType<typeof setTimeout> | undefined

  const groupOf = (itemId: string) =>
    options.groups()?.find((group) => group.items.some((item) => item.id === itemId))

  function dismiss() {
    pendingId = null
    if (message.value) toasts.close(message.value.toastId)
  }

  function show(itemId: string) {
    const row = options.rowOf(itemId)
    if (!row) return
    clearTimeout(shownTimer)
    shownId.value = itemId
    shownTimer = setTimeout(() => (shownId.value = null), SHOWN_ROW_MS)
    // Two steps: focus() alone jumps, and only as far as it has to.
    row.focus({ preventScroll: true })
    row.element.scrollIntoView({
      block: 'center',
      behavior: reducedMotion.value ? 'auto' : 'smooth',
    })
  }

  /**
   * Call it with every single item the user adds themselves. `afterDialog`: from
   * a dialog that is closing.
   */
  async function itemAdded(itemId: string, { afterDialog = false } = {}): Promise<void> {
    dismiss()
    if (!options.groups()) return
    pendingId = itemId
    if (afterDialog) await new Promise((resolve) => setTimeout(resolve, AFTER_DIALOG_MS))
    // A row that comes in above pushes the others down; the browser scrolls
    // along to keep them in place, but only as it draws the next frame.
    await nextFrame()
    await nextFrame()
    if (pendingId !== itemId) return
    pendingId = null

    const group = groupOf(itemId)
    const item = group?.items.find((i) => i.id === itemId)
    const row = options.rowOf(itemId)
    if (!group || !item || !row) return
    const side = sideOutOfSight(row.element.getBoundingClientRect(), options.area())
    if (!side) return

    // Without headings (everything is in "other") the category tells nothing.
    const headings = options.groups()!.length > 1 || group.category !== 'other'
    const toastId = toasts.show({
      kind: 'hint',
      text: item.name,
      detail: headings ? t(`itemCategories.${group.category}`) : undefined,
      actionLabel: t('list.added.show'),
      actionIcon: side === 'above' ? 'arrowUp' : 'arrowDown',
      onEnd: (reason) => {
        message.value = null
        if (reason === 'action') show(itemId)
      },
    })
    // A full stack does not take it.
    if (toasts.toasts.some((toast) => toast.id === toastId)) message.value = { itemId, toastId }
  }

  // What the message says about the item; null if there is no row to show.
  const shownAs = computed(() => {
    const itemId = message.value?.itemId
    const group = itemId === undefined ? undefined : groupOf(itemId)
    return group ? `${group.category} ${group.items.find((i) => i.id === itemId)!.name}` : null
  })
  watch(shownAs, (now, before) => {
    if (!message.value || now === before) return
    if (now === null) dismiss()
    // Renamed or in another group: look again where the row is.
    else if (before !== null) void itemAdded(message.value.itemId)
  })

  onScopeDispose(() => {
    dismiss()
    clearTimeout(shownTimer)
  })

  return { itemAdded, dismiss, shownId }
}
