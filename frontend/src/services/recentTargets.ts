/**
 * Remembers which lists the last recipes went to on this device, so the
 * sheet "Auf die Liste" can preselect and offer them (#460). Opening a list
 * does not count; that is lastList.ts.
 */
export const RECENT_TARGETS_STORAGE_KEY = 'mitbringsel.recentTargets'

const MAX_RECENT_TARGETS = 3

/**
 * The IDs of the lists, newest first, at most 3. They may be gone or
 * archived by now: look them up among the lists of the user.
 */
export function recentTargets(): string[] {
  // localStorage can throw (blocked site data, some private modes). Without
  // it no list counts as used.
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECENT_TARGETS_STORAGE_KEY) ?? '[]')
    if (!Array.isArray(parsed)) return []
    return parsed.filter((id) => typeof id === 'string').slice(0, MAX_RECENT_TARGETS)
  } catch {
    return []
  }
}

/** Call it once a recipe was put on the list. */
export function rememberTarget(listId: string): void {
  const others = recentTargets().filter((id) => id !== listId)
  const targets = [listId, ...others].slice(0, MAX_RECENT_TARGETS)
  try {
    localStorage.setItem(RECENT_TARGETS_STORAGE_KEY, JSON.stringify(targets))
  } catch {
    // Not remembered; see recentTargets().
  }
}
