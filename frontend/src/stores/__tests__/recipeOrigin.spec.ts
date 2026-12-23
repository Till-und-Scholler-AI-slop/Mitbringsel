import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { beforeEach, describe, expect, it } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'

import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import type { RecipeTitle } from '@/services/recipeOrigin'
import { createLocalData } from '@/services/storage/localData'
import { makeRecipe, makeUser } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import { createFakeStores } from '@/test/stores'
import type { Recipe, RecipeSummary } from '@/types/api'

// Where an item of a list comes from (issue #527): the names behind
// `item.recipeId`, and what of them stays on the device.

const ME = 'u1'
const OWN = 'r-own'
const LASAGNE = 'r-lasagne'
const QUICHE = 'r-quiche'

function summary(
  id: string,
  title: string,
  relations: RecipeSummary['relations'] = ['household'],
): RecipeSummary {
  const recipe = makeRecipe({ id, title })
  return { ...recipe, relations, ingredientNames: [], savedAt: null }
}

const lasagne = summary(LASAGNE, 'Lasagne')
const quiche = summary(QUICHE, 'Lauch-Quiche', ['saved'])
const title = (s: RecipeSummary): RecipeTitle => ({ id: s.id, title: s.title })
const own = (overrides: Partial<Recipe> = {}) =>
  makeRecipe({ id: OWN, title: 'Pfannkuchen', ...overrides })

const offline = () => new ApiError(ERROR_CODE_NETWORK)
const gone = () => new ApiError('RECIPE_NOT_FOUND', 404)
const groupRemoved = {
  type: 'groupRemoved',
  payload: { groupId: 'g1', actorId: ME, reason: 'removed' },
} as const

function setup(collection: RecipeSummary[] = [], userId: () => string | null = () => ME) {
  const context = createFakeStores({ userId })
  const { recipes } = context.stores
  context.services.recipes.collection.mockResolvedValue(collection)
  context.services.recipes.getMany.mockResolvedValue([])
  return {
    ...context,
    recipes,
    synced: () => context.services.recipes.collection.mock.calls.length,
    lastWritten: () => context.storage.writeRecipeTitles.mock.lastCall?.[1],
  }
}

