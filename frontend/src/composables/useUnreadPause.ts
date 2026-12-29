import { onMounted, onScopeDispose, type Ref } from 'vue'

import { isTextField } from './useKeyboardInset'

/**
 * How long a question takes no answer after it came up. Longer than a double
 * tap, whose second tap may land on a button of the window the first one
 * opened, and than a tap that was on its way to the page when a window opened
 * by itself. Too short to read the question and answer it.
 */
export const UNREAD_MS = 500

/**
 * Whether a click comes from a key (Enter, Space) or a screen reader. A
 * finger and a mouse count their clicks from 1.
 */
export const isKeyClick = (event: MouseEvent) => event.detail === 0

/**
 * The clock of useUnreadPause, for a place that decides about its clicks
 * itself, such as the dimmed area (useDialogBackdrop).
 */
export function useUnreadClock() {
  // -Infinity: nothing new; Infinity: it is there, but not on the screen yet.
  let seenAt = -Infinity
  let frame = 0

  /**
   * Something new to read is in the page. The pause counts from the frame
   * after the one that draws it: a slow phone may take a while for that, and
   * a page in the background has no frames until the user is back.
   */
  function start() {
    cancelAnimationFrame(frame)
    seenAt = Infinity
    frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => (seenAt = performance.now()))
    })
  }
  onScopeDispose(() => cancelAnimationFrame(frame))

  return { start, isUnread: () => performance.now() - seenAt < UNREAD_MS }
}

/**
 * The moment in which nobody can have read a question yet, so a tap was not
 * meant for it (#584): clicks in `area` do nothing then, and do not move the
 * focus either (#612). BaseDialog has it for every window. Nothing shows it,
 * the buttons look as always. `letsThrough` names the clicks that count at
 * once.
 */
export function useUnreadPause(
  area: Readonly<Ref<HTMLElement | null>>,
  letsThrough: (event: MouseEvent) => boolean = () => false,
) {
  const { start, isUnread } = useUnreadClock()

  function onClick(event: MouseEvent) {
    if (!isUnread() || letsThrough(event)) return
    event.preventDefault()
    event.stopPropagation()
  }

  // The browser moves the focus on mousedown, before the click: a following
  // Enter would press the button the ignored tap landed on. A text field
  // answers nothing, so it may take the focus at once.
  function onMouseDown(event: MouseEvent) {
    if (!isUnread() || letsThrough(event) || isTextField(event.target)) return
    event.preventDefault()
  }

  // capture: before the button hears of it. Not as @click.capture: Vue would
  // note the time of the click here, and then skip a button that was drawn in
  // the same millisecond, as in every spec with a stopped clock.
  onMounted(() => {
    area.value?.addEventListener('mousedown', onMouseDown, { capture: true })
    area.value?.addEventListener('click', onClick, { capture: true })
  })

  return { start, isUnread }
}
