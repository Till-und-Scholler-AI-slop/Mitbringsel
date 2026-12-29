/**
 * Whether the screen stays on while a recipe is open (#647): off until someone
 * switches it on, then remembered on this device. It names no recipe and no
 * user, so it stays after a logout like the locale and the theme.
 */
export const SCREEN_ON_STORAGE_KEY = 'mitbringsel.recipeScreenOn'
const ON = 'on'

// localStorage can throw (blocked site data, some private modes). Without it
// the switch counts until the recipe is left.
export function isScreenOnRemembered(): boolean {
  try {
    return localStorage.getItem(SCREEN_ON_STORAGE_KEY) === ON
  } catch {
    return false
  }
}

export function rememberScreenOn(on: boolean): void {
  try {
    if (on) localStorage.setItem(SCREEN_ON_STORAGE_KEY, ON)
    else localStorage.removeItem(SCREEN_ON_STORAGE_KEY)
  } catch {
    // Not remembered; see isScreenOnRemembered().
  }
}