describe('originOf', () => {
  it('names the recipes of the household and the saved ones, others stay unknown', async () => {
    const { recipes } = setup([lasagne, quiche])
    await recipes.sync()

    expect(recipes.originOf(LASAGNE)).toEqual({ recipeId: LASAGNE, title: 'Lasagne' })
    expect(recipes.originOf(QUICHE)?.title).toBe('Lauch-Quiche')
    expect(recipes.originOf('r-private')).toEqual({ recipeId: 'r-private', title: null })
  })

  describe('while a name may still come (pending)', () => {
    const PENDING = { recipeId: LASAGNE, title: null, pending: true }
    const UNKNOWN = { recipeId: LASAGNE, title: null }

    it('waits for the device, then knows at once what it had', async () => {
      const { recipes, storage } = setup()
      storage.readRecipeTitles.mockResolvedValue([title(quiche)])
      expect(recipes.originOf(LASAGNE)).toEqual(PENDING)

      await recipes.loadLocal()

      expect(recipes.originOf(QUICHE)).toEqual({ recipeId: QUICHE, title: 'Lauch-Quiche' })
      expect(recipes.originOf(LASAGNE)).toEqual(UNKNOWN)
    })

    it.each([
      ['never stored any', null],
      ['stored that there are none', []],
    ])('waits for the first answer if the device %s', async (_, stored) => {
      const { recipes, services, storage } = setup()
      storage.readRecipeTitles.mockResolvedValue(stored)
      const answer = deferred<RecipeSummary[]>()
      services.recipes.collection.mockReturnValueOnce(answer.promise)
      const syncing = recipes.sync()
      await flushPromises()
      expect(recipes.originOf(LASAGNE)).toEqual(PENDING)

      answer.resolve([quiche])
      await syncing

      expect(recipes.originOf(LASAGNE)).toEqual(UNKNOWN)
    })

    it('stops waiting when the first sync fails, also while the next one runs', async () => {
      const { recipes, services } = setup()
      services.recipes.collection.mockRejectedValueOnce(offline())
      await recipes.sync()
      expect(recipes.originOf(LASAGNE)).toEqual(UNKNOWN)

      services.recipes.collection.mockReturnValueOnce(deferred<RecipeSummary[]>().promise)
      void recipes.sync()
      await flushPromises()

      expect(recipes.originOf(LASAGNE)).toEqual(UNKNOWN)
    })

    it('does not wait for a server without a connection, but for the device', async () => {
      const { recipes, events } = setup()
      events.setStatus('offline')
      expect(recipes.originOf(LASAGNE)).toEqual(PENDING)

      await recipes.loadLocal()
      expect(recipes.originOf(LASAGNE)).toEqual(UNKNOWN)

      // Still unknown until the server says more, so nothing flickers.
      events.setStatus('connecting')
      expect(recipes.originOf(LASAGNE)).toEqual(UNKNOWN)
    })

    it('waits again for the next user, unless there is no connection', async () => {
      const userId = ref<string | null>(ME)
      const { recipes, events } = setup([], () => userId.value)
      await recipes.sync()
      userId.value = 'u2'
      await flushPromises()
      await recipes.loadLocal()
      expect(recipes.originOf(LASAGNE)).toEqual(PENDING)

      events.setStatus('offline')
      userId.value = 'u3'
      await flushPromises()
      expect(recipes.originOf(LASAGNE)).toEqual(PENDING)
      await recipes.loadLocal()
      expect(recipes.originOf(LASAGNE)).toEqual(UNKNOWN)
    })
  })

  it.each([undefined, null])('is null for an item without a recipe (%s)', (recipeId) => {
    expect(setup().recipes.originOf(recipeId)).toBeNull()
  })

  it('names an own recipe as it is stored here, not by an old summary', async () => {
    const { recipes, services } = setup([summary(OWN, 'Alter Name', ['mine'])])
    services.recipes.getMany.mockResolvedValue([own()])

    await recipes.sync()

    expect(recipes.originOf(OWN)?.title).toBe('Pfannkuchen')
  })

  it('is null for an own recipe deleted here', async () => {
    const { recipes, services } = setup()
    recipes.recipes[OWN] = own()
    services.recipes.remove.mockResolvedValue(undefined)

    await recipes.remove(OWN)

    expect(recipes.originOf(OWN)).toBeNull()
  })

  it('is null for an own recipe deleted elsewhere, also once its draft is a new one', async () => {
    const { recipes } = setup([])
    recipes.recipes[OWN] = own()
    await recipes.startEdit(OWN)
    recipes.updateDraft(OWN, { ...own(), title: 'Neu' })
    await recipes.sync()
    expect(recipes.originOf(OWN)).toBeNull()

    recipes.keepAsNew(OWN)

    expect(recipes.originOf(OWN)).toBeNull()
  })
})

