/**
 * Remembers which lists are shown grouped by category, on this device only:
 * grouping is a view and changes no data (ADR 0020). Lists are flat until
 * someone switches it on.
 */
export const GROUPED_LISTS_STORAGE_KEY = 'mitbringsel.groupedLists'

/**
 * Whether this device knows the switch "Nach Kategorien": the time it was
 * first shown, or USED. It names no list and no user, so it stays after a
 * logout like the locale and the theme.
 */
export const GROUP_SWITCH_STORAGE_KEY = 'mitbringsel.groupSwitch'
const USED = 'used'

/** How long the switch is marked as new if nobody uses it. */
export const GROUP_SWITCH_NEW_MS = 14 * 24 * 60 * 60 * 1000

// localStorage can throw (blocked site data, some private modes). Without it
// every list is flat.
function read(): string[] {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(GROUPED_LISTS_STORAGE_KEY) ?? '[]')
    return Array.isArray(parsed) ? parsed.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

/** Whether this device shows the list grouped by category. */
export function isGrouped(listId: string): boolean {
  return read().includes(listId)
}

export function rememberGrouped(listId: string, grouped: boolean): void {
  const lists = read()
  if (lists.includes(listId) === grouped) return
  const next = grouped ? [...lists, listId] : lists.filter((id) => id !== listId)
  try {
    localStorage.setItem(GROUPED_LISTS_STORAGE_KEY, JSON.stringify(next))
  } catch {
    // Not remembered; see read().
  }
}

/**
 * Whether to mark the switch as new. Call it when the switch shows: the first
 * call starts the 14 days. Without storage nothing is new, as the mark would
 * never go away.
 */
export function isGroupSwitchNew(): boolean {
  try {
    const stored = localStorage.getItem(GROUP_SWITCH_STORAGE_KEY)
    if (stored === USED) return false
    const now = Date.now()
    const firstShown = Number(stored)
    if (firstShown > 0 && firstShown <= now) return now - firstShown < GROUP_SWITCH_NEW_MS
    // Never shown, or no time that can be right.
    localStorage.setItem(GROUP_SWITCH_STORAGE_KEY, String(now))
    return true
  } catch {
    return false
  }
}

/**
 * Notes that the switch was used and returns whether that was the first time
 * on this device. Without storage it never is: the hint that follows must not
 * come again and again.
 */
export function noteGroupSwitchUsed(): boolean {
  try {
    if (localStorage.getItem(GROUP_SWITCH_STORAGE_KEY) === USED) return false
    localStorage.setItem(GROUP_SWITCH_STORAGE_KEY, USED)
    return true
  } catch {
    return false
  }
}
