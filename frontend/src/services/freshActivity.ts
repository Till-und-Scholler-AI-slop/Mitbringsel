import type { ActivityEntry } from '@/types/api'

/** How long another member's change counts as "just now" on the start page. */
export const FRESH_ACTIVITY_MS = 5 * 60_000

/**
 * Whether an activity entry gets the highlight: made by another member and
 * younger than `FRESH_ACTIVITY_MS`. An own entry, one of a deleted account
 * and any entry while the signed-in user is unknown never glow.
 */
export function isFreshActivity(
  entry: ActivityEntry,
  now: Date,
  currentUserId: string | null,
): boolean {
  if (currentUserId === null || entry.actorId === null || entry.actorId === currentUserId) {
    return false
  }
  return now.getTime() - Date.parse(entry.createdAt) < FRESH_ACTIVITY_MS
}
