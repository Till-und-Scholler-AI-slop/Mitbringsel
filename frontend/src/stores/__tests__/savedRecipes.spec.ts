import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { ref } from 'vue'

import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import type { RecipesService } from '@/services/api/recipes'
import { asCopy } from '@/services/savedRecipes'
import { createLocalData, type LocalData } from '@/services/storage/localData'
import { createFakeServerEvents } from '@/services/sync/__tests__/fakeServerEvents'
import { defineRecipesStore } from '@/stores/recipes'
import { SAVED_RECIPES_PER_GET } from '@/stores/savedRecipes'
import { makeRecipe, makeRecipeImage, makeUser } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import type { Recipe, RecipeSummary } from '@/types/api'

// The saved recipes of others on this device (#652), through the recipes
// store, with IndexedDB and a small server that knows who may read what.

const ME = 'u1'
const BEN = { id: 'u2', displayName: 'Ben', avatarUrl: null }
const OWN = 'own'
const A = 'a'
const B = 'b'

const offline = () => new ApiError(ERROR_CODE_NETWORK)
const groupRemoved = {
  type: 'groupRemoved',
  payload: { groupId: 'g1', actorId: ME, reason: 'removed' },
} as const
const groupChanged = {
  type: 'groupChanged',
  payload: { groupId: 'g1', actorId: BEN.id },
} as const

interface Entry {
  recipe: Recipe
  savedAt: string | null
  readable: boolean
}

// Two of the seed, 25 more, and the one the server fails for.
const COUNT_WITH_BROKEN = SAVED_RECIPES_PER_GET + 8

type Request = 'collection' | 'getMany' | 'get' | 'save' | 'unsave'

function fakeServer() {
  const entries = new Map<string, Entry>()
  const log: string[] = []
  // The server fails whenever it is asked for one of these.
  const broken = new Set<string>()
  // What happens to the next request of a kind: it fails, or its answer, as
  // it is when asked, comes late.
  const plans: { request: Request; error?: unknown; gate?: Promise<void> }[] = []
  let seq = 100

  async function answer<T>(request: Request, detail: string, read: () => T): Promise<T> {
    log.push(detail ? `${request} ${detail}` : request)
    const planned = plans.findIndex((p) => p.request === request)
    const [plan] = planned < 0 ? [] : plans.splice(planned, 1)
    if (plan?.error) throw plan.error
    const value = structuredClone(read())
    await plan?.gate
    return value
  }

  const readable = (id: string) => {
    const entry = entries.get(id)
    return entry?.readable ? entry : undefined
  }
  const whole = ({ recipe, savedAt }: Entry): Recipe => ({ ...recipe, saved: savedAt !== null })
  const found = (id: string) => {
    const entry = readable(id)
    if (!entry) throw new ApiError('RECIPE_NOT_FOUND', 404)
    return entry
  }
  const summary = (entry: Entry): RecipeSummary => ({
    ...whole(entry),
    savedAt: entry.savedAt,
    ingredientNames: [],
    relations:
      entry.recipe.author.id === ME
        ? ['mine']
        : ['household', ...(entry.savedAt ? (['saved'] as const) : [])],
  })

  const service = {
    collection: () =>
      answer('collection', '', () => [...entries.values()].filter((e) => e.readable).map(summary)),
    getMany: async (ids: string[]) =>
      ids.length === 0
        ? []
        : answer('getMany', ids.join(), () => {
            if (ids.some((id) => broken.has(id))) throw new ApiError('INTERNAL', 500)
            return ids.flatMap((id) => readable(id) ?? []).map(whole)
          }),
    get: (id: string) => answer('get', id, () => whole(found(id))),
    save: (id: string) =>
      answer('save', id, () => void (found(id).savedAt = '2026-02-01T10:00:00Z')),
    unsave: (id: string) =>
      answer('unsave', id, () => {
        const entry = entries.get(id)
        if (entry) entry.savedAt = null
      }),
  } as unknown as RecipesService

  return {
    service,
    log,
    broken,
    entries,
    add(
      id: string,
      overrides: Partial<Recipe> = {},
      savedAt: string | null = '2026-01-05T10:00:00Z',
    ) {
      const recipe = makeRecipe({ id, title: id, author: BEN, serverSeq: ++seq, ...overrides })
      entries.set(id, { recipe, savedAt, readable: true })
    },
    change(id: string, overrides: Partial<Recipe>) {
      const entry = entries.get(id)!
      entry.recipe = { ...entry.recipe, ...overrides }
    },
    edit(id: string, title: string) {
      this.change(id, { title, serverSeq: ++seq })
    },
    copy: (id: string) => asCopy(entries.get(id)!.recipe),
    fail: (request: Request, error: unknown = offline()) => plans.push({ request, error }),
    hold(request: Request) {
      const gate = deferred<void>()
      plans.push({ request, gate: gate.promise })
      return gate
    },
    asked: (request: Request) => log.filter((line) => line.startsWith(request)),
  }
}

let server: ReturnType<typeof fakeServer>
let device: LocalData
const opened: { $dispose(): void }[] = []

