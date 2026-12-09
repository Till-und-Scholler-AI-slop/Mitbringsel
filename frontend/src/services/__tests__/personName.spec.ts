import { describe, expect, it } from 'vitest'

import type { GroupMember } from '@/types/api'

import type { Item } from '@/types/api'

import { createdOf, personOf, updatedOf } from '../personName'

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
