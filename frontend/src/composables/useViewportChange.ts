import { onScopeDispose, watch } from 'vue'

/**
 * Calls `callback` at most once per animation frame whenever something may
 * have moved an element on screen: the window resizes, anything scrolls
 * (captured, so a dialog or the context column scrolling counts too), the
 * visual viewport changes (phone keyboard, pinch zoom) or one of the
 * `observe` elements changes size. Everything is removed when the calling
 * scope ends.
 */
export function useViewportChange(
  callback: () => void,
  observe: () => readonly (Element | null | undefined)[] = () => [],
) {
  let frame: number | undefined

  function schedule() {
    if (frame !== undefined) return
    frame = requestAnimationFrame(() => {
      frame = undefined
      callback()
    })
  }

  const scrollOptions: AddEventListenerOptions = { capture: true, passive: true }
  window.addEventListener('resize', schedule)
  document.addEventListener('scroll', schedule, scrollOptions)
  const viewport = window.visualViewport
  viewport?.addEventListener('resize', schedule)
  viewport?.addEventListener('scroll', schedule)

  const resizeObserver =
    typeof ResizeObserver === 'function' ? new ResizeObserver(schedule) : undefined
  if (resizeObserver) {
    watch(
      observe,
      (elements) => {
        resizeObserver.disconnect()
        for (const element of elements) if (element) resizeObserver.observe(element)
      },
      { immediate: true, flush: 'post' },
    )
  }

  onScopeDispose(() => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    window.removeEventListener('resize', schedule)
    document.removeEventListener('scroll', schedule, scrollOptions)
    viewport?.removeEventListener('resize', schedule)
    viewport?.removeEventListener('scroll', schedule)
    resizeObserver?.disconnect()
  })
}
