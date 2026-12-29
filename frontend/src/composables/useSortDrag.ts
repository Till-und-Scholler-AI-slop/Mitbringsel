import {
  computed,
  nextTick,
  onScopeDispose,
  type Ref,
  ref,
  shallowRef,
  type StyleValue,
  watch,
} from 'vue'

import { useMediaQuery } from '@/composables/useMediaQuery'
import {
  autoScrollSpeed,
  clampOffset,
  groupFrame,
  headingAt,
  isOutside,
  moveInGroup,
  type Neighbours,
  neighboursAt,
  type RowBox,
  shiftOf,
  slotTop,
  targetIndex,
} from '@/services/sortDrag'

/** How long a finger rests on a row before it lifts. */
export const SORT_LONG_PRESS_MS = 400
/** A finger that moves further while waiting scrolls instead. */
export const SORT_LONG_PRESS_TOLERANCE_PX = 8
/** The settling of a dropped row into its gap. */
export const SORT_DROP_MS = 160
/** Released further outside the list, the row goes back. */
export const SORT_OUTSIDE_MARGIN_PX = 48
/** Moved further after the lift, the row counts as moving. */
const MOVE_THRESHOLD_PX = 4
/** How far the pointer itself goes towards an edge before the grouped view
 * scrolls there, and the least where the screen ends sooner. */
const SCROLL_WAY_PX = 24
const SCROLL_WAY_MIN_PX = 12
/** How long the click after a lift is kept from the row. */
const SUPPRESS_CLICK_MS = 500
/** The transition of the transforms; the row style reads --sort-move. */
const MOVE_TRANSITION = '150ms'

export interface SortLift {
  phase: 'lift' | 'move' | 'drop'
}

export interface SortDragOptions {
  /** The element around the open rows: the <ul> of the flat list, or the
   * element around all groups. The rows are measured relative to it, so it is
   * positioned and nothing between it and a row is. */
  list: () => HTMLElement | null
  /** The IDs of the open items in the current order of the store. */
  openIds: () => string[]
  /** The open items that sort with this one, in display order: those of its
   * group in the grouped view (ADR 0020), each group in a <ul> of its own.
   * Left out, the list is one group. */
  groupOf?: (itemId: string) => readonly string[]
  /** The highest y (client coordinates) that is still visible below the
   * status bar: the auto-scroll zone at the top starts there. */
  topEdge: () => number
  /** The lowest y (client coordinates) that is still visible above the bars
   * at the bottom: the auto-scroll zone ends there. */
  bottomEdge: () => number
  /** Moves the item to `toIndex` (items.reorder), inside its group. */
  onDrop: (itemId: string, toIndex: number) => void
  /** The item was dropped in another group, between these neighbours. Both are
   * null if the group has no rows left. */
  onDropInGroup?: (itemId: string, group: string, neighbours: Neighbours) => void
  /** Tells a screen reader the new place of the item (1-based) in its group. */
  onAnnounce: (itemId: string, place: number, count: number) => void
}

// The pointer of a lift, kept in plain variables: only what the template
// shows is reactive.
interface Drag {
  pointerId: number
  id: string
  startY: number
  startScrollY: number
  startPageTop: number
  clientX: number
  clientY: number
  /** The highest and the lowest clientY since the lift. */
  minY: number
  maxY: number
}

/** The open rows as laid out, without the transforms of the drag; in the
 * grouped view with the headings between them, in the order of the page. */
interface Layout {
  /** The <ul> the lifted row stands in. */
  group: HTMLElement
  boxes: RowBox[]
  /** The index of the lifted row in `boxes`. */
  from: number
  /** The gap between two rows; it grows with the font size. */
  gap: number
  /** The lifted row as it is seen, inside its box: without its margins. */
  row: { inset: number; height: number }
  /** The top of the lifted row on the page, without the transform. */
  pageTop: number
  /** The height of the whole list, with all groups. */
  listHeight: number
}

