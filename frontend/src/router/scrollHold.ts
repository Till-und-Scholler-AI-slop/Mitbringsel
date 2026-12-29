let ready: Promise<void> = Promise.resolve()

/**
 * Called by a page that is built before it has its content: restoring the
 * scroll position (back, forward, reload) waits until the returned function
 * is called. Before that the page is too short, and the browser would cut the
 * position off (#538). The page calls it once the content is in the document,
 * and when it goes away. A later call takes the place of an earlier one.
 */
export function holdScroll(): () => void {
  let release = () => {}
  ready = new Promise((resolve) => {
    release = resolve
  })
  return release
}

/** Resolves as soon as the page shown can take its scroll position. */
export function scrollReady(): Promise<void> {
  return ready
}