describe('names on the device', () => {
  it('names a recipe of others after a start without a network', async () => {
    const { recipes, services, storage } = setup()
    storage.readRecipeTitles.mockResolvedValue([title(lasagne)])
    services.recipes.collection.mockRejectedValue(offline())

    await recipes.loadLocal()
    expect(recipes.originOf(LASAGNE)?.title).toBe('Lasagne')

    await recipes.sync()
    expect(recipes.originOf(LASAGNE)?.title).toBe('Lasagne')
  })

  it('stores ID and name of the recipes of others, nothing of the own ones', async () => {
    const { recipes, services, lastWritten } = setup([
      lasagne,
      quiche,
      summary(OWN, 'Pfannkuchen', ['mine', 'household']),
    ])
    services.recipes.getMany.mockResolvedValue([own()])

    await recipes.sync()
    await flushPromises()

    expect(lastWritten()).toEqual([title(lasagne), title(quiche)])
  })

  it('forgets a recipe that is private or deleted by now, here and on the device', async () => {
    const { recipes, storage, lastWritten } = setup([quiche])
    storage.readRecipeTitles.mockResolvedValue([title(lasagne), title(quiche)])

    await recipes.sync()
    await flushPromises()

    expect(recipes.originOf(LASAGNE)?.title).toBeNull()
    expect(lastWritten()).toEqual([title(quiche)])
  })

  it('keeps the names when a sync fails', async () => {
    const { recipes, services, storage } = setup([lasagne])
    await recipes.sync()
    await flushPromises()
    storage.writeRecipeTitles.mockClear()
    services.recipes.collection.mockRejectedValue(offline())

    await recipes.sync()
    await flushPromises()

    expect(recipes.originOf(LASAGNE)?.title).toBe('Lasagne')
    expect(storage.writeRecipeTitles).not.toHaveBeenCalled()
  })

  it('leaving a household takes the names off the device before the server answers', async () => {
    const { recipes, services, events, storage, lastWritten } = setup([lasagne, quiche])
    await recipes.sync()
    await flushPromises()
    const answer = deferred<RecipeSummary[]>()
    services.recipes.collection.mockReturnValueOnce(answer.promise)
    storage.writeRecipeTitles.mockClear()

    events.emit(groupRemoved)
    await flushPromises()
    expect(lastWritten()).toEqual([])

    answer.resolve([quiche])
    await flushPromises()
    expect(lastWritten()).toEqual([title(quiche)])
    expect(recipes.originOf(LASAGNE)?.title).toBeNull()
  })

  it('an answer from before leaving brings no name back to the device', async () => {
    const { recipes, services, events, lastWritten } = setup([quiche])
    const before = deferred<RecipeSummary[]>()
    services.recipes.collection.mockReturnValueOnce(before.promise)
    void recipes.sync()
    await flushPromises()
    services.recipes.collection.mockRejectedValueOnce(offline())

    events.emit(groupRemoved)
    before.resolve([lasagne, quiche])
    await flushPromises()
    expect(recipes.collectionStatus).toBe('error')
    expect(lastWritten()).toEqual([])

    // One asked for afterwards is right again.
    await recipes.sync()
    await flushPromises()
    expect(lastWritten()).toEqual([title(quiche)])
  })

  it('asks again when opening a recipe of someone else finds it gone', async () => {
    const { recipes, services } = setup([lasagne])
    await recipes.sync()
    services.recipes.collection.mockResolvedValue([])
    services.recipes.get.mockRejectedValue(gone())

    expect(await recipes.fetch(LASAGNE)).toBeNull()
    await flushPromises()

    expect(recipes.originOf(LASAGNE)?.title).toBeNull()
  })

  it('does not show or store them for the next user', async () => {
    const userId = ref<string | null>(ME)
    const { recipes, storage } = setup([lasagne], () => userId.value)
    await recipes.sync()
    await flushPromises()

    userId.value = 'u2'
    await flushPromises()

    expect(recipes.originOf(LASAGNE)?.title).toBeNull()
    expect(storage.writeRecipeTitles.mock.calls.map(([user]) => user)).not.toContain('u2')
  })

  it('does not show the names read from the device to the next user', async () => {
    const userId = ref<string | null>(ME)
    const { recipes, storage } = setup([], () => userId.value)
    storage.readRecipeTitles.mockResolvedValueOnce([title(lasagne)])
    await recipes.loadLocal()
    expect(recipes.originOf(LASAGNE)?.title).toBe('Lasagne')

    userId.value = 'u2'
    await flushPromises()

    expect(recipes.originOf(LASAGNE)?.title).toBeNull()
  })

  it('reads the names of the next user, also after an answer for the previous one', async () => {
    const userId = ref<string | null>(ME)
    const { recipes, events, storage } = setup([lasagne], () => userId.value)
    await recipes.sync()
    events.emit(groupRemoved)
    await flushPromises()

    userId.value = 'u2'
    await flushPromises()
    storage.readRecipeTitles.mockResolvedValue([title(quiche)])
    await recipes.loadLocal()

    expect(recipes.originOf(QUICHE)?.title).toBe('Lauch-Quiche')
  })

  it('a recipe the previous user deleted is one the next user cannot read', async () => {
    const userId = ref<string | null>(ME)
    const { recipes, services } = setup([], () => userId.value)
    recipes.recipes[OWN] = own()
    services.recipes.remove.mockResolvedValue(undefined)
    await recipes.remove(OWN)
    expect(recipes.originOf(OWN)).toBeNull()

    userId.value = 'u2'
    await flushPromises()

    expect(recipes.originOf(OWN)).toMatchObject({ recipeId: OWN, title: null })
  })

  describe('when the storage opens late (#489)', () => {
    it('reads them then', async () => {
      const { recipes, storage } = setup()
      await recipes.loadLocal()
      storage.readRecipeTitles.mockResolvedValue([title(lasagne)])

      for (const [listener] of storage.onOpenedLate.mock.calls) listener()
      await flushPromises()

      expect(recipes.originOf(LASAGNE)?.title).toBe('Lasagne')
    })

    it('stores those of the server instead if it has answered', async () => {
      const { recipes, storage, lastWritten } = setup([quiche])
      await recipes.sync()
      await flushPromises()
      storage.readRecipeTitles.mockResolvedValue([title(lasagne)])
      storage.writeRecipeTitles.mockClear()

      for (const [listener] of storage.onOpenedLate.mock.calls) listener()
      await flushPromises()

      expect(lastWritten()).toEqual([title(quiche)])
      expect(recipes.originOf(LASAGNE)?.title).toBeNull()
    })

    it.each([
      ['with names from before', [lasagne]],
      ['without any', null],
    ])('clears them if the user has left a household, %s', async (_, first) => {
      const { recipes, services, events, storage, lastWritten } = setup()
      if (first) services.recipes.collection.mockResolvedValueOnce(first)
      else services.recipes.collection.mockRejectedValueOnce(offline())
      await recipes.sync()
      services.recipes.collection.mockRejectedValue(offline())
      events.emit(groupRemoved)
      await flushPromises()
      storage.readRecipeTitles.mockResolvedValue([title(lasagne), title(quiche)])
      storage.writeRecipeTitles.mockClear()

      for (const [listener] of storage.onOpenedLate.mock.calls) listener()
      await flushPromises()

      expect(lastWritten()).toEqual([])
      expect(recipes.originOf(QUICHE)?.title).toBeNull()
    })
  })

  describe('in IndexedDB', () => {
    beforeEach(() => {
      globalThis.indexedDB = new IDBFactory()
    })

    it('replaces them as a whole, only for the owner, and signing out removes them', async () => {
      const data = createLocalData()
      await data.claim(makeUser({ id: ME }))
      expect(await data.readRecipeTitles(ME)).toBeNull()
      await data.writeRecipeTitles(ME, [title(lasagne), title(quiche)])
      await data.writeRecipeTitles(ME, [title(quiche)])
      await data.writeRecipeTitles('u2', [title(lasagne)])

      expect(await data.readRecipeTitles(ME)).toEqual([title(quiche)])
      expect(await data.readRecipeTitles('u2')).toBeNull()

      await data.clear(ME)
      await data.claim(makeUser({ id: ME }))
      expect(await data.readRecipeTitles(ME)).toBeNull()
    })

    it('another user who signs in removes them', async () => {
      const data = createLocalData()
      await data.claim(makeUser({ id: ME }))
      await data.writeRecipeTitles(ME, [title(lasagne)])

      await data.claim(makeUser({ id: 'u2' }))
      await data.claim(makeUser({ id: ME }))

      expect(await data.readRecipeTitles(ME)).toBeNull()
    })

    it('comes to a database of version 7 with its data kept', async () => {
      const old = createLocalData(undefined, 7)
      await old.claim(makeUser({ id: ME }))
      await old.writeRecipes(ME, [own()], [])

      const data = createLocalData()

      expect(await data.readRecipes(ME)).toEqual([own()])
      await data.writeRecipeTitles(ME, [title(lasagne)])
      expect(await data.readRecipeTitles(ME)).toEqual([title(lasagne)])
    })
  })
})