// Several transactions, one after the other.
async function settle() {
  for (let i = 0; i < 40; i++) await flushPromises()
}

// A tab, or the app after a reload: a new store on the same IndexedDB.
function openTab({
  user = () => ME as string | null,
  storage = createLocalData() as LocalData,
} = {}) {
  const events = createFakeServerEvents()
  const store = defineRecipesStore(server.service, user, storage, events)(createPinia())
  opened.push(store)
  return {
    store,
    events,
    shown: () => store.savedOnDevice.map(({ id }) => id).sort(),
    async synced() {
      await store.sync()
      await settle()
    },
  }
}

type Tab = ReturnType<typeof openTab>

// What the device holds, places without a recipe left out.
async function onDevice(userId = ME): Promise<Recipe[]> {
  const places = (await device.readSavedRecipes(userId)) ?? []
  return places.flatMap(({ recipe }) => recipe ?? []).sort((a, b) => (a.id < b.id ? -1 : 1))
}
const idsOnDevice = async () => (await onDevice()).map(({ id }) => id)

// The copies here, on the device, and after a reload: all three have to agree.
async function savedIn(tab: Tab) {
  const here = tab.shown()
  const stored = await idsOnDevice()
  const { store, shown } = openTab()
  await store.loadLocal()
  return { here, stored, reloaded: shown() }
}
const everywhere = (...ids: string[]) => ({ here: ids, stored: ids, reloaded: ids })

beforeEach(async () => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  // Two moments are never the same one, so it is clear what came first.
  let now = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => ++now)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  server = fakeServer()
  server.add(OWN, { author: { ...BEN, id: ME } }, null)
  server.add(A)
  server.add(B)
  device = createLocalData()
  await device.claim(makeUser({ id: ME }))
})

