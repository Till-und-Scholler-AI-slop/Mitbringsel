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

/**
 * Whether `useKeyboardInset` (anywhere on the page) has the on-screen
 * keyboard open, i.e. `--keyboard-inset` is set on <html>. For a bar that
 * steps aside while the keyboard is up instead of riding on it.
 *
 * Watches the style attribute of <html> with a MutationObserver: it changes
 * rarely, and the variable alone cannot switch `display` in CSS.
 */
export function useKeyboardOpen(): Readonly<Ref<boolean>> {
  const root = document.documentElement
  const read = () => root.style.getPropertyValue(KEYBOARD_INSET_PROPERTY) !== ''
  const open = ref(read())
  const observer = new MutationObserver(() => {
    open.value = read()
  })
  observer.observe(root, { attributes: true, attributeFilter: ['style'] })
  onScopeDispose(() => observer.disconnect())
  return readonly(open)
}
