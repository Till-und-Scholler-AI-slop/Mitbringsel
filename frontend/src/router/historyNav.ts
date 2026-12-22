import type { RouteLocationRaw, Router } from 'vue-router'

/** Whether the browser's back leads to `target`. */
export function cameFrom(router: Router, target: RouteLocationRaw): boolean {
  return router.options.history.state?.back === router.resolve(target).fullPath
}

/**
 * The history entry before the current one, with its query, if it shows the
 * route `name`; null for any other page and for a page opened directly.
 */
export function entryBefore(router: Router, name: string): string | null {
  const back = router.options.history.state?.back
  return typeof back === 'string' && router.resolve(back).name === name ? back : null
}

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
  if (cameFrom(router, target)) {
    router.back()
    return Promise.resolve()
  }
  return router.replace(target)
}