afterEach(() => {
  for (const store of opened.splice(0)) store.$dispose()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// A device with both copies and the own recipe, as after an earlier visit.
async function syncedTab() {
  const tab = openTab()
  await tab.synced()
  server.log.length = 0
  return tab
}

describe('loading the saved recipes', () => {
  it('keeps them on the device, readable after a reload without a network', async () => {
    server.change(A, {
      copiedFrom: { recipeId: 'x', authorName: 'Carla' },
      image: makeRecipeImage(),
      imageSeq: 3,
    })
    server.add('c', {}, null)
    await openTab().synced()

    const { store, shown } = openTab()
    await store.loadLocal()

    expect(shown()).toEqual([A, B])
    expect(store.savedRecipe(A)).toEqual({ ...server.copy(A), copiedFrom: null })
    expect(store.savedRecipe(A)?.image).not.toBeNull()
    expect(store.savedRecipe('c')).toBeNull()
  })

  it("never counts them as the user's own, nor the other way round", async () => {
    server.entries.get(OWN)!.savedAt = '2026-01-05T10:00:00Z'
    const { store } = await syncedTab()

    expect(store.mine.map(({ id }) => id)).toEqual([OWN])
    expect(store.get(A)).toBeNull()
    expect(store.savedRecipe(OWN)).toBeNull()
    expect((await device.readRecipes(ME))?.map(({ id }) => id)).toEqual([OWN])
  })

  describe('in batches', () => {
    const COUNT = 2 * SAVED_RECIPES_PER_GET + 5
    const id = (i: number) => `r${String(i).padStart(2, '0')}`

    beforeEach(() => {
      server.entries.clear()
      server.add(OWN, { author: { ...BEN, id: ME } }, null)
      // The higher the number, the later saved.
      for (let i = 0; i < COUNT; i++) {
        server.add(id(i), {}, new Date(Date.UTC(2026, 0, 1, i)).toISOString())
      }
    })

    it('loads one after the other, last saved first, each stored at once; sync does not wait', async () => {
      const { store, shown } = openTab()
      server.hold('getMany').resolve() // the own recipe
      const second = server.hold('getMany')
      await store.sync()
      expect(store.status).toBe('ready')
      await vi.waitFor(() => expect(server.asked('getMany')).toHaveLength(2))
      await settle()

      expect(server.asked('getMany')).toHaveLength(2)
      expect(
        server.asked('getMany')[1]?.startsWith(`getMany ${id(COUNT - 1)},${id(COUNT - 2)}`),
      ).toBe(true)
      second.resolve()
      await vi.waitFor(() => expect(shown()).toHaveLength(COUNT))
      expect(server.asked('getMany')).toHaveLength(4)
      expect(await idsOnDevice()).toHaveLength(COUNT)
    })

    it('keeps what came when a batch fails; the next sync loads only the rest', async () => {
      const { store, shown, synced } = openTab()
      server.hold('getMany').resolve()
      server.hold('getMany').resolve()
      server.fail('getMany')
      await synced()
      await vi.waitFor(() => expect(server.asked('getMany')).toHaveLength(3))
      await settle()

      expect(store.status).toBe('ready')
      expect(store.errorCode).toBeNull()
      expect(shown()).toHaveLength(SAVED_RECIPES_PER_GET)
      expect(await idsOnDevice()).toHaveLength(SAVED_RECIPES_PER_GET)

      server.log.length = 0
      await synced()
      await vi.waitFor(() => expect(shown()).toHaveLength(COUNT))
      const loaded = server.asked('getMany').flatMap((line) => line.split(' ')[1]!.split(','))
      expect(loaded).toHaveLength(COUNT - SAVED_RECIPES_PER_GET)
    })
  })

  describe('when the server fails for one recipe, every time', () => {
    const others = Array.from({ length: SAVED_RECIPES_PER_GET + 5 }, (_, i) => `r${i}`)

    beforeEach(() => {
      for (const id of others) server.add(id, {}, '2026-01-04T10:00:00Z')
      server.add('broken', {}, '2026-01-06T10:00:00Z')
      server.broken.add('broken')
    })

    it('the others come all the same, and no sync asks more often than before', async () => {
      const tab = openTab()
      await tab.store.sync()
      await vi.waitFor(() => expect(server.asked('getMany')).toHaveLength(2))
      await settle()
      expect(tab.shown()).toEqual([])

      await tab.synced()
      // All but those asked for together with the broken one.
      const missing = COUNT_WITH_BROKEN - SAVED_RECIPES_PER_GET
      await vi.waitFor(() => expect(tab.shown()).toHaveLength(missing))
      await settle()
      expect(await idsOnDevice()).toHaveLength(missing)

      server.log.length = 0
      await tab.synced()
      expect(server.asked('getMany')).toHaveLength(1)
    })

    it('one that failed only once does not wait behind it for ever', async () => {
      const tab = openTab()
      await tab.synced()
      // The first of the others fails now, so both have failed before.
      server.fail('getMany', new ApiError('INTERNAL', 500))
      await tab.synced()
      // The broken one is first again, then the others.
      await tab.synced()
      await tab.synced()
      await settle()
      expect(tab.shown()).toHaveLength(COUNT_WITH_BROKEN - SAVED_RECIPES_PER_GET)
    })
  })

  it('ends when a newer sync begins its own', async () => {
    for (let i = 0; i < SAVED_RECIPES_PER_GET; i++) server.add(`r${i}`)
    const tab = openTab()
    server.hold('getMany').resolve()
    const loading = server.hold('getMany')
    await tab.store.sync()
    await vi.waitFor(() => expect(server.asked('getMany')).toHaveLength(2))
    await tab.store.sync()
    loading.resolve()
    await vi.waitFor(() => expect(tab.shown()).toHaveLength(SAVED_RECIPES_PER_GET + 2))
    await settle()

    // The own recipe, the batch that was held, and the two of the newer sync.
    expect(server.asked('getMany')).toHaveLength(4)
  })

  it('does not lose a copy to an answer of the loading before', async () => {
    const tab = await syncedTab()
    server.edit(A, 'New')
    const collection = server.hold('collection')
    const syncing = tab.store.sync()
    server.entries.get(A)!.readable = false
    const loading = server.hold('getMany')
    collection.resolve()
    await syncing
    await settle()

    server.entries.get(A)!.readable = true
    await tab.synced()
    loading.resolve()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(A, B))
  })

  it('uses a batch that a newer sync has overtaken', async () => {
    const tab = await syncedTab()
    server.edit(A, 'New')
    const loading = server.hold('getMany')
    await tab.synced()
    const next = server.hold('getMany')
    await tab.synced()
    expect(tab.store.savedRecipe(A)?.title).toBe(A)

    loading.resolve()
    await settle()
    expect(tab.store.savedRecipe(A)?.title).toBe('New')
    expect((await onDevice())[0]?.title).toBe('New')
    next.resolve()
  })

  it('does not lose with such a batch what the newer sync named', async () => {
    const tab = await syncedTab()
    server.edit(A, 'New')
    const collection = server.hold('collection')
    const syncing = tab.store.sync()
    server.entries.get(A)!.readable = false
    const loading = server.hold('getMany')
    collection.resolve()
    await syncing
    await settle()
    server.entries.get(A)!.readable = true
    const next = server.hold('getMany')
    await tab.synced()

    loading.resolve()
    await settle()
    next.resolve()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(A, B))
  })

  it('does not bring back with such a batch what the newer sync removed', async () => {
    const tab = await syncedTab()
    server.edit(A, 'New')
    const loading = server.hold('getMany')
    await tab.synced()
    server.entries.get(A)!.readable = false
    await tab.synced()

    loading.resolve()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(B))
  })

  it.each([
    ['on the device', true],
    ['without IndexedDB', false],
  ])('does not put an older text over one opened meanwhile, %s', async (_, hasDatabase) => {
    if (!hasDatabase) vi.stubGlobal('indexedDB', undefined)
    const tab = await syncedTab()
    server.edit(A, 'New')
    const loading = server.hold('getMany')
    await tab.synced()
    server.edit(A, 'Newer')
    await tab.store.fetch(A)
    await settle()

    loading.resolve()
    await settle()
    expect(tab.store.savedRecipe(A)?.title).toBe('Newer')
    expect((await onDevice()).map(({ title }) => title)).toEqual(hasDatabase ? ['Newer', B] : [])
  })

  it('does not lose a copy opened meanwhile to a batch without it', async () => {
    const tab = await syncedTab()
    server.edit(A, 'New')
    const collection = server.hold('collection')
    const syncing = tab.store.sync()
    server.entries.get(A)!.readable = false
    const loading = server.hold('getMany')
    collection.resolve()
    await syncing
    await settle()
    server.entries.get(A)!.readable = true
    await tab.store.fetch(A)
    await settle()

    loading.resolve()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(A, B))
  })

  it('loads nothing again that did not change', async () => {
    const tab = await syncedTab()
    await tab.synced()
    expect(server.log).toEqual(['collection'])
  })

  it('takes over a new name and image without loading', async () => {
    const tab = await syncedTab()
    const image = makeRecipeImage()
    server.change(A, { author: { ...BEN, displayName: 'Benno' }, image, imageSeq: 9 })
    await tab.synced()

    expect(server.log).toEqual(['collection'])
    expect((await onDevice())[0]).toEqual(server.copy(A))
    expect(tab.store.savedRecipe(A)).toMatchObject({ author: { displayName: 'Benno' }, image })
  })

  it('shows the old text until the new one is there', async () => {
    const tab = await syncedTab()
    server.edit(A, 'New')
    const loading = server.hold('getMany')
    await tab.synced()
    expect(tab.store.savedRecipe(A)?.title).toBe(A)

    loading.resolve()
    await settle()
    expect(tab.store.savedRecipe(A)?.title).toBe('New')
    expect((await onDevice())[0]?.title).toBe('New')
  })

  it('loads again when the server names a smaller serverSeq (restored database)', async () => {
    const tab = await syncedTab()
    server.change(A, { title: 'Before', serverSeq: 1 })
    await tab.synced()
    expect((await onDevice())[0]).toMatchObject({ title: 'Before', serverSeq: 1 })
  })
})

