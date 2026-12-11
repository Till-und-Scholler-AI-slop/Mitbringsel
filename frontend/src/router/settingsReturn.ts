import { shallowReadonly, shallowRef, type ShallowRef } from 'vue'
import type {
  RouteLocationNormalizedGeneric,
  RouteLocationNormalizedLoaded,
  RouteLocationRaw,
  Router,
} from 'vue-router'

import { backOrReplace } from './historyNav'

interface SettingsReturn {
  /** The route shown behind the window. It can move on while settings are open. */
  background: ShallowRef<RouteLocationNormalizedLoaded | null>
  /**
   * fullPath of the history entry before /settings. It stays fixed, so closing
   * (history back) can find that entry even after `background` moved on.
   */
  entryPath: string | null
}

// Stored per router instance so tests using separate routers stay isolated.
const returns = new WeakMap<Router, SettingsReturn>()

function returnState(router: Router): SettingsReturn {
  let state = returns.get(router)
  if (!state) {
    state = { background: shallowRef<RouteLocationNormalizedLoaded | null>(null), entryPath: null }
    returns.set(router, state)
  }
  return state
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
  const state = returnState(router)
  state.background.value = null
  state.entryPath = null

  // When the background page moved on (retargetSettingsBackground), the history
  // entry before /settings still holds the old route. Going there, by "Close" or
  // browser back, replaces that entry with the current background instead, so
  // the old route (e.g. a deleted list) is gone from the history.
  router.beforeEach((to, from) => {
    const { background, entryPath } = state
    if (!background.value || entryPath === null) return true
    if (!isSettingsRoute(from) || isSettingsRoute(to)) return true
    if (to.fullPath !== entryPath || background.value.fullPath === entryPath) return true
    const { path, query, hash } = background.value
    return { path, query, hash, replace: true }
  })

  // afterEach runs synchronously right after currentRoute updates, so setting
  // or clearing the background route stays atomic with the route change and
  // never flashes the fallback behind the overlay.
  router.afterEach((to, from, failure) => {
    if (failure) return
    if (!isSettingsRoute(to)) {
      state.background.value = null
      state.entryPath = null
      return
    }

    if (!isSettingsRoute(from) && from.matched.length > 0 && from.name !== 'login') {
      state.background.value = from
      state.entryPath = from.fullPath
    }
  })
}

/** Origin route to render behind the desktop settings overlay, or null on direct entry. */
export function settingsBackground(
  router: Router,
): Readonly<ShallowRef<RouteLocationNormalizedLoaded | null>> {
  return shallowReadonly(returnState(router).background)
}

/**
 * While settings cover a background page, moves that page to `to` instead of
 * navigating: the window stays open and "Close" lands on the new target. Only
 * for pages that leave by themselves (deleted list, removed household).
 */
export function retargetSettingsBackground(router: Router, to: RouteLocationRaw): void {
  returnState(router).background.value = router.resolve(
    to,
  ) as unknown as RouteLocationNormalizedLoaded
}

/** Navigates back to where the user entered /settings, or replaces with home on direct entry. */
export function closeSettings(router: Router) {
  const state = returns.get(router)
  return backOrReplace(
    router,
    state?.entryPath ?? state?.background.value?.fullPath ?? { name: 'home' },
  )
}

/** Returns from a settings section to the phone index without adding a history entry. */
export function backToSettingsIndex(router: Router) {
  return backOrReplace(router, { name: 'settings' })
}
