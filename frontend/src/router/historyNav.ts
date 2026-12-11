import type { RouteLocationRaw, Router } from 'vue-router'

/**
 * Goes back if the previous history entry is already the target, else replaces
 * the current entry with it. Keeps close and back buttons from appending a new
 * history entry that breaks the browser back button (#262).
 */
export function backOrReplace(router: Router, target: RouteLocationRaw): Promise<unknown> {
  const { fullPath } = router.resolve(target)
  const back = router.options.history.state?.back
  if (typeof back === 'string' && back === fullPath) {
    return new Promise<void>((resolve) => {
      const stop = router.afterEach(() => {
        stop()
        resolve()
      })
      router.back()
    })
  }
  return router.replace(target)
}