describe('a copy the user may no longer have', () => {
  const lost: [string, () => void][] = [
    ['the author deleted the recipe or the account', () => server.entries.delete(A)],
    [
      'it is private, or no household is shared any more',
      () => (server.entries.get(A)!.readable = false),
    ],
    [
      'the bookmark was taken away on another device',
      () => (server.entries.get(A)!.savedAt = null),
    ],
  ]

  it.each(lost)('goes with the next sync: %s', async (_, happens) => {
    const tab = await syncedTab()
    happens()
    await tab.synced()
    expect(await savedIn(tab)).toEqual(everywhere(B))
    expect(tab.store.get(OWN)).not.toBeNull()
  })

  it.each(lost)('is not stored if that happens while it loads: %s', async (_, happens) => {
    const tab = openTab()
    server.hold('getMany').resolve()
    const collection = server.hold('collection')
    const syncing = tab.store.sync()
    happens()
    collection.resolve()
    await syncing
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(B))
  })

  it.each(lost)('goes if that happens while its new text loads: %s', async (_, happens) => {
    const tab = await syncedTab()
    server.edit(A, 'New')
    const collection = server.hold('collection')
    const syncing = tab.store.sync()
    happens()
    collection.resolve()
    await syncing
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(B))
  })

  it('goes after groupChanged, and comes back once it is readable again', async () => {
    const tab = await syncedTab()
    server.entries.get(A)!.readable = false
    tab.events.emit(groupChanged)
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(B))

    server.entries.get(A)!.readable = true
    await tab.synced()
    expect(await savedIn(tab)).toEqual(everywhere(A, B))
  })

  it('all go when the server says that nothing is saved', async () => {
    const tab = await syncedTab()
    for (const entry of server.entries.values()) entry.savedAt = null
    await tab.synced()
    expect(await savedIn(tab)).toEqual(everywhere())
    expect((await device.readRecipes(ME))?.map(({ id }) => id)).toEqual([OWN])
  })

  it.each([
    ['no network', offline()],
    ['a server error', new ApiError('INTERNAL', 500)],
    ['an expired session', new ApiError('UNAUTHORIZED', 401)],
    [
      'an answer that is none',
      new TypeError("Cannot read properties of undefined (reading 'map')"),
    ],
  ])('stays when the sync fails: %s', async (_, error) => {
    const tab = await syncedTab()
    server.fail('collection', error)
    await tab.synced()
    expect(tab.store.status).toBe('error')
    expect(await savedIn(tab)).toEqual(everywhere(A, B))
  })

  it('goes even if the own recipes do not load', async () => {
    const tab = await syncedTab()
    server.entries.get(A)!.readable = false
    server.entries.get(B)!.savedAt = null
    server.edit(OWN, 'New')
    server.fail('getMany')
    await tab.synced()
    expect(tab.store.status).toBe('error')
    expect(await savedIn(tab)).toEqual(everywhere())
    expect((await device.readRecipes(ME))?.map(({ id }) => id)).toEqual([OWN])
  })

  it('stays when loading a new text fails', async () => {
    const tab = await syncedTab()
    server.edit(A, 'New')
    server.fail('getMany')
    await tab.synced()
    expect(tab.store.status).toBe('ready')
    expect(await savedIn(tab)).toEqual(everywhere(A, B))
  })
})

