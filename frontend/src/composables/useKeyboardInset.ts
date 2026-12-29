import { onScopeDispose, readonly, ref, watch, type Ref } from 'vue'

/** Below this the visual viewport is not smaller because of a keyboard
 * (rounding, browser toolbars). */
const KEYBOARD_MIN_PX = 50

/** The CSS variable on <html> that holds the keyboard height while it is open. */
const KEYBOARD_INSET_PROPERTY = '--keyboard-inset'

/**
 * Lifts a bar at the bottom of the phone screen above the on-screen keyboard
 * while `element` (its text field) has focus.
 *
 * On iOS the keyboard only shrinks the visual viewport; the layout viewport
 * (100dvh, `bottom: 0`) keeps its full height, so a bar stuck to the bottom
 * sits behind the keyboard, and iOS pans the whole page up to show the field
 * (the header scrolls out of view). Instead, this sets the keyboard height as
 * `--keyboard-inset` on <html> for the CSS to lift the bar and shrink the
 * page, and scrolls back to where the page was before the focus.
 *
 * Only while `enabled()` (the phone layout with the bar at the bottom): other
 * fields keep the browser's own scrolling. Android with
 * `interactive-widget=resizes-content` (index.html) resizes the layout
 * itself, so the inset stays below the threshold there and nothing happens.
 */
export function useKeyboardInset(
  element: () => HTMLElement | null | undefined,
  enabled: () => boolean,
) {
  const root = document.documentElement
  let focused = false
  let applied = false
  let savedScrollY = 0

  function reset() {
    if (!applied) return
    applied = false
    root.style.removeProperty(KEYBOARD_INSET_PROPERTY)
  }

  function update() {
    const viewport = window.visualViewport
    if (!focused || !viewport || !enabled()) {
      reset()
      return
    }
    // Pinch zoom also shrinks the visual viewport; leave the page alone then.
    if (Math.abs(viewport.scale - 1) > 0.01) return
    const inset = Math.round(root.clientHeight - viewport.height)
    if (inset < KEYBOARD_MIN_PX) {
      reset()
      return
    }
    root.style.setProperty(KEYBOARD_INSET_PROPERTY, `${inset}px`)
    if (applied) return
    applied = true
    // Undo the pan iOS made to show the field: the bar sits above the
    // keyboard now. Only when the keyboard appears, so the user can still
    // scroll the list while it is open.
    window.scrollTo(0, savedScrollY)
  }

  function onFocus() {
    focused = true
    savedScrollY = window.scrollY
    update()
  }

  // A tap on the field that already has focus reopens a keyboard that closed
  // without a blur (swiped away, hardware keyboard): no focus event then, so
  // remember the position before iOS pans here too.
  function onPointerDown() {
    if (!applied) savedScrollY = window.scrollY
  }

  function onBlur() {
    focused = false
    reset()
  }

  window.visualViewport?.addEventListener('resize', update)

  const stopWatch = watch(
    element,
    (current, previous) => {
      previous?.removeEventListener('focus', onFocus)
      previous?.removeEventListener('blur', onBlur)
      previous?.removeEventListener('pointerdown', onPointerDown)
      current?.addEventListener('focus', onFocus)
      current?.addEventListener('blur', onBlur)
      current?.addEventListener('pointerdown', onPointerDown)
    },
    { immediate: true, flush: 'post' },
  )

  onScopeDispose(() => {
    stopWatch()
    const current = element()
    current?.removeEventListener('focus', onFocus)
    current?.removeEventListener('blur', onBlur)
    current?.removeEventListener('pointerdown', onPointerDown)
    window.visualViewport?.removeEventListener('resize', update)
    focused = false
    reset()
  })
}

/** Input types that bring up no on-screen keyboard. */
const NO_KEYBOARD_TYPES = new Set([
  'button',
  'checkbox',
  'color',
  'file',
  'hidden',
  'image',
  'radio',
  'range',
  'reset',
  'submit',
])

/** Whether focus on `target` brings up the on-screen keyboard. */
export function isTextField(target: EventTarget | null): boolean {
  if (target instanceof HTMLTextAreaElement) return !target.readOnly
  if (target instanceof HTMLInputElement) {
    return !target.readOnly && !NO_KEYBOARD_TYPES.has(target.type)
  }
  return target instanceof HTMLElement && target.isContentEditable === true
}

/**
 * Whether the on-screen keyboard is open. For a bar at the bottom of the
 * phone screen that steps aside while the keyboard is up instead of riding
 * on it.
 *
 * Open when either
 * - `useKeyboardInset` (anywhere on the page) has set `--keyboard-inset` on
 *   <html> (iOS, a field with a bar of its own), or
 * - a text field has focus and the visual viewport is at least
 *   `KEYBOARD_MIN_PX` lower than before the focus. This covers Android, where
 *   `interactive-widget=resizes-content` shrinks the layout with the visual
 *   viewport, so `useKeyboardInset` never sets the variable, and every field
 *   without `useKeyboardInset`.
 *
 * The height to compare with follows the visual viewport while no text field
 * has focus (rotation, browser toolbars) and only grows while one has (the
 * keyboard swiped away and reopened). Limit: when the keyboard is already open
 * as this starts, there is no height from before; the first opening is then
 * missed (#396).
 *
 * The variable is watched with a MutationObserver on the style of <html>: it
 * changes rarely, and the variable alone cannot switch `display` in CSS.
 */
export function useKeyboardOpen(): Readonly<Ref<boolean>> {
  const root = document.documentElement
  const viewport = window.visualViewport
  let fieldFocused = isTextField(document.activeElement)
  let heightBefore = viewport?.height ?? 0
  let shrunk = false

  const insetSet = () => parseFloat(root.style.getPropertyValue(KEYBOARD_INSET_PROPERTY)) > 0

  const open = ref(insetSet())

  function update() {
    // Pinch zoom also shrinks the visual viewport: keep what was known.
    if (viewport && Math.abs(viewport.scale - 1) <= 0.01) {
      if (!fieldFocused || viewport.height > heightBefore) heightBefore = viewport.height
      shrunk = fieldFocused && heightBefore - viewport.height >= KEYBOARD_MIN_PX
    }
    open.value = insetSet() || (fieldFocused && shrunk)
  }

  // focusout comes first, and names the next field when the focus moves on:
  // the keyboard stays open then, and so does the height to compare with.
  function onFocusIn(event: FocusEvent) {
    fieldFocused = isTextField(event.target)
    update()
  }

  function onFocusOut(event: FocusEvent) {
    fieldFocused = isTextField(event.relatedTarget)
    update()
  }

  const observer = new MutationObserver(update)
  observer.observe(root, { attributes: true, attributeFilter: ['style'] })
  document.addEventListener('focusin', onFocusIn)
  document.addEventListener('focusout', onFocusOut)
  viewport?.addEventListener('resize', update)

  onScopeDispose(() => {
    observer.disconnect()
    document.removeEventListener('focusin', onFocusIn)
    document.removeEventListener('focusout', onFocusOut)
    viewport?.removeEventListener('resize', update)
  })
  return readonly(open)
}
