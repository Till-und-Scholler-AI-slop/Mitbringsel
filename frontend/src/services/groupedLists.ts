/**
 * Remembers which lists are shown grouped by category, on this device only:
 * grouping is a view and changes no data (ADR 0020). Lists are flat until
 * someone switches it on.
 */
export const GROUPED_LISTS_STORAGE_KEY = 'mitbringsel.groupedLists'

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