describe('leaving a household (groupRemoved)', () => {
  it('removes all copies at once, before any answer; the readable ones come back', async () => {
    const tab = await syncedTab()
    server.entries.get(A)!.readable = false
    const collection = server.hold('collection')

    tab.events.emit(groupRemoved)
    expect(tab.shown()).toEqual([])
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere())
    expect((await device.readRecipes(ME))?.map(({ id }) => id)).toEqual([OWN])

    collection.resolve()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(B))
  })

  it('leaves none if the sync after it fails', async () => {
    const tab = await syncedTab()
    server.fail('collection')
    tab.events.emit(groupRemoved)
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere())
  })

  it('does not store a batch that was asked for before', async () => {
    const tab = openTab()
    server.hold('getMany').resolve()
    const loading = server.hold('getMany')
    await tab.synced()

    server.fail('collection')
    tab.events.emit(groupRemoved)
    await settle()
    loading.resolve()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere())
  })

  it('does not take over a collection that was asked for before', async () => {
    const tab = await syncedTab()
    const collection = server.hold('collection')
    const syncing = tab.store.sync()
    await settle()
    tab.events.emit(groupRemoved)
    server.fail('collection')
    collection.resolve()
    await syncing
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere())
  })

  it('does not store a recipe opened or saved before', async () => {
    const tab = await syncedTab()
    server.add('c', {}, null)
    const answers = [server.hold('get'), server.hold('save')]
    const fetching = tab.store.fetch(A)
    const saving = tab.store.setSaved(server.copy('c'), true)
    await settle()
    server.fail('collection')
    server.fail('collection')
    tab.events.emit(groupRemoved)
    await settle()
    for (const answer of answers) answer.resolve()
    await Promise.all([fetching, saving])
    await settle()
    expect(tab.shown()).not.toContain('c')

    // Each asked again since, and only that brought back anything.
    server.log.length = 0
    server.entries.get(A)!.readable = false
    await tab.synced()
    expect(await savedIn(tab)).toEqual(everywhere(B, 'c'))
  })
})

describe('saving and taking the bookmark away', () => {
  it('has the version the user saw at once, also if nothing else answers', async () => {
    server.add('c', { copiedFrom: { recipeId: 'x', authorName: 'Carla' } }, null)
    const tab = await syncedTab()
    server.fail('collection')

    await tab.store.setSaved(server.entries.get('c')!.recipe, true)
    expect(tab.store.savedRecipe('c')).toEqual({ ...server.copy('c'), saved: true })
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(A, B, 'c'))
  })

  it('removes the copy at once', async () => {
    const tab = await syncedTab()
    server.fail('collection')

    await tab.store.setSaved(server.copy(A), false)
    expect(tab.store.savedRecipe(A)).toBeNull()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(B))
  })

  it('changes nothing when it fails, unless the recipe is gone', async () => {
    const tab = await syncedTab()
    server.fail('unsave')
    await expect(tab.store.setSaved(server.copy(A), false)).rejects.toThrow()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(A, B))

    server.entries.get(A)!.readable = false
    server.fail('collection')
    await expect(tab.store.setSaved(server.copy(A), true)).rejects.toThrow()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(B))
  })

  it('wins over a collection that was asked for before', async () => {
    server.add('c', {}, null)
    const tab = await syncedTab()
    const collection = server.hold('collection')
    const syncing = tab.store.sync()
    await settle()
    await tab.store.setSaved(server.copy(A), false)
    await tab.store.setSaved(server.copy('c'), true)
    // The one after it does not help.
    server.fail('collection')
    collection.resolve()
    await syncing
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(B, 'c'))
  })

  it('keeps one the older collection could not know', async () => {
    const tab = await syncedTab()
    const collection = server.hold('collection')
    const syncing = tab.store.sync()
    await settle()
    server.add('c', {}, null)
    await tab.store.setSaved(server.copy('c'), true)
    server.fail('collection')
    collection.resolve()
    await syncing
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(A, B, 'c'))
  })

  it('does not lose it, or the version seen, to a text that was on the way', async () => {
    const tab = await syncedTab()
    // Changed, and not saved any more when the text is asked for.
    server.edit(A, 'New')
    server.edit(B, 'New')
    const collection = server.hold('collection')
    const syncing = tab.store.sync()
    server.entries.get(A)!.savedAt = null
    const loading = server.hold('getMany')
    collection.resolve()
    await syncing
    await settle()

    server.edit(B, 'Newer')
    for (const id of [A, B]) {
      server.fail('collection')
      await tab.store.setSaved(server.copy(id), true)
    }
    loading.resolve()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(A, B))
    expect((await onDevice()).map(({ title }) => title)).toEqual(['New', 'Newer'])
    expect(tab.store.savedRecipe(B)?.title).toBe('Newer')
  })

  it('does not bring back a copy whose text was on the way', async () => {
    const tab = await syncedTab()
    server.edit(A, 'New')
    const loading = server.hold('getMany')
    await tab.synced()
    server.fail('collection')
    await tab.store.setSaved(server.copy(A), false)
    loading.resolve()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(B))
  })
})

