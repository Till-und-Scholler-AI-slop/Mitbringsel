import { LAST_LIST_STORAGE_KEY } from '@/services/lastList'
import { OVERVIEW_STORAGE_KEY } from '@/services/contextOverview'
import { GROUPED_LISTS_STORAGE_KEY } from '@/services/groupedLists'
import { PENDING_STORAGE_KEY } from '@/services/preferences'
import { RECENT_TARGETS_STORAGE_KEY } from '@/services/recentTargets'
import { SIGNED_IN_STORAGE_KEY } from '@/services/signedInMarker'

/**
 * The localStorage keys that belong to the signed-in user (they hold
 * household or list IDs, unsent profile changes, or say that someone was
 * signed in). An allowlist on purpose: device preferences such as the locale
 * and the theme are not listed and so survive. A new per-user key must be
 * added here.
 */
export const USER_STORAGE_KEYS: readonly string[] = [
  SIGNED_IN_STORAGE_KEY,
  LAST_LIST_STORAGE_KEY,
  OVERVIEW_STORAGE_KEY,
  PENDING_STORAGE_KEY,
  RECENT_TARGETS_STORAGE_KEY,
  GROUPED_LISTS_STORAGE_KEY,
]

/**
 * Removes everything of the previous user from localStorage. Call it next to
 * the clearing of the local data: on logout, when /me reports another user,
 * and on account deletion.
 */
export function clearUserLocalKeys() {
  for (const key of USER_STORAGE_KEYS) {
    // localStorage can throw (blocked site data); the other keys still go.
    try {
      localStorage.removeItem(key)
    } catch {
      // Nothing stored that could be removed.
    }
  }
}
