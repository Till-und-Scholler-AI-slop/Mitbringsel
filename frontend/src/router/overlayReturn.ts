import { shallowReadonly, shallowRef, type ShallowRef } from 'vue'
import type {
  RouteLocationNormalizedGeneric,
  RouteLocationNormalizedLoaded,
  RouteLocationRaw,
  Router,
} from 'vue-router'

import { backOrReplace } from './historyNav'

/**
 * `meta.overlay` of a route shown as a window over another page on desktop
 * (#264, #352): returns the page to show behind the window when there is no
 * page to come from (direct link, reload). "Close" lands there, too.
 */
export type OverlayFallback = (route: OverlayRouteParts) => RouteLocationRaw

/** What the functions here read of a route, normalized or just resolved. */
type OverlayRouteParts = Pick<RouteLocationNormalizedGeneric, 'matched' | 'meta' | 'params'>

/** The app settings: the start page behind them. */
export const START_BEHIND: OverlayFallback = () => ({ name: 'home' })

/** Manage a household: its list view behind it, which opens its last list. */
export const HOUSEHOLD_BEHIND: OverlayFallback = (route) => ({
  name: 'group',
  params: { groupId: String(route.params.groupId) },
})

interface OverlayReturn {
  /** The route shown behind the window. It can move on while the window is open. */
  background: ShallowRef<RouteLocationNormalizedLoaded | null>
  /**
   * fullPath of the history entry before the overlay route. It stays fixed, so
   * closing (history back) can find that entry even after `background` moved on.
   */
  entryPath: string | null
}

// Stored per router instance so tests using separate routers stay isolated.
const returns = new WeakMap<Router, OverlayReturn>()

function returnState(router: Router): OverlayReturn {
  let state = returns.get(router)
  if (!state) {
    state = { background: shallowRef<RouteLocationNormalizedLoaded | null>(null), entryPath: null }
    returns.set(router, state)
  }
  return state
}

/** True when a route opens as a window over another page (`meta.overlay`). */
export function isOverlayRoute(route: OverlayRouteParts): boolean {
  return route.matched.some((record) => record.meta.overlay !== undefined)
}

/** The page behind an overlay route opened directly; home for any other route. */
export function overlayFallback(route: OverlayRouteParts): RouteLocationRaw {
  return route.meta.overlay?.(route) ?? { name: 'home' }
}

/**
 * Remembers the in-app route the user came from when entering an overlay route
 * so the desktop window can keep it mounted behind and "Close" can return there,
 * even after switching between overlay routes (e.g. settings sections).
 */
export function installOverlayReturn(router: Router): void {
  const state = returnState(router)
  state.background.value = null
  state.entryPath = null

  // When the background page moved on (retargetOverlayBackground), the history
  // entry before the overlay still holds the old route. Going there, by "Close"
  // or browser back, replaces that entry with the current background instead,
  // so the old route (e.g. a deleted list) is gone from the history.
  router.beforeEach((to, from) => {
    const { background, entryPath } = state
    if (!background.value || entryPath === null) return true
    if (!isOverlayRoute(from) || isOverlayRoute(to)) return true
    if (to.fullPath !== entryPath || background.value.fullPath === entryPath) return true
    const { path, query, hash } = background.value
    return { path, query, hash, replace: true }
  })

  // afterEach runs synchronously right after currentRoute updates, so setting
  // or clearing the background route stays atomic with the route change and
  // never flashes the fallback behind the window.
  router.afterEach((to, from, failure) => {
    if (failure) return
    if (!isOverlayRoute(to)) {
      state.background.value = null
      state.entryPath = null
      return
    }

    if (!isOverlayRoute(from) && from.matched.length > 0 && from.name !== 'login') {
      state.background.value = from
      state.entryPath = from.fullPath
    }
  })
}

/** Origin route to render behind the desktop window, or null on direct entry. */
export function overlayBackground(
  router: Router,
): Readonly<ShallowRef<RouteLocationNormalizedLoaded | null>> {
  return shallowReadonly(returnState(router).background)
}

/**
 * While a window covers a background page, moves that page to `to` instead of
 * navigating: the window stays open and "Close" lands on the new target. For
 * pages that leave by themselves (deleted list, removed household).
 */
export function retargetOverlayBackground(router: Router, to: RouteLocationRaw): void {
  returnState(router).background.value = router.resolve(
    to,
  ) as unknown as RouteLocationNormalizedLoaded
}

/**
 * Navigates back to where the user entered the overlay route, or replaces it
 * with the background (moved on) or the route's fallback on direct entry.
 */
export function closeOverlay(router: Router) {
  const state = returns.get(router)
  return backOrReplace(
    router,
    state?.entryPath ??
      state?.background.value?.fullPath ??
      overlayFallback(router.currentRoute.value),
  )
}

/** Returns from a settings section to the phone index without adding a history entry. */
export function backToSettingsIndex(router: Router) {
  return backOrReplace(router, { name: 'settings' })
}