/** The group of the rows in the flat list, which has no headings. */
const FLAT = ''
/** The key of a heading among the rows, whose keys are the IDs of the items. */
const headingKey = (group: string) => `heading ${group}`
const keyOf = (box: RowBox) => (box.rowsTop === undefined ? box.id : headingKey(box.id))

/** The margins of a row, which it takes along to its new place. */
function marginsOf(row: HTMLElement): { above: number; below: number } {
  const { marginTop, marginBottom } = getComputedStyle(row)
  return { above: Number.parseFloat(marginTop) || 0, below: Number.parseFloat(marginBottom) || 0 }
}

interface Pending {
  pointerId: number
  row: HTMLElement
  id: string
  x: number
  y: number
  timer: ReturnType<typeof setTimeout>
}

/**
 * Sorting the open items by dragging a row (issue #140), with pointer events
 * on the element around the rows (event delegation). The grip lifts the row at
 * once, for every pointer; a finger resting on the rest of the row lifts it
 * after SORT_LONG_PRESS_MS, a finger that moves before scrolls the page as
 * always.
 *
 * While a row is lifted, the list keeps the order of the lift
 * (`displayedIds`): the row follows the pointer with a transform, the others
 * move aside with a transform and a dashed gap (`slot`) shows the place. Only
 * the drop changes the order in the store. The release never checks the item
 * off: the click that follows is swallowed.
 *
 * In the grouped view the row also goes to the other groups that show
 * (`target`): a heading carries `data-sort-head` with the key of its group and
 * is followed by the <ul> of its rows. The headings make room like the rows.
 */
