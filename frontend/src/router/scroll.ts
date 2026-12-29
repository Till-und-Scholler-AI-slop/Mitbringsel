import type { RouteLocationNormalized, RouterScrollBehavior } from 'vue-router'

import { recipeAreaOf } from '@/components/recipes/recipeAreas'

import { isOverlayRoute } from './overlayReturn'
import { scrollReady } from './scrollHold'

/**
 * Where the page scrolls after a navigation (vue-router's scrollBehavior).
 *
 * With a scrollBehavior, vue-router turns the browser's own restoring off
 * (`history.scrollRestoration = 'manual'`), so back and forward restore the
 * position here, on every page. Back to the recipes area it lands where it
 * was: the grid stands at once from memory (PLAN "Zurück vom Rezept").
 * A page that has to load its content first makes this wait (scrollHold.ts);
 * if the user goes elsewhere meanwhile, vue-router drops the position.
 *
 * The recipes area changes its query while one stays on it (the search,
 * later the filters): that keeps the position. Into the area, out of it (a
 * recipe) and to another area the new content starts at its top. So does a
 * recipe opened from a shopping list (#527), however far that was scrolled.
 * Every other navigation keeps the position, as before there was a
 * scrollBehavior. Into and out of a window (settings, manage household)
 * keeps it too: on the desktop the page stays behind the window.
 */
export const scrollBehavior: RouterScrollBehavior = (to, from, savedPosition) => {
  if (savedPosition) return scrollReady().then(() => savedPosition)
  if (isOverlayRoute(to) || isOverlayRoute(from)) return false
  if (to.name === 'recipe' && from.name === 'list') return { top: 0 }
  if (!isRecipes(to) && !isRecipes(from)) return false
  if (isRecipes(to) && isRecipes(from) && recipeAreaOf(to.query) === recipeAreaOf(from.query)) {
    return false
  }
  return { top: 0 }
}

function isRecipes(route: RouteLocationNormalized): boolean {
  return route.name === 'recipes'
}
