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
