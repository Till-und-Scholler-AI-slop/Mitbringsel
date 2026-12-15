import { computed, onScopeDispose, type Ref, ref, shallowRef, type StyleValue, watch } from 'vue'

import { useMediaQuery } from '@/composables/useMediaQuery'
import {
  autoScrollSpeed,
  clampOffset,
  isOutside,
  type RowBox,
  SORT_GAP_PX,
  shiftOf,
  slotTop,
  targetIndex,
  toIndexAfter,
} from '@/services/sortDrag'

/** How long a finger rests on a row before it lifts. */
export const SORT_LONG_PRESS_MS = 400
/** A finger that moves further while waiting scrolls instead. */
export const SORT_LONG_PRESS_TOLERANCE_PX = 8
/** The settling of a dropped row into its gap. */
export const SORT_DROP_MS = 160
/** Released further outside the open items, the row goes back. */
export const SORT_OUTSIDE_MARGIN_PX = 48
/** Moved further after the lift, the hint gives way to dragging. */
const MOVE_THRESHOLD_PX = 4
/** How long the click after a lift is kept from the row. */
const SUPPRESS_CLICK_MS = 500
/** The transition of the transforms; the row style reads --sort-move. */
const MOVE_TRANSITION = '150ms'

export interface SortLift {
  phase: 'lift' | 'move' | 'drop'
  /** Lifted by a long press: shows "Zum Verschieben ziehen" while phase is 'lift'. */
  hint: boolean
}

export interface SortDragOptions {
  /** The <ul> of the open items. */
  list: () => HTMLElement | null
  /** The IDs of the open items in the current order of the store. */
  openIds: () => string[]
  /** The highest y (client coordinates) that is still visible below the
   * status bar: the auto-scroll zone at the top starts there. */
  topEdge: () => number
  /** The lowest y (client coordinates) that is still visible above the bars
   * at the bottom: the auto-scroll zone ends there. */
  bottomEdge: () => number
  /** Moves the item to `toIndex` (items.reorder). */
  onDrop: (itemId: string, toIndex: number) => void
  /** Tells a screen reader the new place of the item (1-based). */
  onAnnounce: (itemId: string, place: number, count: number) => void
}

