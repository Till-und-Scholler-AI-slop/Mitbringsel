import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { effectScope, shallowRef, type EffectScope } from 'vue'

import { makeItem, makeRecipe } from '@/test/fixtures'
import { createFakeStores } from '@/test/stores'
import type { Item, RecipeSummary } from '@/types/api'

import { useRecipeOrigins } from '../useRecipeOrigins'

let scope: EffectScope | undefined

afterEach(() => {
  scope?.stop()
  vi.restoreAllMocks()
})

// Added just now, unless said otherwise.
const from = (
  recipeId: string | undefined,
  id = `i-${recipeId}`,
  createdAt = new Date().toISOString(),
) => makeItem({ id, recipeId, createdAt })

function summary(id: string, title: string): RecipeSummary {
  return {
    ...makeRecipe({ id, title }),
    relations: ['household'],
    ingredientNames: [],
    savedAt: null,
  }
}

function setup(initial: Item[], collection: RecipeSummary[] = []) {
  const { stores, services, storage } = createFakeStores({ userId: 'u1' })
  services.recipes.collection.mockResolvedValue(collection)
  const items = shallowRef(initial)
  scope = effectScope()
  const { originOf } = scope.run(() => useRecipeOrigins(() => items.value))!
  return {
    recipes: stores.recipes,
    collection: services.recipes.collection,
    storage,
    items,
    originOf,
  }
}

describe('useRecipeOrigins', () => {
  it('names the recipe of an item, and nothing without one', async () => {
    const { recipes, originOf } = setup([from('r1'), from(undefined)], [summary('r1', 'Lasagne')])
    await recipes.sync()

    expect(originOf(from('r1'))).toEqual({ recipeId: 'r1', title: 'Lasagne' })
    expect(originOf(from(undefined))).toBeNull()
  })

  it('reads the names on the device, also when no sync comes (offline)', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { storage, collection, originOf } = setup([])
    expect(storage.readRecipeTitles).toHaveBeenCalledOnce()
    await flushPromises()

    expect(collection).not.toHaveBeenCalled()
    expect(originOf(from('r1'))).toBeNull()
  })

  it('makes one request for 200 items of unknown recipes', async () => {
    const { recipes, collection, items } = setup([])
    await recipes.sync()
    collection.mockClear()

    items.value = Array.from({ length: 200 }, (_, i) => from(`r-${i % 40}`, `i-${i}`))
    await flushPromises()
    expect(collection).toHaveBeenCalledOnce()

    // Every change of the list looks at them again.
    items.value = items.value.slice(1)
    await flushPromises()
    expect(collection).toHaveBeenCalledOnce()
  })

  it('makes only the one of the start for a recipe the user cannot read', async () => {
    const { recipes, collection, items } = setup([])
    await recipes.sync()

    // The list comes after the sync has begun. One old item is enough.
    const yesterday = new Date(Date.now() - 24 * 3_600_000).toISOString()
    items.value = [
      from('r-private', 'new'),
      from('r-private', 'old', yesterday),
      from('r-private', 'newer'),
    ]
    await flushPromises()

    expect(collection).toHaveBeenCalledOnce()
  })

  it('tells a row when its recipe turns out to be unknown', async () => {
    const { recipes, originOf } = setup([from('r1')])
    expect(originOf(from('r1'))).toEqual({ recipeId: 'r1', title: null, pending: true })

    await recipes.sync()

    expect(originOf(from('r1'))).toEqual({ recipeId: 'r1', title: null })
  })

  it('makes none for known ones, or without a network', async () => {
    const { recipes, collection, items } = setup([], [summary('r1', 'Lasagne')])
    await recipes.sync()
    collection.mockClear()

    items.value = [from('r1')]
    await flushPromises()
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    items.value = [from('r2')]
    await flushPromises()

    expect(collection).not.toHaveBeenCalled()
  })

  it('keeps the object of a recipe when the list changes, so its rows stay as they are', async () => {
    const { recipes, items, originOf } = setup([from('r1')], [summary('r1', 'Lasagne')])
    await recipes.sync()
    const before = originOf(from('r1'))

    items.value = [from('r1'), from(undefined)]

    expect(originOf(from('r1'))).toBe(before)
  })
})