export function useSortDrag(options: SortDragOptions): {
  /** The order to show the rows of a group in; the flat list has no group. */
  displayedIds: (ids: string[], group?: string) => string[]
  /** The groups that showed at the lift: they stay until the drop, even empty. */
  heldGroups: Readonly<Ref<readonly string[]>>
  liftOf: (id: string) => SortLift | null
  styleOf: (id: string) => StyleValue
  /** The style of the heading of a group: it moves aside, too. */
  headingStyleOf: (group: string) => StyleValue
  slot: Readonly<Ref<{ top: number; height: number } | null>>
  /** The other group the row would land in, and where that one stands. */
  target: Readonly<Ref<{ group: string; top: number; height: number } | null>>
  dragging: Readonly<Ref<boolean>>
  liftedId: Readonly<Ref<string | null>>
} {
  const groupOf = options.groupOf ?? options.openIds
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

  // What the template needs.
  const dragging = ref(false)
  const liftedId = ref<string | null>(null)
  const phase = ref<SortLift['phase']>('lift')
  const dy = ref(0)
  const to = ref(0)
  // The items of the lift in display order, each with its group.
  const frozen = shallowRef<ReadonlyMap<string, string> | null>(null)
  const heldGroups = shallowRef<readonly string[]>([])
  const layout = shallowRef<Layout | null>(null)
  // A frame without transitions after the drop: the store moves the row in
  // the DOM, and the transforms go back to none without gliding.
  const settling = ref(false)

  let drag: Drag | null = null
  // The row was dragged to another place, and only measuring again made that
  // its own one: the row it had passed is gone.
  let movedToOwnPlace = false
  let pending: Pending | null = null
  let dropTimer: ReturnType<typeof setTimeout> | null = null
  let scrollFrame = 0
  let suppressClick = false
  let suppressTimer: ReturnType<typeof setTimeout> | null = null
  let element: HTMLElement | null = null
  // The font size or the width of the window changes during a drag, or a row
  // of another device comes or goes: all of them change the size of the list.
  const resizeObserver =
    typeof ResizeObserver === 'function' ? new ResizeObserver(remeasure) : undefined

  // styleOf runs for every row on every move, so it must not search the rows.
  const indexByKey = computed(
    () => new Map(layout.value?.boxes.map((box, index) => [keyOf(box), index] as const)),
  )

  const slot = computed(() => {
    // The refs first: a computed only updates on what it read.
    if (!dragging.value || phase.value === 'lift' || !layout.value) return null
    const { boxes, from, gap, row } = layout.value
    return { top: slotTop(boxes, from, to.value, gap) + row.inset, height: row.height }
  })

  /** The heading of another group the row would land in. */
  function otherHeading({ boxes, from }: Layout, place: number): number | null {
    const head = headingAt(boxes, from, place)
    return head === headingAt(boxes, from, from) ? null : head
  }

  const target = computed(() => {
    if (!dragging.value || phase.value === 'lift' || !layout.value) return null
    const { boxes, from, gap } = layout.value
    const head = otherHeading(layout.value, to.value)
    const heading = head === null ? undefined : boxes[head]
    if (head === null || !heading) return null
    return { group: heading.id, ...groupFrame(boxes, from, to.value, head, gap) }
  })

  function rowOf(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) return null
    const row = target.closest<HTMLElement>('li[data-sort-id]')
    return row && element?.contains(row) ? row : null
  }

  function openRows(): HTMLElement[] {
    return element ? Array.from(element.querySelectorAll<HTMLElement>('li[data-sort-id]')) : []
  }

  /** The row of an item, whose parent is the <ul> it stands in now. */
  function rowElementOf(itemId: string): HTMLElement | undefined {
    return openRows().find((row) => row.dataset.sortId === itemId)
  }

  // offsetTop and offsetHeight leave out transforms, so this also works in the
  // middle of a drag. A row someone else just changed has a margin (ItemRow):
  // it belongs to the box, so the others make room for it, too. The gap
  // therefore comes from the style of the <ul>, not from the distance of two
  // rows. Rows that came to a group after the lift stand last in it
  // (displayedIds); they and new groups only make room (late).
  function measure(liftedId: string): Layout | null {
    const row = rowElementOf(liftedId)
    const group = row?.parentElement
    if (!element || !row || !group) return null
    const known = frozen.value
    let current = FLAT
    const boxes = Array.from(
      element.querySelectorAll<HTMLElement>('li[data-sort-id], [data-sort-head]'),
    ).map((el): RowBox => {
      const box = { top: el.offsetTop, height: el.offsetHeight }
      const id = el.dataset.sortId
      if (id !== undefined) {
        const { above, below } = marginsOf(el)
        return {
          id,
          top: box.top - above,
          height: above + box.height + below,
          late: known !== null && known.get(id) !== current,
        }
      }
      current = el.dataset.sortHead ?? FLAT
      const rows = el.nextElementSibling
      return {
        id: current,
        ...box,
        rowsTop: rows instanceof HTMLElement ? rows.offsetTop : box.top + box.height,
        late: known !== null && !heldGroups.value.includes(current),
      }
    })
    const from = boxes.findIndex((box) => keyOf(box) === liftedId)
    const lifted = boxes[from]
    if (!lifted) return null
    const inset = marginsOf(row).above
    const list = element.getBoundingClientRect()
    return {
      group,
      boxes,
      from,
      gap: Number.parseFloat(getComputedStyle(group).rowGap) || 0,
      row: { inset, height: row.offsetHeight },
      pageTop: list.top + window.scrollY + lifted.top + inset,
      listHeight: list.height,
    }
  }

  /** The keys of what counts for a place to drop. */
  const placeKeys = ({ boxes }: Layout) => boxes.filter((box) => !box.late).map(keyOf)

  // The place in `next` that `to` is in `before`: below the same row or heading.
  // Late rows may have come in between, so the numbers differ.
  function samePlace(before: Layout, next: Layout): number {
    const above = before.boxes[to.value > before.from ? to.value : to.value - 1]
    if (!above) return 0
    const index = next.boxes.findIndex((box) => keyOf(box) === keyOf(above))
    return index > next.from ? index : index + 1
  }

  function remeasure() {
    const next = drag && measure(drag.id)
    if (!next || !layout.value) return
    if (phase.value !== 'drop') {
      const elsewhere =
        to.value !== layout.value.from && otherHeading(layout.value, to.value) === null
      layout.value = next
      update()
      // Only held so far: the gap does not show yet, so rows that move under
      // the finger must not choose a new place.
      if (phase.value === 'lift') to.value = next.from
      if (elsewhere && to.value === next.from) movedToOwnPlace = true
    } else if (placeKeys(next).join() === placeKeys(layout.value).join()) {
      // The place is chosen: it only counts among the rows of the release.
      to.value = samePlace(layout.value, next)
      layout.value = next
      dy.value = settledOffset(next)
    }
  }

  // A row that goes while another one of the same height comes leaves the size
  // of the list as it was, and the observer stays silent. Any other change is
  // left to the observer, so nothing is measured twice.
  function remeasureSameSize() {
    if (!element || !layout.value) return
    const { height } = element.getBoundingClientRect()
    if (Math.abs(height - layout.value.listHeight) < 1) remeasure()
  }

  // --- Long press on the row (touch only) ---

  function cancelPending() {
    if (!pending) return
    clearTimeout(pending.timer)
    pending = null
    window.removeEventListener('scroll', cancelPending)
  }

  function startPending(event: PointerEvent, row: HTMLElement, id: string) {
    const timer = setTimeout(() => {
      const press = pending
      if (!press) return
      cancelPending()
      // It changed its group meanwhile: its new row is somewhere else, not
      // under the finger.
      if (!press.row.isConnected) return
      lift(press.pointerId, press.id, press.y, press.x)
      if (!drag) return
      navigator.vibrate?.(10)
      try {
        press.row.setPointerCapture(press.pointerId)
      } catch {
        // iOS has captured the touch on its own already; the events come.
      }
    }, SORT_LONG_PRESS_MS)
    pending = { pointerId: event.pointerId, row, id, x: event.clientX, y: event.clientY, timer }
    // A scroll that starts while waiting (also by a second finger) wins.
    window.addEventListener('scroll', cancelPending, { passive: true })
  }

  // --- Lift, move, drop ---

  function lift(pointerId: number, id: string, clientY: number, clientX: number) {
    frozen.value = null
    const measured = measure(id)
    if (!measured) return
    drag = {
      pointerId,
      id,
      startY: clientY,
      startScrollY: window.scrollY,
      startPageTop: measured.pageTop,
      clientX,
      clientY,
      minY: clientY,
      maxY: clientY,
    }
    layout.value = measured
    freeze(measured.boxes)
    liftedId.value = id
    phase.value = 'lift'
    dy.value = 0
    to.value = measured.from
    movedToOwnPlace = false
    settling.value = false
    dragging.value = true
    document.documentElement.classList.add('sort-dragging')
    document.addEventListener('keydown', onKeydown)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('scroll', update, { passive: true })
    if (element) resizeObserver?.observe(element)
  }

  function freeze(boxes: readonly RowBox[]) {
    const groups: string[] = []
    const items = new Map<string, string>()
    for (const box of boxes) {
      if (box.rowsTop === undefined) items.set(box.id, groups.at(-1) ?? FLAT)
      else groups.push(box.id)
    }
    frozen.value = items
    heldGroups.value = groups
  }

  // Where the row is now: the pointer, plus what the page has scrolled since
  // the lift (the list scrolls with it), less how far the row's old place has
  // moved on the page (rows above it grew with the font size).
  function update() {
    if (!drag || !layout.value || phase.value === 'drop') return
    const { boxes, from, gap, pageTop } = layout.value
    const scrolled = window.scrollY - drag.startScrollY
    const moved = drag.clientY - drag.startY + scrolled - (pageTop - drag.startPageTop)
    dy.value = clampOffset(boxes, from, moved, gap)
    to.value = targetIndex(boxes, from, dy.value)
  }

  /** The offset of the dropped row in its gap. */
  function settledOffset({ boxes, from, gap }: Layout): number {
    return slotTop(boxes, from, to.value, gap) - (boxes[from]?.top ?? 0)
  }

  // Whether the pointer goes to the edge the list would scroll to. Counted from
  // where it was furthest away from that edge, so coming back to it counts. The
  // screen may end soon after the start: then half of what is left is enough.
  function headsForEdge({ startY, clientY, minY, maxY }: Drag, down: boolean): boolean {
    const way = down ? clientY - minY : maxY - clientY
    const room = down ? window.innerHeight - startY : startY
    return way >= Math.min(SCROLL_WAY_PX, Math.max(SCROLL_WAY_MIN_PX, room / 2))
  }

  function scrollStep() {
    scrollFrame = 0
    if (!drag || phase.value !== 'move' || !element || !layout.value) return
    const top = options.topEdge()
    const bottom = options.bottomEdge()
    const speed = autoScrollSpeed(drag.clientY, top, bottom)
    if (speed === 0) return
    // A row picked up near the edge: a trembling finger must not scroll it into
    // the next group, which assigns its name for the whole household.
    const { boxes, from } = layout.value
    const grouped = headingAt(boxes, from, from) >= 0
    if (grouped && !headsForEdge(drag, speed > 0)) return
    // Stop once the end of the list is in view: further on, the row could not
    // follow and the release would land outside of it. The next pointer move
    // starts the loop again.
    const list = element.getBoundingClientRect()
    if ((speed > 0 && list.bottom <= bottom) || (speed < 0 && list.top >= top)) return
    window.scrollBy(0, speed)
    update()
    scrollFrame = requestAnimationFrame(scrollStep)
  }

  function startAutoScroll() {
    if (scrollFrame === 0) scrollFrame = requestAnimationFrame(scrollStep)
  }

  function stopAutoScroll() {
    if (scrollFrame !== 0) cancelAnimationFrame(scrollFrame)
    scrollFrame = 0
  }

  function swallowNextClick() {
    suppressClick = true
    if (suppressTimer) clearTimeout(suppressTimer)
    // iOS sometimes sends no click after a touch whose touchmove was
    // prevented: do not keep the flag for a later tap.
    suppressTimer = setTimeout(() => {
      suppressClick = false
      suppressTimer = null
    }, SUPPRESS_CLICK_MS)
  }

  function release(event: PointerEvent) {
    if (!drag || !layout.value || !element) return
    const point = { x: event.clientX, y: event.clientY }
    if (isOutside(point, element.getBoundingClientRect(), SORT_OUTSIDE_MARGIN_PX)) {
      cancel()
      return
    }
    swallowNextClick()
    stopAutoScroll()
    phase.value = 'drop'
    dy.value = settledOffset(layout.value)
    if (reducedMotion.value) {
      finish()
      return
    }
    dropTimer = setTimeout(finish, SORT_DROP_MS)
  }

  function finish() {
    dropTimer = null
    const current = drag
    if (!current || !layout.value) return
    // Released at its own place: nothing to write, even if rows that came after
    // the lift stand between it and its neighbour above by now.
    if (to.value === layout.value.from && !movedToOwnPlace) {
      reset()
      return
    }
    const { boxes, from } = layout.value
    const neighbours = neighboursAt(boxes, from, to.value)
    const head = otherHeading(layout.value, to.value)
    const heading = head === null ? undefined : boxes[head]
    if (heading) {
      reset()
      settle()
      options.onDropInGroup?.(current.id, heading.id, neighbours)
      return
    }
    const { beforeId, afterId } = neighbours
    const group = groupOf(current.id)
    const move = moveInGroup(options.openIds(), group, current.id, beforeId, afterId)
    reset()
    if (!move) return
    // The store shows the new order at once; keep the transforms from
    // gliding back for the frame in which the rows move in the DOM.
    settle()
    options.onDrop(current.id, move.toIndex)
    options.onAnnounce(current.id, move.place + 1, group.length)
  }

  function settle() {
    settling.value = true
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        settling.value = false
      }),
    )
  }

  /** Back to the old place, without a drop. */
  function cancel() {
    if (!drag) return
    swallowNextClick()
    reset()
  }

  function reset() {
    stopAutoScroll()
    if (dropTimer) clearTimeout(dropTimer)
    dropTimer = null
    resizeObserver?.disconnect()
    drag = null
    layout.value = null
    frozen.value = null
    heldGroups.value = []
    liftedId.value = null
    dragging.value = false
    dy.value = 0
    document.documentElement.classList.remove('sort-dragging')
    document.removeEventListener('keydown', onKeydown)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    window.removeEventListener('scroll', update)
  }

  // --- Events ---

  function onPointerDown(event: PointerEvent) {
    if (drag || pending || event.button !== 0) return
    const row = rowOf(event.target)
    const id = row?.dataset.sortId
    if (!row || !id || !(event.target instanceof Element)) return

    const grip = event.target.closest<HTMLElement>('[data-sort-grip]')
    if (grip) {
      // No text selection, no focus ring by the mouse; the grip has
      // touch-action: none, so a finger does not scroll either.
      event.preventDefault()
      lift(event.pointerId, id, event.clientY, event.clientX)
      try {
        grip.setPointerCapture(event.pointerId)
      } catch {
        // Without the capture the events still reach the list.
      }
      return
    }
    if (event.pointerType !== 'touch' || event.target.closest('.edit')) return
    startPending(event, row, id)
  }

  function onPointerMove(event: PointerEvent) {
    if (pending && event.pointerId === pending.pointerId) {
      const distance = Math.hypot(event.clientX - pending.x, event.clientY - pending.y)
      if (distance > SORT_LONG_PRESS_TOLERANCE_PX) cancelPending()
      return
    }
    if (!drag || event.pointerId !== drag.pointerId || phase.value === 'drop') return
    drag.clientX = event.clientX
    drag.clientY = event.clientY
    drag.minY = Math.min(drag.minY, event.clientY)
    drag.maxY = Math.max(drag.maxY, event.clientY)
    if (phase.value === 'lift' && Math.abs(event.clientY - drag.startY) > MOVE_THRESHOLD_PX) {
      phase.value = 'move'
    }
    update()
    if (phase.value === 'move') startAutoScroll()
  }

  function onPointerUp(event: PointerEvent) {
    if (pending && event.pointerId === pending.pointerId) {
      cancelPending()
      return
    }
    if (drag && event.pointerId === drag.pointerId && phase.value !== 'drop') release(event)
  }

  function onPointerCancel(event: PointerEvent) {
    if (pending && event.pointerId === pending.pointerId) {
      cancelPending()
      return
    }
    if (drag && event.pointerId === drag.pointerId && phase.value !== 'drop') cancel()
  }

  // The long press of Android opens a menu on the row otherwise; a right
  // click without a press or drag keeps its menu.
  function onContextMenu(event: Event) {
    if ((pending || drag) && rowOf(event.target)) event.preventDefault()
  }

  // Permanently on the list and not passive: a listener added during the
  // gesture often gets touchmove events that cannot be cancelled (Chrome),
  // and one on the document is passive on iOS. It only stops the page from
  // scrolling while a row is lifted.
  function onTouchMove(event: TouchEvent) {
    if (drag && event.cancelable) event.preventDefault()
  }

  function onClick(event: MouseEvent) {
    if (!suppressClick) return
    suppressClick = false
    event.preventDefault()
    event.stopPropagation()
  }

  function onKeydown(event: KeyboardEvent) {
    if (event.key !== 'Escape') return
    // Still time while the row settles; the release has dealt with its click.
    if (phase.value === 'drop') reset()
    else cancel()
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') cancel()
  }

  function attach(target: HTMLElement) {
    target.addEventListener('pointerdown', onPointerDown)
    target.addEventListener('pointermove', onPointerMove)
    target.addEventListener('pointerup', onPointerUp)
    target.addEventListener('pointercancel', onPointerCancel)
    target.addEventListener('contextmenu', onContextMenu)
    target.addEventListener('click', onClick, { capture: true })
    target.addEventListener('touchmove', onTouchMove, { passive: false })
  }

  function detach(target: HTMLElement) {
    target.removeEventListener('pointerdown', onPointerDown)
    target.removeEventListener('pointermove', onPointerMove)
    target.removeEventListener('pointerup', onPointerUp)
    target.removeEventListener('pointercancel', onPointerCancel)
    target.removeEventListener('contextmenu', onContextMenu)
    target.removeEventListener('click', onClick, { capture: true })
    target.removeEventListener('touchmove', onTouchMove)
  }

  const stopWatch = watch(
    options.list,
    (current) => {
      if (current === element) return
      if (element) detach(element)
      cancelPending()
      cancel()
      element = current
      if (element) attach(element)
    },
    { immediate: true, flush: 'post' },
  )

  // Another row came or went, or changed its group: look again once the rows
  // are in the DOM. A dragged row that changes its group is built anew in
  // another <ul>, and the places it was dragged over are not its own any more.
  function rowsChanged() {
    if (!drag || !layout.value) return
    if (rowElementOf(drag.id)?.parentElement !== layout.value.group) cancel()
    else remeasureSameSize()
  }

  const stopRowsWatch = watch(
    // A new array each time, so this runs whenever something in it changes.
    // Asking for the group of any one item is enough to notice another
    // grouping: a name that gets another category leaves openIds() as it is.
    () => {
      const ids = options.openIds()
      return [ids, groupOf(ids[0] ?? '')] as const
    },
    ([ids]) => {
      // Checked off, deleted or moved elsewhere meanwhile: nothing left to
      // drop. cancel, not reset: the row that moves up under the finger must
      // not get the click of the release.
      if (drag && !ids.includes(drag.id)) cancel()
      else if (drag) void nextTick(rowsChanged)
    },
  )

  onScopeDispose(() => {
    stopWatch()
    stopRowsWatch()
    if (element) detach(element)
    element = null
    cancelPending()
    reset()
    if (suppressTimer) clearTimeout(suppressTimer)
  })

  // --- What the template reads ---

  function displayedIds(ids: string[], group = FLAT): string[] {
    const known = frozen.value
    if (!known) return ids
    // New rows (from another device, or from another group) come last, so they
    // do not move the measured ones; gone rows drop out.
    const present = new Set(ids)
    const kept = [...known.keys()].filter((id) => present.has(id) && known.get(id) === group)
    return kept.concat(ids.filter((id) => known.get(id) !== group))
  }

  function liftOf(id: string): SortLift | null {
    if (liftedId.value !== id) return null
    return { phase: phase.value }
  }

  function styleOf(id: string): StyleValue {
    if (settling.value) return { '--sort-move': '0s' }
    if (!dragging.value || !layout.value) return {}
    const motion = reducedMotion.value ? '0s' : MOVE_TRANSITION
    if (id === liftedId.value) {
      const tilt =
        reducedMotion.value || phase.value === 'drop'
          ? ''
          : phase.value === 'lift'
            ? ' scale(1.03) rotate(-1.5deg)'
            : ' scale(1.03) rotate(-2deg)'
      return {
        transform: `translateY(${dy.value}px)${tilt}`,
        // The row sticks to the pointer while it moves.
        '--sort-move': phase.value === 'move' ? '0s' : motion,
      }
    }
    const { boxes, from, gap } = layout.value
    const index = indexByKey.value.get(id)
    const height = boxes[from]?.height ?? 0
    const shift = index === undefined ? 0 : shiftOf(index, from, to.value, height + gap)
    return { transform: shift === 0 ? undefined : `translateY(${shift}px)`, '--sort-move': motion }
  }

  const headingStyleOf = (group: string) => styleOf(headingKey(group))

  return {
    displayedIds,
    heldGroups,
    liftOf,
    styleOf,
    headingStyleOf,
    slot,
    target,
    dragging,
    liftedId,
  }
}
