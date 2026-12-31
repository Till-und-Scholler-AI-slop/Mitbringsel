import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import { OPENED_RECIPES_MAX } from '@/stores/openedRecipes'
import { makeRecipe, makeRecipeImage } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeSummary } from '@/types/api'

// The recipes of others opened last, in the memory of the tab (#453), through
// the recipes store. Nothing is saved here: the copies on the device are in
// savedRecipes.spec.ts.

const TOM = { id: 'u2', displayName: 'Tom', avatarUrl: null }
const groupRemoved = {
  type: 'groupRemoved',
  payload: { groupId: 'g1', actorId: 'u2', reason: 'removed' },
} as const

const summaryOf = (recipe: Recipe): RecipeSummary => ({
  ...recipe,
  savedAt: null,
  ingredientNames: [],
  relations: ['household'],
})

let fake: FakeStoresContext
let userId: string | null
/** What the server has and the user may read. */
let readable: Map<string, Recipe>

beforeEach(() => {
  userId = 'u1'
  readable = new Map()
  fake = createFakeStores({ userId: () => userId })
  const { get, collection, getMany, save, unsave } = fake.services.recipes
  get.mockImplementation(async (id) => {
    const recipe = readable.get(id)
    if (!recipe) throw new ApiError('RECIPE_NOT_FOUND', 404)
    return recipe
  })
  collection.mockImplementation(async () => [...readable.values()].map(summaryOf))
  getMany.mockResolvedValue([])
  save.mockResolvedValue(undefined)
  unsave.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.restoreAllMocks()
})

function share(id: string, overrides: Partial<Recipe> = {}) {
  const recipe = makeRecipe({ id, title: id, author: TOM, ...overrides })
  readable.set(id, recipe)
  return recipe
}
const recipes = () => fake.stores.recipes
const held = (...ids: string[]) => ids.filter((id) => recipes().heldRecipe(id) !== null)

async function open(...ids: string[]) {
  for (const id of ids) await recipes().fetch(id)
  await flushPromises()
}

describe('the recipes of others opened last', () => {
  it('stay readable without a connection, and only in memory', async () => {
    const recipe = share('a')
    await open('a')
    fake.services.recipes.get.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))

    await expect(recipes().fetch('a')).rejects.toThrow()

    expect(recipes().heldRecipe('a')).toEqual(recipe)
    // Not saved, so nothing of it may go to the device.
    expect(recipes().savedRecipe('a')).toBeNull()
    expect(fake.storage.addSavedRecipe).not.toHaveBeenCalled()
    expect(fake.storage.writeRecipes).not.toHaveBeenCalled()
  })

  it('do not include an own one', async () => {
    share('own', { author: { ...TOM, id: 'u1' } })
    await open('own')

    expect(recipes().get('own')).not.toBeNull()
    expect(recipes().heldRecipe('own')).toBeNull()
  })

  it('has the newest version', async () => {
    share('a')
    await open('a')
    share('a', { title: 'neu', serverSeq: 2 })
    await open('a')

    expect(recipes().heldRecipe('a')?.title).toBe('neu')
  })

  it('are at most ten; the one not opened for the longest time goes', async () => {
    const ids = Array.from({ length: OPENED_RECIPES_MAX }, (_, i) => `r${i}`)
    for (const id of [...ids, 'x', 'y']) share(id)
    await open(...ids)
    expect(held(...ids)).toEqual(ids)
    // Opened again, r1 online and r0 without a connection.
    await open('r1')
    fake.services.recipes.get.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
    await expect(recipes().fetch('r0')).rejects.toThrow()

    await open('x', 'y')

    expect(OPENED_RECIPES_MAX).toBe(10)
    expect(held(...ids, 'x', 'y')).toEqual([
      'r0',
      'r1',
      ...ids.filter((id) => !['r0', 'r1', 'r2', 'r3'].includes(id)),
      'x',
      'y',
    ])
  })
})

describe('one goes', () => {
  beforeEach(async () => {
    share('a')
    share('b')
    await open('a', 'b')
  })

  it('when opening it finds it gone', async () => {
    readable.delete('a')
    await open('a')

    expect(held('a', 'b')).toEqual(['b'])
  })

  it('when bookmarking it finds it gone', async () => {
    fake.services.recipes.save.mockRejectedValue(new ApiError('RECIPE_NOT_FOUND', 404))

    await expect(recipes().setSaved(readable.get('a')!, true)).rejects.toThrow()

    expect(held('a', 'b')).toEqual(['b'])
  })

  it('when the collection no longer names it', async () => {
    readable.delete('a')

    await recipes().sync()

    expect(held('a', 'b')).toEqual(['b'])
  })

  it('but not when the collection could not be loaded', async () => {
    readable.delete('a')
    fake.services.recipes.collection.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))

    await recipes().sync()

    expect(held('a', 'b')).toEqual(['a', 'b'])
  })

  it('with all others at once when the user left a household', async () => {
    fake.services.recipes.collection.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))

    fake.events.emit(groupRemoved)

    expect(held('a', 'b')).toEqual([])
  })

  it('with all others when the user changes', async () => {
    userId = 'u3'
    recipes().reset()

    expect(held('a', 'b')).toEqual([])
  })
})

describe('a late answer', () => {
  /** Opens `a`; the answer, as it is now, waits for the returned function. */
  function openSlowly() {
    const answer = deferred<Recipe>()
    fake.services.recipes.get.mockReturnValueOnce(answer.promise)
    const recipe = readable.get('a')!
    const opened = recipes().fetch('a')
    return async () => {
      answer.resolve(recipe)
      await opened
    }
  }

  it('does not bring one back after the user left a household', async () => {
    share('a')
    const answer = openSlowly()
    fake.events.emit(groupRemoved)
    await answer()

    expect(held('a')).toEqual([])
  })

  it('does not bring one back that a newer collection does not name', async () => {
    share('a')
    const answer = openSlowly()
    await flushPromises()
    readable.delete('a')
    await recipes().sync()
    await answer()

    expect(held('a')).toEqual([])
  })

  it('of the collection does not remove one opened after it was asked for', async () => {
    const answer = deferred<RecipeSummary[]>()
    fake.services.recipes.collection.mockReturnValueOnce(answer.promise)
    const synced = recipes().sync()
    share('a')
    await open('a')

    answer.resolve([])
    await synced

    expect(held('a')).toEqual(['a'])
  })
})

describe('what changes without a new version', () => {
  it('comes from the collection', async () => {
    share('a')
    await open('a')
    const image = makeRecipeImage()
    share('a', { author: { ...TOM, displayName: 'Thomas' }, image, imageSeq: 4, saved: true })

    await recipes().sync()

    expect(recipes().heldRecipe('a')).toMatchObject({
      author: { displayName: 'Thomas' },
      image,
      imageSeq: 4,
      saved: true,
    })
  })

  it('has the bookmark as set here, also after an older collection', async () => {
    const recipe = share('a', { saved: true })
    await open('a')
    const answer = deferred<RecipeSummary[]>()
    fake.services.recipes.collection.mockReturnValueOnce(answer.promise)
    const synced = recipes().sync()
    await flushPromises()

    await recipes().setSaved(recipe, false)
    expect(recipes().heldRecipe('a')?.saved).toBe(false)
    share('a', { saved: false })
    answer.resolve([summaryOf(recipe)])
    await synced

    expect(recipes().heldRecipe('a')?.saved).toBe(false)
  })
})