// The pointer of a lift, kept in plain variables: only what the template
// shows is reactive.
interface Drag {
  pointerId: number
  id: string
  from: number
  rows: RowBox[]
  startY: number
  startScrollY: number
  clientX: number
  clientY: number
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
 * on the <ul> (event delegation). The grip lifts the row at once, for every
 * pointer; a finger resting on the rest of the row lifts it after
 * SORT_LONG_PRESS_MS, a finger that moves before scrolls the page as always.
 *
 * While a row is lifted, the list keeps the order of the lift
 * (`displayedIds`): the row follows the pointer with a transform, the others
 * move aside with a transform and a dashed gap (`slot`) shows the place. Only
 * the drop changes the order in the store. The release never checks the item
 * off: the click that follows is swallowed.
 */
export function useSortDrag(options: SortDragOptions): {
  displayedIds: (ids: string[]) => string[]
  liftOf: (id: string) => SortLift | null
  styleOf: (id: string) => StyleValue
  slot: Readonly<Ref<{ top: number; height: number } | null>>
  dragging: Readonly<Ref<boolean>>
} {
  const reducedMotion = useMediaQuery('(prefers-reduced-motion: reduce)')

  // What the template needs.
  const dragging = ref(false)
  const liftedId = ref<string | null>(null)
  const phase = ref<SortLift['phase']>('lift')
  const hint = ref(false)
  const dy = ref(0)
  const to = ref(0)
  const frozen = shallowRef<string[] | null>(null)
  // A frame without transitions after the drop: the store moves the row in
  // the DOM, and the transforms go back to none without gliding.
  const settling = ref(false)

  let drag: Drag | null = null
  let pending: Pending | null = null
  let dropTimer: ReturnType<typeof setTimeout> | null = null
  let scrollFrame = 0
  let suppressClick = false
  let suppressTimer: ReturnType<typeof setTimeout> | null = null
  let element: HTMLElement | null = null

  const slot = computed(() => {
    // The refs first: a computed only updates on what it read.
    if (!dragging.value || phase.value === 'lift' || !drag) return null
    const target = to.value
    const row = drag.rows[drag.from]
    if (!row) return null
    return { top: slotTop(drag.rows, drag.from, target), height: row.height }
  })

  function rowOf(target: EventTarget | null): HTMLElement | null {
    if (!(target instanceof Element)) return null
    const row = target.closest<HTMLElement>('li[data-sort-id]')
    return row && element?.contains(row) ? row : null
  }

  function measure(): RowBox[] {
    const rows = element?.querySelectorAll<HTMLElement>('li[data-sort-id]') ?? []
    return Array.from(rows, (row) => ({
      id: row.dataset.sortId ?? '',
      top: row.offsetTop,
      height: row.offsetHeight,
    }))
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
      lift(press.pointerId, press.id, press.y, press.x, true)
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

  function lift(pointerId: number, id: string, clientY: number, clientX: number, byPress: boolean) {
    const rows = measure()
    const from = rows.findIndex((r) => r.id === id)
    if (from < 0) return
    drag = {
      pointerId,
      id,
      from,
      rows,
      startY: clientY,
      startScrollY: window.scrollY,
      clientX,
      clientY,
    }
    frozen.value = rows.map((r) => r.id)
    liftedId.value = id
    phase.value = 'lift'
    hint.value = byPress
    dy.value = 0
    to.value = from
    settling.value = false
    dragging.value = true
    document.documentElement.classList.add('sort-dragging')
    document.addEventListener('keydown', onKeydown)
    document.addEventListener('visibilitychange', onVisibilityChange)
    window.addEventListener('scroll', update, { passive: true })
  }

  // Where the row is now: the pointer, plus what the page has scrolled since
  // the lift (the list scrolls with it).
  function update() {
    if (!drag || phase.value === 'drop') return
    const moved = drag.clientY - drag.startY + (window.scrollY - drag.startScrollY)
    dy.value = clampOffset(drag.rows, drag.from, moved)
    to.value = targetIndex(drag.rows, drag.from, dy.value)
  }

  function scrollStep() {
    scrollFrame = 0
    if (!drag || phase.value !== 'move' || !element) return
    const top = options.topEdge()
    const bottom = options.bottomEdge()
    const speed = autoScrollSpeed(drag.clientY, top, bottom)
    if (speed === 0) return
    // Stop once the end of the list is in view: further on, the row could not
    // follow and the release would land outside the list. The next pointer
    // move starts the loop again.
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
    if (!drag || !element) return
    const point = { x: event.clientX, y: event.clientY }
    if (isOutside(point, element.getBoundingClientRect(), SORT_OUTSIDE_MARGIN_PX)) {
      cancel()
      return
    }
    swallowNextClick()
    stopAutoScroll()
    const settled = slotTop(drag.rows, drag.from, to.value) - (drag.rows[drag.from]?.top ?? 0)
    phase.value = 'drop'
    dy.value = settled
    if (reducedMotion.value) {
      finish()
      return
    }
    dropTimer = setTimeout(finish, SORT_DROP_MS)
  }

  function finish() {
    dropTimer = null
    const current = drag
    const order = frozen.value
    if (!current || !order) return
    const others = order.filter((id) => id !== current.id)
    const beforeId = others[to.value - 1] ?? null
    const afterId = others[to.value] ?? null
    const ids = options.openIds()
    const toIndex = toIndexAfter(ids, current.id, beforeId, afterId)
    const index = ids.indexOf(current.id)
    reset()
    if (toIndex === null || index < 0 || toIndex === index) return
    // The store shows the new order at once; keep the transforms from
    // gliding back for the frame in which the rows move in the DOM.
    settle()
    options.onDrop(current.id, toIndex)
    options.onAnnounce(current.id, toIndex + 1, ids.length)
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
    drag = null
    frozen.value = null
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
      lift(event.pointerId, id, event.clientY, event.clientX, false)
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
    if (event.key === 'Escape' && phase.value !== 'drop') cancel()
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

  // Checked off, deleted or moved elsewhere meanwhile: nothing left to drop.
  const stopIdsWatch = watch(
    () => options.openIds(),
    (ids) => {
      // cancel, not reset: the row that moves up under the finger must not
      // get the click of the release.
      if (drag && !ids.includes(drag.id)) cancel()
    },
  )

  onScopeDispose(() => {
    stopWatch()
    stopIdsWatch()
    if (element) detach(element)
    element = null
    cancelPending()
    reset()
    if (suppressTimer) clearTimeout(suppressTimer)
  })

  // --- What the template reads ---

  function displayedIds(ids: string[]): string[] {
    const order = frozen.value
    if (!order) return ids
    // New rows (from another device) come last, so they do not move the
    // measured ones; gone rows drop out.
    const present = new Set(ids)
    const kept = order.filter((id) => present.has(id))
    const known = new Set(order)
    return kept.concat(ids.filter((id) => !known.has(id)))
  }

  function liftOf(id: string): SortLift | null {
    if (liftedId.value !== id) return null
    return { phase: phase.value, hint: hint.value }
  }

  function styleOf(id: string): StyleValue {
    if (settling.value) return { '--sort-move': '0s' }
    if (!dragging.value || !drag) return {}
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
    const index = drag.rows.findIndex((r) => r.id === id)
    const height = drag.rows[drag.from]?.height ?? 0
    const shift = index < 0 ? 0 : shiftOf(index, drag.from, to.value, height + SORT_GAP_PX)
    return { transform: shift === 0 ? undefined : `translateY(${shift}px)`, '--sort-move': motion }
  }

  return { displayedIds, liftOf, styleOf, slot, dragging }
}
