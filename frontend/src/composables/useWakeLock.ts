import { onScopeDispose, readonly, ref, watch, type Ref } from 'vue'

// What counts as a user action for the browser. Not `pointerup`: Safari may
// not have noted the tap yet by then.
const USER_ACTIONS = ['click', 'touchend', 'keydown'] as const

/** Whether this browser can keep the screen on (Screen Wake Lock API). */
export function canKeepScreenOn(): boolean {
  return 'wakeLock' in navigator
}

/**
 * Keeps the screen on while `wanted` is true and the component is there. Call
 * it only where canKeepScreenOn() says so.
 *
 * The browser gives the lock back whenever the page is hidden (another app,
 * the phone locked), so it is requested again on return. It can also refuse:
 * Safari does until the user has touched the page once since it loaded, so a
 * remembered "on" fails after a reload; others may when the battery is low.
 * `refused` says so, and the next tap or key tries again.
 */
export function useWakeLock(wanted: Readonly<Ref<boolean>>) {
  const refused = ref(false)
  let lock: WakeLockSentinel | null = null
  // The request still waiting for its answer. One that is no longer wanted
  // cannot be called off: its lock is given back when it comes.
  let request: Promise<WakeLockSentinel> | null = null

  async function acquire() {
    if (!wanted.value || lock || request || document.visibilityState !== 'visible') return
    const mine = navigator.wakeLock.request('screen')
    request = mine
    try {
      const granted = await mine
      if (request !== mine) {
        void granted.release()
        return
      }
      lock = granted
      refused.value = false
      granted.addEventListener('release', () => onReleased(granted))
    } catch {
      // Whatever the reason, there is nothing to do but to say it and to try
      // again later.
      if (request === mine) refused.value = true
    } finally {
      if (request === mine) request = null
    }
  }

  function drop() {
    request = null
    refused.value = false
    const held = lock
    lock = null
    void held?.release()
  }

  // By the browser: we let go of `lock` before we release it ourselves.
  function onReleased(released: WakeLockSentinel) {
    if (lock !== released) return
    lock = null
    // Hidden is the usual reason, and onVisibilityChange() takes care of it.
    refused.value = document.visibilityState === 'visible'
  }

  function onVisibilityChange() {
    if (document.visibilityState === 'visible') void acquire()
    else drop()
  }

  watch(wanted, (on) => (on ? void acquire() : drop()), { immediate: true })

  document.addEventListener('visibilitychange', onVisibilityChange)
  for (const type of USER_ACTIONS) document.addEventListener(type, acquire, { passive: true })
  onScopeDispose(() => {
    document.removeEventListener('visibilitychange', onVisibilityChange)
    for (const type of USER_ACTIONS) document.removeEventListener(type, acquire)
    drop()
  })

  return { refused: readonly(refused) }
}
