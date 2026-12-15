import { nextTick } from 'vue'

import { keyboardTarget } from '@/services/sortDrag'

/** Where a move by key stopped: at the top, at the bottom, or not at an edge. */
export type SortEdge = 'top' | 'bottom' | null

export interface SortKeyboardOptions {
  /** The <ul> of the open items. */
  list: () => HTMLElement | null
  /** The IDs of the open items in the current order of the store. */
  openIds: () => string[]
  /** Moves the item to `toIndex` (items.reorder). */
  onMove: (itemId: string, toIndex: number) => void | Promise<void>
  /** Tells a screen reader the place of the item (1-based) after the key. */
  onAnnounce: (itemId: string, place: number, count: number, edge: SortEdge) => void
}

/**
 * Sorting the open items with the keyboard (issue #140): with the grip of a
 * row focused, ArrowUp and ArrowDown move the item by one place. The handler
 * goes on the <ul> once (event delegation) and only reacts to keys on a grip
 * (`[data-sort-grip]` inside a row with `data-sort-id`).
 */
export function useSortKeyboard(options: SortKeyboardOptions): {
  onKeydown: (event: KeyboardEvent) => void
} {
  // Vue moves the DOM node of a keyed row when the order changes, and the
  // browser drops the focus of a moved node: give it back to the grip.
  async function refocus(itemId: string) {
    await nextTick()
    const rows = options.list()?.querySelectorAll<HTMLElement>('[data-sort-id]') ?? []
    const row = Array.from(rows).find((r) => r.dataset.sortId === itemId)
    row?.querySelector<HTMLElement>('[data-sort-grip]')?.focus()
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') return
    const target = event.target
    if (!(target instanceof HTMLElement) || !target.matches('[data-sort-grip]')) return
    const itemId = target.closest<HTMLElement>('[data-sort-id]')?.dataset.sortId
    if (!itemId) return
    const ids = options.openIds()
    const index = ids.indexOf(itemId)
    if (index < 0) return

    // The arrow keys would scroll the page otherwise.
    event.preventDefault()
    const count = ids.length
    const to = keyboardTarget(index, count, event.key)
    if (to === null) {
      options.onAnnounce(itemId, index + 1, count, event.key === 'ArrowUp' ? 'top' : 'bottom')
      return
    }
    // The store shows the new order at once (before its first await), so the
    // move is not awaited: the focus comes back after the next render.
    void options.onMove(itemId, to)
    options.onAnnounce(itemId, to + 1, count, null)
    void refocus(itemId)
  }

  return { onKeydown }
}