describe('opening a recipe', () => {
  it('renews its copy', async () => {
    const tab = await syncedTab()
    server.edit(A, 'New')
    await tab.store.fetch(A)
    await settle()
    expect(tab.store.savedRecipe(A)?.title).toBe('New')
    expect((await onDevice())[0]?.title).toBe('New')
    expect(server.log).toEqual([`get ${A}`])
  })

  it.each(['gone', 'no longer saved'])('removes the copy of one that is %s', async (how) => {
    const tab = await syncedTab()
    if (how === 'gone') server.entries.get(A)!.readable = false
    else server.entries.get(A)!.savedAt = null
    server.fail('collection')
    await tab.store.fetch(A)
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(B))
  })

  it('keeps the copy when it fails', async () => {
    const tab = await syncedTab()
    server.fail('get')
    await expect(tab.store.fetch(A)).rejects.toThrow()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(A, B))
  })

  it('finds one that was saved on another device', async () => {
    server.add('c', {}, null)
    const tab = await syncedTab()
    server.entries.get('c')!.savedAt = '2026-02-01T10:00:00Z'
    await tab.store.fetch('c')
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(A, B, 'c'))
  })

  it('does not undo a bookmark changed since it was asked for', async () => {
    const tab = await syncedTab()
    const answer = server.hold('get')
    const fetching = tab.store.fetch(A)
    await settle()
    server.fail('collection')
    await tab.store.setSaved(server.copy(A), false)
    answer.resolve()
    await fetching
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(B))
  })
})

describe('two tabs', () => {
  it('one does not bring back what the other removed while a text was on the way', async () => {
    const tab = await syncedTab()
    const other = openTab()
    await other.synced()
    server.edit(A, 'New')
    const loading = server.hold('getMany')
    await tab.synced()

    server.fail('collection')
    await other.store.setSaved(server.copy(A), false)
    await settle()
    loading.resolve()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(B))
  })

  it('one that left with the other does not store its late batch', async () => {
    const tab = openTab()
    server.hold('getMany').resolve()
    const loading = server.hold('getMany')
    await tab.synced()
    // Only the other tab gets the event: this one has lost its connection.
    const other = openTab()
    await other.store.loadLocal()
    other.events.emit(groupRemoved)
    await settle()
    loading.resolve()
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere())
  })

  it('an older collection of one does not remove what the user saved in the other', async () => {
    server.add('c', {}, null)
    const tab = await syncedTab()
    const other = await syncedTab()
    const collection = server.hold('collection')
    const syncing = tab.store.sync()
    await settle()
    server.fail('collection')
    await other.store.setSaved(server.copy('c'), true)
    await settle()

    collection.resolve()
    await syncing
    await settle()
    expect(await savedIn(tab)).toEqual(everywhere(A, B, 'c'))
    // It is not kept for ever: the next collection knows it.
    server.entries.get('c')!.savedAt = null
    await tab.synced()
    expect(await savedIn(tab)).toEqual(everywhere(A, B))
  })

  it('an older batch of one does not replace what the other opened', async () => {
    const tab = await syncedTab()
    const other = await syncedTab()
    server.edit(A, 'New')
    const loading = server.hold('getMany')
    await tab.synced()
    server.edit(A, 'Newer')
    await other.store.fetch(A)
    await settle()

    loading.resolve()
    await settle()
    expect((await onDevice())[0]?.title).toBe('Newer')
    expect(tab.store.savedRecipe(A)?.title).toBe('Newer')
  })

  it('an older collection of one does not hide the text the other opened', async () => {
    const tab = await syncedTab()
    const other = await syncedTab()
    const collection = server.hold('collection')
    const syncing = tab.store.sync()
    await settle()
    server.edit(A, 'New')
    await other.store.fetch(A)
    await settle()

    server.fail('getMany')
    collection.resolve()
    await syncing
    await settle()
    expect(tab.store.savedRecipe(A)?.title).toBe('New')
  })

  it('a batch of one does not remove what the other opened since', async () => {
    const tab = await syncedTab()
    const other = await syncedTab()
    server.edit(A, 'New')
    const collection = server.hold('collection')
    const syncing = tab.store.sync()
    server.entries.get(A)!.readable = false
    const loading = server.hold('getMany')
    collection.resolve()
    await syncing
    await settle()
    server.entries.get(A)!.readable = true
    await other.store.fetch(A)
    await settle()

    loading.resolve()
    await settle()
    expect(await idsOnDevice()).toEqual([A, B])
  })

  it('one takes over what the other stored, without loading it', async () => {
    const tab = await syncedTab()
    const other = await syncedTab()
    server.add('c')
    await other.synced()
    server.log.length = 0
    await tab.synced()
    expect(server.log).toEqual(['collection'])
    expect(await savedIn(tab)).toEqual(everywhere(A, B, 'c'))
  })
})

