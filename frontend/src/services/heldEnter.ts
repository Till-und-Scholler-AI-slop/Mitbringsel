/**
 * For a control that just got the focus because of a key: the key may still be
 * down, and a held Enter would go on pressing the new place.
 */
export function ignoreHeldEnter(target: HTMLElement) {
  const onKeydown = (event: KeyboardEvent) => {
    if (event.repeat) event.preventDefault()
  }
  target.addEventListener('keydown', onKeydown)
  window.addEventListener('keyup', () => target.removeEventListener('keydown', onKeydown), {
    once: true,
  })
}

/**
 * The same for a place nobody asked for: for `ms` it takes no new press of
 * Enter or Space either, as a second one right after was not meant for it. A
 * finger or a mouse may press it at once.
 */
export function ignoreEarlyPress(target: HTMLElement, ms: number) {
  ignoreHeldEnter(target)
  const stop = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
  }
  // Enter in a text field sends it without a click; Space on a button clicks
  // only once the key is up.
  const onKeydown = (event: KeyboardEvent) => {
    if (event.key === 'Enter') stop(event)
  }
  const onClick = (event: MouseEvent) => {
    if (event.detail === 0) stop(event)
  }
  target.addEventListener('keydown', onKeydown, { capture: true })
  target.addEventListener('click', onClick, { capture: true })
  setTimeout(() => {
    target.removeEventListener('keydown', onKeydown, { capture: true })
    target.removeEventListener('click', onClick, { capture: true })
  }, ms)
}
