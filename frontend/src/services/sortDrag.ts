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

// The grouped view (ADR 0020) is the same with headings between the rows: all
// boxes of the page form one sequence, and a heading is passed and moves aside
// like a row. So its group starts right below it, wherever it stands by now.
// The flat list is a sequence without headings.

/**
 * One open row, or the heading of a group, as measured, relative to the list.
 * A row counts with its margins, which move along with it.
 */
export interface RowBox {
  /** The item, or the group of a heading. */
  id: string
  top: number
  height: number
  /** Only a heading has it: where the first row below it starts. */
  rowsTop?: number
  /** Came after the lift: it makes room, but next to it is no place to drop. */
  late?: boolean
}

const isHeading = (box: RowBox | undefined) => box?.rowsTop !== undefined

/** The box right above place `to` (counted without the lifted row). */
function boxAbove(boxes: readonly RowBox[], from: number, to: number): RowBox | undefined {
  return boxes[to > from ? to : to - 1]
}

/** Place `to`, or the next one above it that is a place to drop. */
function placeUpTo(boxes: readonly RowBox[], from: number, to: number): number {
  let place = to
  while (place > 0 && boxAbove(boxes, from, place)?.late) place--
  return place
}

/** The first place to drop: the top, or right below the first heading. */
function firstPlace(boxes: readonly RowBox[]): number {
  return boxes.findIndex((box) => isHeading(box) && !box.late) + 1
}

/**
 * dy limited so the lifted row stays between the first and the last place.
 * `gap` is the distance of two rows.
 */
export function clampOffset(boxes: readonly RowBox[], from: number, dy: number, gap = 0): number {
  const row = boxes[from]
  if (!row) return 0
  const last = placeUpTo(boxes, from, boxes.length - 1)
  const min = slotTop(boxes, from, firstPlace(boxes), gap) - row.top
  const max = slotTop(boxes, from, last, gap) - row.top
  return Math.min(max, Math.max(min, dy))
}

/**
 * The place the lifted row lands on (counted without it). A row above it is
 * passed once the top of the lifted row is above that row's middle, a row
 * below once its bottom is below that row's middle (exactly on the middle
 * does not pass yet). Comparing the edges (not
 * the middles) lets a tall row reach the first and the last place although
 * clampOffset stops it there, and swaps rows of the same height after half a
 * row. A heading above is only passed at its top, as it belongs to the group
 * below: else a row at the top of its group would leave it after a few pixels.
 */
export function targetIndex(boxes: readonly RowBox[], from: number, dy: number): number {
  const row = boxes[from]
  if (!row) return 0
  const top = row.top + dy
  const bottom = top + row.height
  const passed = boxes.filter((r, i) => {
    const middle = r.top + r.height / 2
    if (i < from) return isHeading(r) ? r.top < top : middle <= top
    return i > from && middle < bottom
  }).length
  return Math.max(firstPlace(boxes), placeUpTo(boxes, from, passed))
}

/**
 * How far another box at `index` moves aside while the row from `from` hovers
 * over place `to`: ±shift between them, 0 elsewhere.
 */
export function shiftOf(index: number, from: number, to: number, shift: number): number {
  if (from < to && index > from && index <= to) return -shift
  if (to < from && index >= to && index < from) return shift
  return 0
}

/** The top of the dashed gap (and of the settled row) for place `to`. */
export function slotTop(boxes: readonly RowBox[], from: number, to: number, gap = 0): number {
  const row = boxes[from]
  if (!row) return 0
  if (to === from) return row.top
  const above = boxAbove(boxes, from, to)
  if (to < from) {
    // The boxes from here on move down, so the gap starts where they do now.
    const below = boxes[to]
    if (below && !isHeading(below)) return below.top
    return above ? (above.rowsTop ?? above.top + above.height + gap) : row.top
  }
  // The boxes up to here move up by the row and one gap.
  if (!above) return row.top
  return above.rowsTop === undefined
    ? above.top + above.height - row.height
    : above.rowsTop - row.height - gap
}

/** The index of the heading above place `to`, or -1 in the flat list. */
export function headingAt(boxes: readonly RowBox[], from: number, to: number): number {
  let index = to > from ? to : to - 1
  while (index >= 0 && !isHeading(boxes[index])) index--
  return index
}

/**
 * Where the group of the heading at `head` stands, with its heading and the
 * gap, while the row from `from` hovers over place `to` in it.
 */
export function groupFrame(
  boxes: readonly RowBox[],
  from: number,
  to: number,
  head: number,
  gap: number,
): { top: number; height: number } {
  const shift = (boxes[from]?.height ?? 0) + gap
  const top = (boxes[head]?.top ?? 0) + shiftOf(head, from, to, shift)
  let bottom = slotTop(boxes, from, to, gap) + (boxes[from]?.height ?? 0)
  for (let i = head + 1; i < boxes.length && !isHeading(boxes[i]); i++) {
    const box = boxes[i]!
    if (i !== from) {
      bottom = Math.max(bottom, box.top + box.height + shiftOf(i, from, to, shift))
    }
  }
  return { top, height: bottom - top }
}

/** The items a dropped row lands between; null at the edge of its group. */
export interface Neighbours {
  beforeId: string | null
  afterId: string | null
}

/** The neighbours in the group at place `to`: a heading or a late row is none. */
export function neighboursAt(boxes: readonly RowBox[], from: number, to: number): Neighbours {
  const idOf = (box: RowBox | undefined) => (box && !isHeading(box) && !box.late ? box.id : null)
  return {
    beforeId: idOf(boxAbove(boxes, from, to)),
    afterId: idOf(boxes[to >= from ? to + 1 : to]),
  }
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

/**
 * The neighbours of an item that joins another group, once the group has it.
 * `before` and `after` are the open items of that group before and after the
 * change, in display order. Items of the same name join with it and may stand
 * above the first row: dropped at the top, the item goes above them too.
 */
export function neighboursInNewGroup(
  before: readonly string[],
  after: readonly string[],
  itemId: string,
  { beforeId, afterId }: Neighbours,
): Neighbours {
  if (beforeId !== null || afterId === null || !after.includes(afterId)) {
    return { beforeId, afterId }
  }
  const joined = (id: string) => id !== itemId && !before.includes(id)
  return { beforeId, afterId: after.find((id) => id === afterId || joined(id)) ?? afterId }
}