describe('another user', () => {
  it('gets nothing of a loading that was running', async () => {
    const user = ref<string | null>(ME)
    const tab = openTab({ user: () => user.value })
    server.hold('getMany').resolve()
    const loading = server.hold('getMany')
    await tab.synced()

    await device.claim(makeUser({ id: 'u3' }))
    user.value = 'u3'
    await settle()
    loading.resolve()
    await settle()
    expect(tab.shown()).toEqual([])
    expect(await device.readSavedRecipes('u3')).toEqual([])
  })
})

it('the same user gets nothing asked for before they signed out', async () => {
  const user = ref<string | null>(ME)
  const tab = openTab({ user: () => user.value })
  await tab.synced()
  server.add('c', {}, null)
  server.edit(A, 'New')
  const answers = [server.hold('getMany'), server.hold('get'), server.hold('save')]
  await tab.synced()
  const fetching = tab.store.fetch(B)
  const saving = tab.store.setSaved(server.copy('c'), true)
  await settle()
  answers.push(server.hold('collection'))
  void tab.store.sync()
  await settle()

  user.value = null
  await device.clear()
  await settle()
  user.value = ME
  await device.claim(makeUser({ id: ME }))
  for (const answer of answers) answer.resolve()
  await Promise.all([fetching, saving])
  await settle()
  expect(await savedIn(tab)).toEqual(everywhere())
})

it('a text from before signing out does not fill the place it has afterwards', async () => {
  const user = ref<string | null>(ME)
  const gate = deferred<void>()
  const storage = createLocalData()
  let slow = true
  const tab = openTab({
    user: () => user.value,
    storage: {
      ...storage,
      async renewSavedRecipes(...args) {
        const wait = slow
        slow = false
        const places = await storage.renewSavedRecipes(...args)
        if (wait) await gate.promise
        return places
      },
    },
  })
  // One text has arrived and is being stored, the other is on its way.
  server.entries.get(B)!.savedAt = null
  await tab.synced()
  server.add('c')
  const loading = server.hold('getMany')
  await tab.synced()

  user.value = null
  await device.clear()
  await settle()
  user.value = ME
  await device.claim(makeUser({ id: ME }))
  server.hold('getMany').resolve() // the own recipe
  const next = server.hold('getMany')
  await tab.synced()
  loading.resolve()
  gate.resolve()
  await settle()
  expect(tab.shown()).toEqual([])

  next.resolve()
  await settle()
  expect(await savedIn(tab)).toEqual(everywhere(A, 'c'))
})

describe('on a full device', () => {
  // Nothing fits any more: the browser undoes the whole transaction.
  function fill() {
    const put = IDBObjectStore.prototype.put
    vi.spyOn(IDBObjectStore.prototype, 'put').mockImplementation(function (
      this: IDBObjectStore,
      ...args: Parameters<typeof put>
    ) {
      const request = put.apply(this, args)
      if (this.name === 'savedRecipes') {
        request.addEventListener('success', () => this.transaction.abort())
      }
      return request
    })
  }

  it.each([
    ['another one is new', () => server.add('c')],
    [
      'another one has a new name',
      () => server.change(B, { author: { ...BEN, displayName: 'X' } }),
    ],
  ])('a copy the user may no longer have goes: %s', async (_, happens) => {
    const tab = await syncedTab()
    fill()
    server.entries.get(A)!.readable = false
    happens()
    await tab.synced()
    expect(tab.shown()).not.toContain(A)
    expect(await idsOnDevice()).toEqual([B])
  })

  it('a text being stored does not bring back one that went meanwhile', async () => {
    await syncedTab()
    const gate = deferred<void>()
    const storage = createLocalData()
    const tab = openTab({
      storage: {
        ...storage,
        async renewSavedRecipes(...args) {
          const places = await storage.renewSavedRecipes(...args)
          await gate.promise
          return places
        },
      },
    })
    server.edit(A, 'New')
    await tab.synced()

    fill()
    server.entries.get(A)!.readable = false
    server.add('c')
    server.fail('getMany')
    await tab.synced()
    gate.resolve()
    await settle()
    expect(tab.shown()).toEqual([B])
    expect(await idsOnDevice()).toEqual([B])
  })

  it('has them in memory, and opening one asks for nothing else', async () => {
    fill()
    const tab = openTab()
    await tab.synced()
    expect(tab.shown()).toEqual([A, B])
    expect(await idsOnDevice()).toEqual([])

    server.log.length = 0
    server.edit(A, 'New')
    await tab.store.fetch(A)
    await settle()
    expect(server.log).toEqual([`get ${A}`])
    expect(tab.store.savedRecipe(A)?.title).toBe('New')
    expect(tab.shown()).toEqual([A, B])
  })
})

