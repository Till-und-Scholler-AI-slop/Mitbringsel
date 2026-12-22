// How sorting the open items by hand moves them (issue #140): pure
// functions, so the rules can be tested without a DOM. The places they return
// are the toIndex of items.reorder() (keysForMove): counted among the other
// open items, without the moved one.

/**
 * The place an arrow key moves an item to among `count` open items, or null
 * at the edge (index 0 and ArrowUp, last index and ArrowDown). One step: the
 * item swaps with its neighbour.
 */
export function keyboardTarget(
  index: number,
  count: number,
  key: 'ArrowUp' | 'ArrowDown',
): number | null {
  const target = key === 'ArrowUp' ? index - 1 : index + 1
  return target < 0 || target >= count ? null : target
}

// Dragging a row with a finger or the mouse (issue #140). The geometry is
// measured when the row is lifted; the other rows only move aside with a
// transform, so the measured boxes stay valid until the list changes its size.

/** One open row as measured, relative to the list. */
export interface RowBox {
  id: string
  top: number
  height: number
}

/** dy limited so the lifted row stays between the first and the last row. */
export function clampOffset(rows: readonly RowBox[], from: number, dy: number): number {
  const row = rows[from]
  const first = rows[0]
  const last = rows[rows.length - 1]
  if (!row || !first || !last) return 0
  const min = first.top - row.top
  const max = last.top + last.height - (row.top + row.height)
  return Math.min(max, Math.max(min, dy))
}

/**
 * The place the lifted row lands on (counted without it). A row above it is
 * passed once the top of the lifted row is above that row's middle, a row
 * below once its bottom is below that row's middle (exactly on the middle
 * does not pass yet). Comparing the edges (not
 * the middles) lets a tall row reach the first and the last place although
 * clampOffset stops it there, and swaps rows of the same height after half a
 * row.
 */
export function targetIndex(rows: readonly RowBox[], from: number, dy: number): number {
  const row = rows[from]
  if (!row) return 0
  const top = row.top + dy
  const bottom = top + row.height
  return rows.filter((r, i) => {
    const middle = r.top + r.height / 2
    return i < from ? middle <= top : i > from && middle < bottom
  }).length
}

/**
 * How far another row at `index` moves aside while the row from `from` hovers
 * over place `to`: ±shift between them, 0 elsewhere.
 */
export function shiftOf(index: number, from: number, to: number, shift: number): number {
  if (from < to && index > from && index <= to) return -shift
  if (to < from && index >= to && index < from) return shift
  return 0
}

/** The top of the dashed gap (and of the settled row) for place `to`. */
export function slotTop(rows: readonly RowBox[], from: number, to: number): number {
  const row = rows[from]
  const target = rows[to]
  if (!row || !target) return row?.top ?? 0
  if (to < from) return target.top
  if (to > from) return target.top + target.height - row.height
  return row.top
}

/**
 * Auto-scroll speed in px per frame: 0 outside the edge zones, growing to
 * ±max at and beyond the edge; negative scrolls up.
 */
export function autoScrollSpeed(
  y: number,
  top: number,
  bottom: number,
  zone = 56,
  max = 14,
): number {
  if (y < top + zone) return -max * Math.min(1, (top + zone - y) / zone)
  if (y > bottom - zone) return max * Math.min(1, (y - (bottom - zone)) / zone)
  return 0
}

/** True when the point lies more than `margin` outside `rect`. */
export function isOutside(
  point: { x: number; y: number },
  rect: { left: number; top: number; right: number; bottom: number },
  margin: number,
): boolean {
  return (
    point.x < rect.left - margin ||
    point.x > rect.right + margin ||
    point.y < rect.top - margin ||
    point.y > rect.bottom + margin
  )
}

/**
 * The toIndex for reorder() in the current store order, from the neighbours
 * the row was dropped between in the frozen order: right after `beforeId`,
 * else right before `afterId`; null if neither is still open (then the drop
 * is cancelled). Another device may have added or removed items meanwhile,
 * so the place is found by the neighbours, not by the frozen index.
 */
export function toIndexAfter(
  currentOpenIds: readonly string[],
  itemId: string,
  beforeId: string | null,
  afterId: string | null,
): number | null {
  const others = currentOpenIds.filter((id) => id !== itemId)
  const before = beforeId === null ? -1 : others.indexOf(beforeId)
  if (before >= 0) return before + 1
  const after = afterId === null ? -1 : others.indexOf(afterId)
  if (after >= 0) return after
  return null
}

/** Where a move ends, in the whole list and in the group of the item. */
export interface GroupMove {
  /** The toIndex for reorder(), among all open items. */
  toIndex: number
  /** The new index in the group, for the eye and the screen reader. */
  place: number
}

/**
 * The move of an item to between two neighbours of its group (ADR 0014). A
 * group is a part of the one shared order: `group` are the open items that
 * sort with this one, in display order, and `openIds` all of them. In the
 * flat list both are the same.
 *
 * The neighbours only come from the group: at its top `beforeId` is null, not
 * the last item of the group above. null if the item keeps its place in the
 * group, even if another place in the whole list would show the same: the
 * others, who may see the list flat, must not see it jump. Also null if no
 * neighbour is left in the group.
 */
export function moveInGroup(
  openIds: readonly string[],
  group: readonly string[],
  itemId: string,
  beforeId: string | null,
  afterId: string | null,
): GroupMove | null {
  const from = group.indexOf(itemId)
  const place = toIndexAfter(group, itemId, beforeId, afterId)
  if (from < 0 || place === null || place === from) return null
  // A neighbour that has left the group meanwhile is still among the open
  // items, but no longer a place to go to.
  const inGroup = (id: string | null) => (id !== null && group.includes(id) ? id : null)
  const toIndex = toIndexAfter(openIds, itemId, inGroup(beforeId), inGroup(afterId))
  return toIndex === null ? null : { toIndex, place }
}
