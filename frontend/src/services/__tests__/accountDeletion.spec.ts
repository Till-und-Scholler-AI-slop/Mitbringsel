import { describe, expect, it } from 'vitest'

import { makeMember } from '@/test/fixtures'
import type { AccountDeletionPreview, DeletionTransfer } from '@/types/api'

import {
  diffPreview,
  initialSelection,
  isConfirmed,
  mergeSelection,
  toRequest,
} from '../accountDeletion'

const JONAS = makeMember({ userId: 'jonas', displayName: 'Jonas', role: 'admin' })
const SOPHIE = makeMember({ userId: 'sophie', displayName: 'Sophie' })

function transfer(overrides: Partial<DeletionTransfer> = {}): DeletionTransfer {
  return {
    groupId: 'g1',
    groupName: 'WG Kaiserstraße',
    listCount: 2,
    members: [JONAS, SOPHIE],
    suggestedSuccessorId: 'jonas',
    ...overrides,
  }
}

function preview(overrides: Partial<AccountDeletionPreview> = {}): AccountDeletionPreview {
  return { transfers: [], deletions: [], leaves: [], ...overrides }
}

const solo = { groupId: 'g2', groupName: 'Solo', listCount: 1 }

describe('isConfirmed', () => {
  it.each([
    ['löschen', 'löschen', true],
    ['  Löschen ', 'löschen', true],
    ['LÖSCHEN', 'löschen', true],
    ['lösche', 'löschen', false],
    ['', 'löschen', false],
    ['delete', 'löschen', false],
    ['delete', 'delete', true],
    ['löschen', 'delete', false],
  ])('%j against %j is %s', (input, word, expected) => {
    expect(isConfirmed(input, word)).toBe(expected)
  })
})

describe('initialSelection', () => {
  it('takes the suggestion of every transfer', () => {
    const p = preview({
      transfers: [transfer(), transfer({ groupId: 'g3', suggestedSuccessorId: 'sophie' })],
    })

    expect(initialSelection(p)).toEqual({ g1: 'jonas', g3: 'sophie' })
  })

  it('is empty without transfers', () => {
    expect(initialSelection(preview({ deletions: [solo] }))).toEqual({})
  })
})

describe('mergeSelection', () => {
  it('keeps a choice whose person is still a member', () => {
    expect(mergeSelection({ g1: 'sophie' }, preview({ transfers: [transfer()] }))).toEqual({
      g1: 'sophie',
    })
  })

  it('falls back to the suggestion when the person left', () => {
    const p = preview({
      transfers: [transfer({ members: [SOPHIE], suggestedSuccessorId: 'sophie' })],
    })

    expect(mergeSelection({ g1: 'jonas' }, p)).toEqual({ g1: 'sophie' })
  })

  it('suggests for new transfers and drops groups that are gone', () => {
    const p = preview({ transfers: [transfer({ groupId: 'g9', suggestedSuccessorId: 'sophie' })] })

    expect(mergeSelection({ g1: 'jonas' }, p)).toEqual({ g9: 'sophie' })
  })
})

describe('diffPreview', () => {
  const old = preview({ transfers: [transfer()], deletions: [solo] })

  it('is empty for an unchanged preview', () => {
    expect(diffPreview(old, old, { g1: 'jonas' })).toEqual([])
  })

  it('is empty when only another person left', () => {
    const now = preview({
      transfers: [transfer({ members: [JONAS], suggestedSuccessorId: 'jonas' })],
      deletions: [solo],
    })

    expect(diffPreview(old, now, { g1: 'jonas' })).toEqual([])
  })

  it('reports a chosen successor who left, with the new suggestion', () => {
    const now = preview({
      transfers: [transfer({ members: [SOPHIE], suggestedSuccessorId: 'sophie' })],
      deletions: [solo],
    })

    expect(diffPreview(old, now, { g1: 'jonas' })).toEqual([
      {
        kind: 'successorLeft',
        groupId: 'g1',
        groupName: 'WG Kaiserstraße',
        formerName: 'Jonas',
        suggestedName: 'Sophie',
      },
    ])
  })

  it('reports a group used alone that got members', () => {
    const now = preview({
      transfers: [transfer(), transfer({ groupId: 'g2', groupName: 'Solo' })],
    })

    expect(diffPreview(old, now, {})).toEqual([
      { kind: 'soloJoined', groupId: 'g2', groupName: 'Solo' },
    ])
  })

  it('reports a shared group that became solo', () => {
    const now = preview({
      deletions: [solo, { groupId: 'g1', groupName: 'WG Kaiserstraße', listCount: 2 }],
    })

    expect(diffPreview(old, now, { g1: 'jonas' })).toEqual([
      { kind: 'becameSolo', groupId: 'g1', groupName: 'WG Kaiserstraße' },
    ])
  })

  it('reports a group the user only left that they now own with others', () => {
    const before = preview({ leaves: [{ groupId: 'g1', groupName: 'Familie', role: 'admin' }] })
    const now = preview({ transfers: [transfer({ groupId: 'g1', groupName: 'Familie' })] })

    expect(diffPreview(before, now, {})).toEqual([
      { kind: 'becameOwner', groupId: 'g1', groupName: 'Familie' },
    ])
  })

  it('reports a group the user only left that they now own alone', () => {
    const before = preview({ leaves: [{ groupId: 'g1', groupName: 'Familie', role: 'admin' }] })
    const now = preview({ deletions: [{ groupId: 'g1', groupName: 'Familie', listCount: 1 }] })

    expect(diffPreview(before, now, {})).toEqual([
      { kind: 'becameSolo', groupId: 'g1', groupName: 'Familie' },
    ])
  })

  it('reports added and removed groups', () => {
    const now = preview({
      transfers: [transfer()],
      leaves: [{ groupId: 'g5', groupName: 'Neu', role: 'member' }],
    })

    expect(diffPreview(old, now, { g1: 'jonas' })).toEqual([
      { kind: 'groupAdded', groupId: 'g5', groupName: 'Neu' },
      { kind: 'groupRemoved', groupName: 'Solo' },
    ])
  })

  it('combines several changes', () => {
    const now = preview({
      transfers: [
        transfer({ members: [SOPHIE], suggestedSuccessorId: 'sophie' }),
        transfer({ groupId: 'g2', groupName: 'Solo' }),
      ],
    })

    expect(diffPreview(old, now, { g1: 'jonas' }).map((c) => c.kind)).toEqual([
      'successorLeft',
      'soloJoined',
    ])
  })

  it('does not report a leave that stays a leave', () => {
    const leave = { groupId: 'g7', groupName: 'Chor', role: 'admin' as const }

    expect(diffPreview(preview({ leaves: [leave] }), preview({ leaves: [leave] }), {})).toEqual([])
  })
})

describe('toRequest', () => {
  it('sends the chosen successors and the groups to delete', () => {
    const p = preview({ transfers: [transfer()], deletions: [solo] })

    expect(toRequest(p, { g1: 'sophie' })).toEqual({
      successors: [{ groupId: 'g1', userId: 'sophie' }],
      deleteGroupIds: ['g2'],
    })
  })

  it('falls back to the suggestion without a choice', () => {
    expect(toRequest(preview({ transfers: [transfer()] }), {})).toEqual({
      successors: [{ groupId: 'g1', userId: 'jonas' }],
      deleteGroupIds: [],
    })
  })

  it('sends empty lists for an account without groups', () => {
    expect(toRequest(preview(), {})).toEqual({ successors: [], deleteGroupIds: [] })
  })
})
