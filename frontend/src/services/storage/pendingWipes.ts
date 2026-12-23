/**
 * The users who signed out while the stored database could not be opened
 * (#489), so their data is still on the device. In localStorage and not in
 * memory: the tab may be closed before the database opens, and then the next
 * tab that opens it has to remove the data (localData).
 *
 * Not one of the USER_STORAGE_KEYS: it has to survive the sign-out, and the
 * next sign-in of someone else.
 */
export const PENDING_WIPES_STORAGE_KEY = 'mitbringsel.pendingWipes'

export function readPendingWipes(): string[] {
  // localStorage can throw (blocked site data); then there is no IndexedDB
  // either, so nothing is left to remove.
  try {
    const ids: unknown = JSON.parse(localStorage.getItem(PENDING_WIPES_STORAGE_KEY) ?? '[]')
    return Array.isArray(ids) ? ids.filter((id) => typeof id === 'string') : []
  } catch {
    return []
  }
}

export function addPendingWipe(userId: string) {
  write([...new Set([...readPendingWipes(), userId])])
}

export function removePendingWipes(userIds: string[]) {
  write(readPendingWipes().filter((id) => !userIds.includes(id)))
}

function write(userIds: string[]) {
  try {
    if (userIds.length > 0) {
      localStorage.setItem(PENDING_WIPES_STORAGE_KEY, JSON.stringify(userIds))
    } else {
      localStorage.removeItem(PENDING_WIPES_STORAGE_KEY)
    }
  } catch (err) {
    console.warn('pending wipes: could not be stored', err)
  }
}
