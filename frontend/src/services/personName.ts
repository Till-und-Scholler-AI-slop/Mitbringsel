import type { ActivityEntry, GroupMember, Item } from '@/types/api'

/**
 * Who did something to an item: a known member, someone who left the
 * household (the ID is set, but no member has it), or a deleted account
 * (the server sends null).
 */
export type Person = { kind: 'member'; name: string } | { kind: 'former' } | { kind: 'deleted' }

/** Who did something to an item, and when. */
export interface Action {
  who: Person
  /** ISO date-time. */
  at: string
}

export function personOf(userId: string | null, members: GroupMember[]): Person {
  if (userId === null) return { kind: 'deleted' }
  const member = members.find((m) => m.userId === userId)
  return member ? { kind: 'member', name: member.displayName } : { kind: 'former' }
}

/** Who added the item and when. */
export function createdOf(item: Item, members: GroupMember[]): Action {
  return { who: personOf(item.createdBy, members), at: item.createdAt }
}

/**
 * Who changed the item last and when; undefined if nobody did since it was
 * added, also for data from before the fields existed.
 */
export function updatedOf(item: Item, members: GroupMember[]): Action | undefined {
  if (!item.updatedAt || Date.parse(item.updatedAt) <= Date.parse(item.createdAt)) return undefined
  return { who: personOf(item.updatedBy ?? null, members), at: item.updatedAt }
}

/**
 * The current name of a user: the member's name if they are still in the
 * household, otherwise `stored`, the name saved with the record (e.g. the
 * creator of an invite). Names change (ADR 0015), the stored one is as old
 * as the record.
 */
export function currentName(
  userId: string | null,
  members: GroupMember[],
  stored: string | null,
): string | null {
  if (userId === null) return stored
  return members.find((m) => m.userId === userId)?.displayName ?? stored
}

/** Who an activity row shows: a person with a picture, or a deleted account. */
export type ActivityActor =
  { kind: 'person'; name: string; avatarUrl: string | null } | { kind: 'deleted' }

/**
 * Who did what an activity entry says (ADR 0015, D8): a member with their
 * current name and picture; someone who left the household with the name
 * and picture saved with the entry; nobody (the account is deleted) if the
 * entry has no actor.
 */
export function activityActor(entry: ActivityEntry, members: GroupMember[]): ActivityActor {
  if (entry.actorId === null) return { kind: 'deleted' }
  const member = members.find((m) => m.userId === entry.actorId)
  if (member) return { kind: 'person', name: member.displayName, avatarUrl: member.avatarUrl }
  return { kind: 'person', name: entry.actorName ?? '', avatarUrl: entry.actorAvatarUrl }
}

/**
 * The first word of a display name ("Lena" for "Lena Hoffmann"); a name of
 * one word, or none, comes back trimmed and otherwise unchanged.
 */
export function firstName(displayName: string): string {
  return displayName.trim().split(/\s+/)[0] ?? ''
}