describe('findTitles', () => {
  const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
  // The recipes `ids`, each with an item added at `addedAt`.
  const wanted = (ids: string[], addedAt = minutesAgo(0)) => new Map(ids.map((id) => [id, addedAt]))
  const ids = Array.from({ length: 200 }, (_, i) => `r-${i}`)

  it('asks once for all unknown recipes together, and never again for the same', async () => {
    const { recipes, synced } = setup([])
    await recipes.sync()

    await recipes.findTitles(wanted(ids))
    await flushPromises()
    expect(synced()).toBe(2)

    await recipes.findTitles(wanted(ids))
    await recipes.findTitles(wanted(ids.slice(0, 3)))
    await flushPromises()
    expect(synced()).toBe(2)
  })

  it('learns the name of a recipe written after the last sync', async () => {
    const { recipes, services } = setup([])
    await recipes.sync()
    services.recipes.collection.mockResolvedValue([lasagne])

    await recipes.findTitles(wanted([LASAGNE]))
    await flushPromises()

    expect(recipes.originOf(LASAGNE)?.title).toBe('Lasagne')
  })

  it('asks for nothing it knows', async () => {
    const { recipes, synced } = setup([lasagne])
    await recipes.sync()

    await recipes.findTitles(wanted([LASAGNE]))
    await flushPromises()

    expect(synced()).toBe(1)
  })

  it('does not ask for one whose item was there before the last sync', async () => {
    const { recipes, synced } = setup([])
    await recipes.sync()

    await recipes.findTitles(wanted([LASAGNE], minutesAgo(6)))
    await flushPromises()
    expect(synced()).toBe(1)

    // Not sure for a newer one, as the clocks may differ a little.
    await recipes.findTitles(wanted([LASAGNE], minutesAgo(4)))
    await flushPromises()
    expect(synced()).toBe(2)
  })

  it('asks for it if that sync failed', async () => {
    const { recipes, services, synced } = setup([])
    services.recipes.collection.mockRejectedValueOnce(offline())
    await recipes.sync()

    await recipes.findTitles(wanted([LASAGNE], minutesAgo(60)))
    await flushPromises()

    expect(synced()).toBe(2)
  })

  it('asks for one that a running sync did not name', async () => {
    const { recipes, services, synced } = setup([])
    const answer = deferred<RecipeSummary[]>()
    services.recipes.collection.mockReturnValueOnce(answer.promise)
    void recipes.sync()
    void recipes.findTitles(wanted([QUICHE]))
    answer.resolve([])
    await flushPromises()
    expect(synced()).toBe(2)
  })

  it('asks for the next user again, also for older items until a sync has succeeded', async () => {
    const userId = ref<string | null>(ME)
    const { recipes, services, synced } = setup([], () => userId.value)
    await recipes.sync()
    await recipes.findTitles(wanted([LASAGNE]))
    await flushPromises()
    expect(synced()).toBe(2)

    userId.value = 'u2'
    await flushPromises()
    services.recipes.collection.mockRejectedValueOnce(offline())
    await recipes.sync()
    await recipes.findTitles(wanted([LASAGNE], minutesAgo(60)))
    await flushPromises()

    expect(synced()).toBe(4)
  })

  it('leaves it to the first sync, before and while it runs', async () => {
    const { recipes, services, synced } = setup([lasagne])
    await recipes.findTitles(wanted([LASAGNE]))
    expect(synced()).toBe(0)

    const answer = deferred<RecipeSummary[]>()
    services.recipes.collection.mockReturnValueOnce(answer.promise)
    void recipes.sync()
    void recipes.findTitles(wanted([LASAGNE]))
    answer.resolve([lasagne])
    await flushPromises()

    expect(synced()).toBe(1)
  })
})
