import { vi } from 'vitest'

/** One lock of the fake: the browser gives it back with `loseIt()`. */
class FakeSentinel extends EventTarget {
  released = false
  readonly type = 'screen'
  onrelease = null
  release = vi.fn(async () => this.loseIt())
  loseIt() {
    if (this.released) return
    this.released = true
    this.dispatchEvent(new Event('release'))
  }
}

/**
 * The Screen Wake Lock API, which jsdom does not have, and the visibility of
 * the page. Like the browser, hiding the page takes the locks away, and a
 * hidden page gets none. Call `restore()` after the test.
 */
export function stubWakeLock() {
  const locks: FakeSentinel[] = []
  let visibility: DocumentVisibilityState = 'visible'
  const grant = async () => {
    if (visibility === 'hidden') throw new DOMException('hidden', 'NotAllowedError')
    const lock = new FakeSentinel()
    locks.push(lock)
    return lock as unknown as WakeLockSentinel
  }
  const request = vi.fn(grant)
  Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
  Object.defineProperty(document, 'visibilityState', {
    get: () => visibility,
    configurable: true,
  })

  return {
    request,
    grant,
    /** How many locks keep the screen on right now. */
    held: () => locks.filter((lock) => !lock.released).length,
    last: () => locks[locks.length - 1]!,
    refuse: () =>
      request.mockImplementation(async () => {
        throw new DOMException('denied', 'NotAllowedError')
      }),
    allow: () => request.mockImplementation(grant),
    hide() {
      visibility = 'hidden'
      for (const lock of locks) lock.loseIt()
      document.dispatchEvent(new Event('visibilitychange'))
    },
    show() {
      visibility = 'visible'
      document.dispatchEvent(new Event('visibilitychange'))
    },
    restore() {
      delete (navigator as { wakeLock?: unknown }).wakeLock
      delete (document as { visibilityState?: unknown }).visibilityState
    },
  }
}
