import type { RouteLocationRaw, Router } from 'vue-router'

/**
 * Goes back if the previous history entry is already the target, else replaces
 * the current entry with it. Keeps close and back buttons from appending a new
 * history entry that breaks the browser back button (#262).
 *
 * The promise of the back case settles right after `router.back()` was called,
 * not when the navigation has finished: the browser navigates asynchronously,
 * and a failing guard would never report back. Callers that need the result
 * must watch the route themselves. The replace case settles with the navigation.
 */
export function backOrReplace(router: Router, target: RouteLocationRaw): Promise<unknown> {
  const { fullPath } = router.resolve(target)
  const back = router.options.history.state?.back
  if (typeof back === 'string' && back === fullPath) {
    router.back()
    return Promise.resolve()
  }
  return router.replace(target)
}
