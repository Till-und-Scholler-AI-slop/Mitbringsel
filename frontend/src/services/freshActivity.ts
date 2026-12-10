import type { ActivityEntry } from '@/types/api'

/** How long another member's change counts as "just now" on the start page. */
export const FRESH_ACTIVITY_MS = 5 * 60_000

/**
 * Whether an activity entry gets the highlight: made by another member (a
 * deleted account counts as another one, an own entry never glows) and
 * younger than `FRESH_ACTIVITY_MS`.
 */
export function isFreshActivity(
  entry: ActivityEntry,
  now: Date,
  currentUserId: string | null,
): boolean {
  if (entry.actorId === null || entry.actorId === currentUserId) return false
  return now.getTime() - Date.parse(entry.createdAt) < FRESH_ACTIVITY_MS
}
