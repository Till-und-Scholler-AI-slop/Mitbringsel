import { nextTick } from 'vue'

import { keyboardTarget, moveInGroup } from '@/services/sortDrag'

/** Where a move by key stopped: at the top, at the bottom, or not at an edge. */
export type SortEdge = 'top' | 'bottom' | null

export interface SortKeyboardOptions {
  /** The element around the open rows: the <ul> of the flat list, or the
   * element around all groups. */
  list: () => HTMLElement | null
  /** The IDs of the open items in the current order of the store. */
  openIds: () => string[]
  /** The open items that sort with this one, in display order: those of its
   * group in the grouped view (ADR 0020). Left out, the list is one group. */
  groupOf?: (itemId: string) => readonly string[]
  /** Moves the item to `toIndex` (items.reorder). */
  onMove: (itemId: string, toIndex: number) => void | Promise<void>
  /** Tells a screen reader the place of the item (1-based) in its group after
   * the key. */
  onAnnounce: (itemId: string, place: number, count: number, edge: SortEdge) => void
}

/**
 * Sorting the open items with the keyboard (issue #140): with the grip of a
 * row focused, ArrowUp and ArrowDown move the item by one place in its group.
 * The handler goes on the element around the rows once (event delegation) and
 * only reacts to keys on a grip (`[data-sort-grip]` inside a row with
 * `data-sort-id`).
 */
export function useSortKeyboard(options: SortKeyboardOptions): {
  onKeydown: (event: KeyboardEvent) => void
} {
  const groupOf = options.groupOf ?? options.openIds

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
    const group = groupOf(itemId)
    const index = group.indexOf(itemId)
    if (index < 0) return

    // The arrow keys would scroll the page otherwise.
    event.preventDefault()
    const count = group.length
    const to = keyboardTarget(index, count, event.key)
    if (to === null) {
      options.onAnnounce(itemId, index + 1, count, event.key === 'ArrowUp' ? 'top' : 'bottom')
      return
    }
    const others = group.filter((id) => id !== itemId)
    const move = moveInGroup(
      options.openIds(),
      group,
      itemId,
      others[to - 1] ?? null,
      others[to] ?? null,
    )
    if (!move) return
    // The store shows the new order at once (before its first await), so the
    // move is not awaited: the focus comes back after the next render.
    void options.onMove(itemId, move.toIndex)
    options.onAnnounce(itemId, move.place + 1, count, null)
    void refocus(itemId)
  }

  return { onKeydown }
}
