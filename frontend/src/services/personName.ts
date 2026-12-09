import type { GroupMember, Item } from '@/types/api'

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
