/**
 * Remembers per household which overview tab is open and which list is pinned
 * beside the current one in the context column, on this device only (not
 * synced, ADR 0008).
 */
export const OVERVIEW_STORAGE_KEY = 'mitbringsel.overview'

export type OverviewTab = 'activity' | 'second'

export interface OverviewPrefs {
  pinnedListId?: string
  tab?: OverviewTab
}

type StoredOverviews = Record<string, OverviewPrefs>

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isOverviewTab(value: unknown): value is OverviewTab {
  return value === 'activity' || value === 'second'
}

// localStorage can throw (blocked site data, some private modes). Without it
// the activity tab is shown and the first other list is pinned.
function read(): StoredOverviews {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(OVERVIEW_STORAGE_KEY) ?? '{}')
    return isRecord(parsed) ? (parsed as StoredOverviews) : {}
  } catch {
    return {}
  }
}

function write(overviews: StoredOverviews) {
  try {
    localStorage.setItem(OVERVIEW_STORAGE_KEY, JSON.stringify(overviews))
  } catch {
    // Not remembered; see read().
  }
}

/** The remembered settings of a household; only valid values are kept. */
export function readOverview(groupId: string): OverviewPrefs {
  const stored: unknown = read()[groupId]
  if (!isRecord(stored)) return {}
  const prefs: OverviewPrefs = {}
  if (typeof stored.pinnedListId === 'string') prefs.pinnedListId = stored.pinnedListId
  if (isOverviewTab(stored.tab)) prefs.tab = stored.tab
  return prefs
}

/** Remembers the pinned list of a household; `null` forgets it. */
export function rememberPinnedList(groupId: string, listId: string | null) {
  const overviews = read()
  const prefs = readOverview(groupId)
  if ((prefs.pinnedListId ?? null) === listId) return
  if (listId === null) delete prefs.pinnedListId
  else prefs.pinnedListId = listId
  overviews[groupId] = prefs
  write(overviews)
}

/** Remembers the active overview tab of a household. */
export function rememberTab(groupId: string, tab: OverviewTab) {
  const overviews = read()
  const prefs = readOverview(groupId)
  if (prefs.tab === tab) return
  prefs.tab = tab
  overviews[groupId] = prefs
  write(overviews)
}

/**
 * The list to pin: `pinnedId` (the remembered one) if it is among `lists` and not the
 * current list, else the first list that is not the current one.
 */
export function pinnedListFor<T extends { id: string }>(
  pinnedId: string | undefined,
  lists: T[],
  currentId: string | undefined,
): T | undefined {
  const others = lists.filter((list) => list.id !== currentId)
  return others.find((list) => list.id === pinnedId) ?? others[0]
}
