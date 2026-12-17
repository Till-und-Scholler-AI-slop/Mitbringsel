import { describe, expect, it } from 'vitest'

import { makeActivityEntry } from '@/test/fixtures'
import type { GroupMember, Item } from '@/types/api'

import {
  activityActor,
  createdOf,
  currentName,
  firstName,
  personOf,
  updatedOf,
} from '../personName'

const members = [{ userId: 'u1', displayName: 'Sophie' }] as GroupMember[]

describe('personOf', () => {
  it('names a member', () => {
    expect(personOf('u1', members)).toEqual({ kind: 'member', name: 'Sophie' })
  })

  it('calls an unknown ID a former member', () => {
    expect(personOf('gone', members)).toEqual({ kind: 'former' })
  })

  it('calls no ID a deleted account', () => {
    expect(personOf(null, members)).toEqual({ kind: 'deleted' })
  })
})

const added = {
  createdBy: 'u1',
  createdAt: '2026-12-09T09:00:00Z',
  updatedBy: 'u1',
  updatedAt: '2026-12-09T09:00:00Z',
} as Item

describe('createdOf and updatedOf', () => {
  it('has no last change for an item nobody changed since it was added', () => {
    expect(createdOf(added, members)).toEqual({
      who: { kind: 'member', name: 'Sophie' },
      at: added.createdAt,
    })
    expect(updatedOf(added, members)).toBeUndefined()
  })

  it('has none for data from before the fields existed', () => {
    const old = { ...added, updatedBy: undefined, updatedAt: undefined } as unknown as Item
    expect(updatedOf(old, members)).toBeUndefined()
  })

  it('names who changed it later, even a deleted account', () => {
    const later = { ...added, updatedBy: null, updatedAt: '2026-12-09T09:08:00Z' }
    expect(updatedOf(later, members)).toEqual({ who: { kind: 'deleted' }, at: later.updatedAt })
  })
})

describe('currentName', () => {
  it('takes the current name of a member over the stored one', () => {
    expect(currentName('u1', members, 'Sophie Google')).toBe('Sophie')
  })

  it('keeps the stored name of someone who left, and of no user', () => {
    expect(currentName('gone', members, 'Jonas')).toBe('Jonas')
    expect(currentName(null, members, null)).toBeNull()
  })
})

describe('activityActor', () => {
  const sophie = [
    { userId: 'u1', displayName: 'Sophie', avatarUrl: 'https://example.com/new.png' },
  ] as GroupMember[]

  it('shows a member with the current name and picture', () => {
    const entry = makeActivityEntry({
      actorId: 'u1',
      actorName: 'Sophie Google',
      actorAvatarUrl: 'https://example.com/old.png',
    })

    expect(activityActor(entry, sophie)).toEqual({
      kind: 'person',
      name: 'Sophie',
      avatarUrl: 'https://example.com/new.png',
    })
  })

  it('shows a former member with the name saved with the entry', () => {
    const entry = makeActivityEntry({
      actorId: 'gone',
      actorName: 'Jonas',
      actorAvatarUrl: 'https://example.com/j.png',
    })

    expect(activityActor(entry, sophie)).toEqual({
      kind: 'person',
      name: 'Jonas',
      avatarUrl: 'https://example.com/j.png',
    })
  })

  it('shows a deleted account without an actor', () => {
    const entry = makeActivityEntry({ actorId: null, actorName: null })

    expect(activityActor(entry, sophie)).toEqual({ kind: 'deleted' })
  })
})

describe('firstName', () => {
  it('takes the first word of a full name', () => {
    expect(firstName('Lena Hoffmann')).toBe('Lena')
    expect(firstName('  Anna   Maria Schmidt ')).toBe('Anna')
  })

  it('keeps a name of one word, trimmed', () => {
    expect(firstName(' Jonas ')).toBe('Jonas')
  })

  it('gives an empty name back empty', () => {
    expect(firstName('')).toBe('')
    expect(firstName('   ')).toBe('')
  })
})
