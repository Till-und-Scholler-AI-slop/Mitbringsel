import { shallowReadonly, shallowRef, type ShallowRef } from 'vue'
import type {
  RouteLocationNormalizedGeneric,
  RouteLocationNormalizedLoaded,
  Router,
} from 'vue-router'

import { backOrReplace } from './historyNav'

// Stored per router instance so tests using separate routers stay isolated.
const backgrounds = new WeakMap<Router, ShallowRef<RouteLocationNormalizedLoaded | null>>()

function backgroundRef(router: Router): ShallowRef<RouteLocationNormalizedLoaded | null> {
  let saved = backgrounds.get(router)
  if (!saved) {
    saved = shallowRef<RouteLocationNormalizedLoaded | null>(null)
    backgrounds.set(router, saved)
  }
  return saved
}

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
 * Remembers the in-app route the user came from when entering /settings so the
 * desktop overlay can keep it mounted behind the window and "Close" can return
 * there even after switching sections.
 */
export function installSettingsReturn(router: Router): void {
  const saved = backgroundRef(router)
  saved.value = null

  // afterEach runs synchronously right after currentRoute updates, so setting
  // or clearing the background route stays atomic with the route change and
  // never flashes the fallback behind the overlay.
  router.afterEach((to, from, failure) => {
    if (failure) return
    if (!isSettingsRoute(to)) {
      saved.value = null
      return
    }

    if (!isSettingsRoute(from) && from.matched.length > 0 && from.name !== 'login') {
      saved.value = from
    }
  })
}

/** Origin route to render behind the desktop settings overlay, or null on direct entry. */
export function settingsBackground(
  router: Router,
): Readonly<ShallowRef<RouteLocationNormalizedLoaded | null>> {
  return shallowReadonly(backgroundRef(router))
}

/** Navigates back to where the user entered /settings, or replaces with home on direct entry. */
export function closeSettings(router: Router) {
  const saved = backgrounds.get(router)?.value
  return backOrReplace(router, saved?.fullPath ?? { name: 'home' })
}

/** Returns from a settings section to the phone index without adding a history entry. */
export function backToSettingsIndex(router: Router) {
  return backOrReplace(router, { name: 'settings' })
}
