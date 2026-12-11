import type { RouteLocationNormalizedGeneric, Router } from 'vue-router'

// Stored per router instance so tests using separate routers stay isolated.
const returnPaths = new WeakMap<Router, string | null>()

/** True for /settings and any nested path under /settings/. */
export function isSettingsPath(path: string): boolean {
  return path === '/settings' || path.startsWith('/settings/')
}

/** True when a route belongs to the /settings group. */
export function isSettingsRoute(route: RouteLocationNormalizedGeneric): boolean {
  return (
    route.matched.some((record) => record.meta.isSettings === true) || isSettingsPath(route.path)
  )
}

/**
 * Remembers the in-app path the user came from when entering /settings so
 * "Close" can return there even after switching sections.
 */
export function installSettingsReturn(router: Router): void {
  returnPaths.set(router, null)

  // afterEach: only remember the path once the navigation actually succeeded.
  router.afterEach((to, from, failure) => {
    if (failure) return

    if (!isSettingsRoute(to)) {
      returnPaths.set(router, null)
      return
    }

    if (!isSettingsRoute(from) && from.matched.length > 0 && from.name !== 'login') {
      returnPaths.set(router, from.fullPath)
    }
  })
}

/** Navigates back to where the user entered /settings, or home if there is no prior in-app route. */
export function closeSettings(router: Router) {
  const saved = returnPaths.get(router)
  return router.push(saved ?? { name: 'home' })
}
