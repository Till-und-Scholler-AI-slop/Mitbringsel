import { onScopeDispose, watch } from 'vue'

import { currentHistoryEntry } from '@/router/historyEntry'
import { holdScroll } from '@/router/scrollHold'

// Where Vue Router keeps the scroll position of an entry.
const SCROLL_KEY = 'scroll'

/**
 * For a page that may have to load its content: back, forward and a reload
 * find it at its old scroll position (#538). The router restores that only
 * once `shown` is true and rendered. `id` says what the page shows; with
 * another one it starts over.
 */
export function useScrollRestore(id: () => string, shown: () => boolean) {
  let entry = currentHistoryEntry()
  let release = holdScroll()

  // Before the page renders for the new ID, so before the router scrolls.
  watch(id, () => {
    release()
    entry = currentHistoryEntry()
    release = holdScroll()
  })
  // After rendering, when the page is as high as its content.
  watch(
    [id, shown],
    () => {
      if (shown()) release()
    },
    { immediate: true, flush: 'post' },
  )

  // Vue Router notes the position of a page that is reloaded at `pagehide`,
  // but Chrome no longer keeps that. While the page still loads, the old
  // position stays.
  const keep = () => {
    if (shown()) entry.write(SCROLL_KEY, { left: window.scrollX, top: window.scrollY })
  }
  window.addEventListener('beforeunload', keep)

  onScopeDispose(() => {
    window.removeEventListener('beforeunload', keep)
    release()
  })
}