// The device answers with what it held before the change.
describe('a change while the device is slow', () => {
  type Slow = 'readSavedRecipes' | 'syncSavedRecipes' | 'renewSavedRecipes'

  function slowTab(method: Slow) {
    const gate = deferred<void>()
    const storage = createLocalData()
    const real = storage[method] as (...args: unknown[]) => Promise<unknown>
    const slow = async (...args: unknown[]) => {
      const answer = await real(...args)
      await gate.promise
      return answer
    }
    return { ...openTab({ storage: { ...storage, [method]: slow } }), gate }
  }

  it.each<Slow>(['readSavedRecipes', 'syncSavedRecipes', 'renewSavedRecipes'])(
    'leaving a household during %s brings nothing back',
    async (method) => {
      await syncedTab()
      server.edit(A, 'New')
      const tab = slowTab(method)
      if (method === 'readSavedRecipes') void tab.store.loadLocal()
      else await tab.store.sync()
      await settle()

      server.fail('collection')
      tab.events.emit(groupRemoved)
      tab.gate.resolve()
      await settle()
      expect(await savedIn(tab)).toEqual(everywhere())
    },
  )

  it.each<Slow>(['syncSavedRecipes', 'renewSavedRecipes'])(
    'a bookmark changed during %s counts',
    async (method) => {
      server.add('c', {}, null)
      await syncedTab()
      server.edit(A, 'New')
      const tab = slowTab(method)
      await tab.store.sync()
      await settle()

      for (const [id, saved] of [
        [A, false],
        ['c', true],
      ] as const) {
        server.fail('collection')
        await tab.store.setSaved(server.copy(id), saved)
      }
      tab.gate.resolve()
      await settle()
      expect(await savedIn(tab)).toEqual(everywhere(B, 'c'))
    },
  )
})

// #489: the database does not open at first, and later it does.
describe('when the storage opens late', () => {
  function lateDevice() {
    const listeners = new Set<() => void>()
    const state = { blocked: true }
    const answers = new Set(['readMe', 'claim', 'clear', 'onOpenedLate'])
    const storage = new Proxy(device, {
      get(target, key: keyof LocalData) {
        if (key === 'onOpenedLate') {
          return (listener: () => void) => {
            listeners.add(listener)
            return () => listeners.delete(listener)
          }
        }
        if (answers.has(key)) return target[key]
        return async (...args: unknown[]) =>
          state.blocked ? null : (target[key] as (...a: unknown[]) => unknown)(...args)
      },
    })
    async function tell() {
      for (const listener of listeners) listener()
      await settle()
    }
    return { storage, tell, open: () => ((state.blocked = false), tell()) }
  }

  // The device has both copies from an earlier visit.
  async function blindTab() {
    await syncedTab()
    const late = lateDevice()
    return { ...openTab({ storage: late.storage }), ...late }
  }

  it('shows the copies of the device', async () => {
    const tab = await blindTab()
    await tab.store.loadLocal()
    expect(tab.shown()).toEqual([])
    await tab.open()
    expect(await savedIn(tab)).toEqual(everywhere(A, B))
  })

  it('removes what the server no longer named meanwhile, and loads what it named', async () => {
    const tab = await blindTab()
    server.entries.get(A)!.readable = false
    server.add('c')
    await tab.synced()
    // In memory it works all the same.
    expect(tab.shown()).toEqual([B, 'c'])
    expect(await idsOnDevice()).toEqual([A, B])

    // The first time nothing can be stored yet.
    await tab.tell()
    await tab.open()
    expect(await savedIn(tab)).toEqual(everywhere(B, 'c'))
  })

  it('loads each only once if that happens while the own recipes load', async () => {
    const late = lateDevice()
    const tab = openTab({ storage: late.storage })
    const own = server.hold('getMany')
    const syncing = tab.store.sync()
    await settle()
    await late.open()
    own.resolve()
    await syncing
    await settle()
    expect(server.asked('getMany')).toHaveLength(2)
    expect(await savedIn(tab)).toEqual(everywhere(A, B))
  })

  it('removes all if the user left a household meanwhile, also without an answer', async () => {
    const tab = await blindTab()
    await tab.store.loadLocal()
    tab.events.emit(groupRemoved)
    await tab.open()
    expect(await savedIn(tab)).toEqual(everywhere())
  })

  it('removes what was opened and found gone, or is no longer saved', async () => {
    const tab = await blindTab()
    await tab.store.loadLocal()
    await tab.store.setSaved(server.copy(B), false)
    server.entries.get(A)!.readable = false
    await tab.store.fetch(A)
    await tab.open()
    expect(await savedIn(tab)).toEqual(everywhere())
  })
})

it('works the same in memory without IndexedDB', async () => {
  vi.stubGlobal('indexedDB', undefined)
  const tab = openTab()
  await tab.synced()
  expect(tab.shown()).toEqual([A, B])

  server.log.length = 0
  server.entries.get(A)!.readable = false
  server.edit(B, 'New')
  await tab.synced()
  expect(tab.store.savedOnDevice.map(({ recipe }) => recipe.title)).toEqual(['New'])

  tab.events.emit(groupRemoved)
  expect(tab.shown()).toEqual([])
})
