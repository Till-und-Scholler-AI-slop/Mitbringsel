/**
 * Remembers which recipes were deleted in this tab, so the browser's back
 * (or forward) skips their read page instead of opening a page for a
 * recipe that no longer exists (#374). Offline the read page could not
 * tell a deleted recipe from one that is just not on this device.
 *
 * sessionStorage lives exactly as long as the tab's history: it survives a
 * reload, which keeps the history, and ends with the tab or the closed app,
 * whose history ends too. IDs are never reused, so none is ever forgotten.
 */
export const DELETED_RECIPES_STORAGE_KEY = 'mitbringsel.deletedRecipes'

// sessionStorage can throw (blocked site data, some private modes). Without
// it back opens the read page, which then says the recipe is gone.
function read(): string[] {
  try {
    const parsed: unknown = JSON.parse(sessionStorage.getItem(DELETED_RECIPES_STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

export function rememberDeletedRecipe(id: string) {
  const ids = read()
  if (ids.includes(id)) return
  try {
    sessionStorage.setItem(DELETED_RECIPES_STORAGE_KEY, JSON.stringify([...ids, id]))
  } catch {
    // Not remembered; see read().
  }
}

/** Whether the recipe `id` was deleted in this tab. */
export function wasDeletedHere(id: string): boolean {
  return read().includes(id)
}
