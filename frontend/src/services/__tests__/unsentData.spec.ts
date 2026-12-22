import { afterEach, describe, expect, it, vi } from 'vitest'

import { contentOf, type RecipeDraft } from '@/services/recipeContent'
import type { OutboxEntry } from '@/services/sync/outbox'
import { makeRecipe } from '@/test/fixtures'
import type { Recipe } from '@/types/api'

import { readUnsentData, type UnsentReader } from '../unsentData'

const SAVED = makeRecipe({ id: 'r1', title: 'Pfannkuchen' })

function draftOf(recipe: Recipe, title = recipe.title): RecipeDraft {
  return {
    id: recipe.id,
    baseSeq: recipe.serverSeq,
    content: { ...contentOf(recipe), title },
    editor: null,
    createdAt: '2026-01-02T10:00:00Z',
    updatedAt: '2026-01-02T10:00:00Z',
  }
}

function entry(seq: number): OutboxEntry {
  return { seq, queuedAt: 1, change: { kind: 'remove', itemId: `i${seq}` } }
}

function fakeStorage(
  local: {
    outbox?: OutboxEntry[] | null
    recipes?: Recipe[] | null
    drafts?: RecipeDraft[] | null
  } = {},
) {
  return {
    readOutbox: vi.fn<UnsentReader['readOutbox']>().mockResolvedValue(local.outbox ?? null),
    readRecipes: vi.fn<UnsentReader['readRecipes']>().mockResolvedValue(local.recipes ?? null),
    readRecipeDrafts: vi
      .fn<UnsentReader['readRecipeDrafts']>()
      .mockResolvedValue(local.drafts ?? null),
  }
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('readUnsentData', () => {
  it('reads the data of the given user', async () => {
    const storage = fakeStorage()

    await readUnsentData(storage, 'u1')

    expect(storage.readOutbox).toHaveBeenCalledWith('u1')
    expect(storage.readRecipes).toHaveBeenCalledWith('u1')
    expect(storage.readRecipeDrafts).toHaveBeenCalledWith('u1')
  })

  it.each<{ name: string; draft: RecipeDraft; drafts: number }>([
    { name: 'an edited draft', draft: draftOf(SAVED, 'Pfannkuchen mit Apfel'), drafts: 1 },
    { name: 'a draft left as it was', draft: draftOf(SAVED), drafts: 0 },
    {
      name: 'a recipe never saved',
      draft: { ...draftOf(makeRecipe({ id: 'r2' })), baseSeq: null },
      drafts: 1,
    },
    {
      name: 'a copy of a recipe, left as it was',
      draft: { ...draftOf(makeRecipe({ id: 'r2' })), baseSeq: null, copiedFromId: 'r9' },
      drafts: 1,
    },
    {
      name: 'a draft of a recipe deleted elsewhere',
      draft: draftOf(makeRecipe({ id: 'r3' })),
      drafts: 1,
    },
  ])('counts $name as $drafts', async ({ draft, drafts }) => {
    const storage = fakeStorage({ recipes: [SAVED], drafts: [draft] })

    expect(await readUnsentData(storage, 'u1')).toEqual({ pending: 0, drafts })
  })

  it('counts outbox entries and drafts separately', async () => {
    const storage = fakeStorage({
      outbox: [entry(1), entry(2)],
      recipes: [SAVED],
      drafts: [draftOf(SAVED, 'Pfannkuchen mit Apfel')],
    })

    expect(await readUnsentData(storage, 'u1')).toEqual({ pending: 2, drafts: 1 })
  })

  it('counts nothing when nothing is stored (null)', async () => {
    expect(await readUnsentData(fakeStorage(), 'u1')).toEqual({ pending: 0, drafts: 0 })
  })

  it('still counts the drafts when the outbox is unreadable', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const storage = fakeStorage({ drafts: [draftOf(SAVED)] })
    storage.readOutbox.mockRejectedValue(new Error('idb'))

    expect(await readUnsentData(storage, 'u1')).toEqual({ pending: 0, drafts: 1 })
    expect(warn).toHaveBeenCalledTimes(1)
  })

  it.each(['readRecipes', 'readRecipeDrafts'] as const)(
    'still counts the outbox when %s fails',
    async (method) => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const storage = fakeStorage({ outbox: [entry(1)], drafts: [draftOf(SAVED)] })
      storage[method].mockRejectedValue(new Error('idb'))

      expect(await readUnsentData(storage, 'u1')).toEqual({ pending: 1, drafts: 0 })
      expect(warn).toHaveBeenCalledTimes(1)
    },
  )
})
