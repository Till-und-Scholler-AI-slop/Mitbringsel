import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { ref } from 'vue'

import { ApiError, ERROR_CODE_NETWORK, ERROR_CODE_UNKNOWN } from '@/services/api/client'
import type { ImageUpload, RecipesService } from '@/services/api/recipes'
import { contentOf } from '@/services/recipeContent'
import type { ShrunkPhoto } from '@/services/shrinkPhoto'
import { createLocalData, type LocalData } from '@/services/storage/localData'
import { uuidv7 } from '@/services/sync/uuidv7'
import { defineRecipesStore } from '@/stores/recipes'
import { makeRecipe, makeRecipeImage, makeUser } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import type { Recipe, RecipeImage, RecipeImageState, RecipeSummary } from '@/types/api'

// The changes of recipe images in the recipes store, on the real localData
// (fake-indexeddb) and against a small server with the rules of the backend.

const ME = 'u1'
const R1 = '0190a8c4-0000-7000-8000-0000000000e1'
const CROP = { focusX: 0.25, focusY: 0.75, zoom: 2 }
const OTHER_CROP = { focusX: 1, focusY: 0, zoom: 4 }
const OLD: RecipeImage = makeRecipeImage({ id: 'old' })

const photo = (byte = 1): ShrunkPhoto => ({
  width: 1600,
  height: 1200,
  large: new Uint8Array([byte, 1]).buffer,
  preview: new Uint8Array([byte, 2]).buffer,
})

const offline = () => new ApiError(ERROR_CODE_NETWORK)
const apiError = (code: string, status: number) => new ApiError(code, status)

type Request = 'putImage' | 'setImageCrop' | 'removeImage' | 'get'

// One device's connection to the server: `lose` applies the next request
// but loses its answer, `fail` does not even let it arrive.
function fakeServer() {
  const recipes = new Map<string, Recipe>()
  let seq = 100
  const log: string[] = []
  const trouble: { kind: 'lose' | 'fail'; request: Request; error: ApiError }[] = []
  let gate: Promise<unknown> | null = null

  async function serve<T>(request: Request, entry: string, apply: () => T): Promise<T> {
    log.push(entry)
    const held = gate
    gate = null
    await held
    const next = trouble[0]?.request === request ? trouble.shift() : undefined
    if (next?.kind === 'fail') throw next.error
    const answer = structuredClone(apply())
    if (next) throw next.error
    return answer
  }
  function recipe(id: string): Recipe {
    const found = recipes.get(id)
    if (!found) throw apiError('RECIPE_NOT_FOUND', 404)
    return found
  }
  const stateOf = ({ image, imageSeq }: RecipeImageState) => ({ image, imageSeq })
  function setImage(id: string, image: RecipeImage | null): RecipeImageState {
    const next = { ...recipe(id), image, imageSeq: ++seq }
    recipes.set(id, next)
    return stateOf(next)
  }
  function requireSeq(id: string, baseSeq: number) {
    if (recipe(id).imageSeq !== baseSeq) throw apiError('RECIPE_IMAGE_OUTDATED', 409)
  }

  const service: RecipesService = {
    create: vi.fn(async ({ id, recipe: content }) => {
      const author = { id: ME, displayName: 'Lena', avatarUrl: null }
      const created = makeRecipe({ id: id!, author, title: content.title, serverSeq: ++seq })
      recipes.set(id!, { ...created, image: null, imageSeq: 0 })
      return structuredClone(recipes.get(id!)!)
    }),
    get: (id) => serve('get', 'get', () => recipe(id)),
    replace: vi.fn(async (id, _baseSeq, content) => {
      const next = { ...recipe(id), title: content.title, serverSeq: ++seq }
      recipes.set(id, next)
      return structuredClone(next)
    }),
    getMany: async (ids) => structuredClone(ids.map(recipe)),
    collection: async () =>
      structuredClone(
        [...recipes.values()].map(
          (r) => ({ ...r, relations: ['mine'] }) as unknown as RecipeSummary,
        ),
      ),
    remove: async (id) => void recipes.delete(id),
    save: vi.fn(),
    unsave: vi.fn(),
    putImage: (id, { meta }: ImageUpload, options) => {
      options?.onProgress?.(40)
      const answer = serve('putImage', `put ${meta.id} @${meta.baseSeq}`, () => {
        const current = recipe(id)
        if (current.image?.id === meta.id) return stateOf(current)
        requireSeq(id, meta.baseSeq)
        const { id: imageId, focusX, focusY, zoom } = meta
        return setImage(id, { id: imageId, width: 1600, height: 1200, focusX, focusY, zoom })
      })
      const aborted = new Promise<never>((_, reject) =>
        options?.signal?.addEventListener('abort', () => reject(offline())),
      )
      return Promise.race([answer, aborted])
    },
    setImageCrop: (id, { imageId, baseSeq, focusX, focusY, zoom }) =>
      serve('setImageCrop', `crop ${imageId} @${baseSeq}`, () => {
        const { image } = recipe(id)
        const wanted = image && { ...image, focusX, focusY, zoom }
        if (image?.id === imageId && JSON.stringify(image) === JSON.stringify(wanted)) {
          return stateOf(recipe(id))
        }
        requireSeq(id, baseSeq)
        if (image?.id !== imageId) throw apiError('RECIPE_IMAGE_OUTDATED', 409)
        return setImage(id, wanted)
      }),
    removeImage: (id, baseSeq) =>
      serve('removeImage', `remove @${baseSeq}`, () => {
        if (!recipe(id).image) return stateOf(recipe(id))
        requireSeq(id, baseSeq)
        return setImage(id, null)
      }),
  }
  return {
    service,
    log,
    recipes,
    setImage,
    image: (id = R1) => recipes.get(id)?.image ?? null,
    seq: (id = R1) => recipes.get(id)!.imageSeq,
    lose: (request: Request) => trouble.push({ kind: 'lose', request, error: offline() }),
    fail: (request: Request, error = offline()) => trouble.push({ kind: 'fail', request, error }),
    // Holds the next image request until the returned promise resolves.
    hold() {
      const held = deferred<void>()
      gate = held.promise
      return held
    },
  }
}

let server: ReturnType<typeof fakeServer>
const opened: { $dispose(): void }[] = []

// A tab (or the app after a reload): a new store and connection on the same
// IndexedDB.
async function openTab({
  user = () => ME as string | null,
  storage = undefined as LocalData | undefined,
} = {}) {
  const data = storage ?? createLocalData()
  const store = defineRecipesStore(server.service, user, data)(createPinia())
  opened.push(store)
  await store.loadLocal()
  return { store, data }
}

type Store = Awaited<ReturnType<typeof openTab>>['store']

// Opens the editor, lets it change the image, and saves.
async function edit(store: Store, change: (store: Store) => void, id = R1) {
  await store.startEdit(id)
  change(store)
  const result = await store.saveDraft(id)
  if (result.kind !== 'saved') throw new Error(result.kind)
  return result.image
}
const choose = (byte?: number, crop?: typeof CROP) => (store: Store) =>
  void store.chooseImage(R1, photo(byte), crop)

const stored = async (data: LocalData) => (await data.readRecipeImages(ME)) ?? []

beforeEach(async () => {
  indexedDB = new IDBFactory()
  await createLocalData().claim(makeUser({ id: ME }))
  server = fakeServer()
  const author = { id: ME, displayName: 'Lena', avatarUrl: null }
  server.recipes.set(R1, makeRecipe({ id: R1, author, image: OLD, imageSeq: 5 }))
  const { store } = await openTab()
  await store.sync()
  await flushPromises()
  server.log.length = 0
})

afterEach(() => {
  for (const store of opened.splice(0)) store.$dispose()
  vi.restoreAllMocks()
})

describe('in a draft', () => {
  it('shows the change in the editor only, sends nothing and survives a reload', async () => {
    const { store } = await openTab()
    await store.startEdit(R1)

    expect(store.chooseImage(R1, photo(7), CROP)).toBe(true)

    expect(store.draftImage(R1).image).toMatchObject({ width: 1600, height: 1200, ...CROP })
    expect(store.shownImage(R1)).toEqual({ key: 'old', image: OLD, files: null })
    expect(store.imageStatus(R1)).toBeNull()
    await flushPromises()

    const { store: reloaded } = await openTab()
    await reloaded.startEdit(R1)
    const { key, image, files } = reloaded.draftImage(R1)
    expect(key).toBe(`local/${image!.id}`)
    expect([...new Uint8Array(files!.large)]).toEqual([7, 1])
    // The list shows it as a draft although the text is the same.
    expect(reloaded.draft(R1)?.imageChange).toBeDefined()
    expect(server.log).toEqual([])
  })

  it('needs a draft', async () => {
    const { store } = await openTab()
    expect(store.chooseImage(R1, photo())).toBe(false)
    expect(store.removeImage(R1)).toBe(false)
  })

  it('is no change any more with the old crop, or when a first photo is removed', async () => {
    const { store } = await openTab()
    await store.startEdit(R1)
    store.cropImage(R1, CROP)
    expect(store.draftImage(R1).image).toEqual({ ...OLD, ...CROP })
    store.cropImage(R1, OLD)
    expect(store.draft(R1)?.imageChange).toBeUndefined()

    const { id } = store.startNew()
    store.chooseImage(id, photo())
    store.removeImage(id)
    expect(store.draftImage(id)).toEqual({ key: '', image: null, files: null })
    expect(store.draft(id)?.imageChange).toBeUndefined()
  })

  it('goes with the draft, also from the device', async () => {
    const { store, data } = await openTab()
    await store.startEdit(R1)
    store.removeImage(R1)
    expect(store.draftImage(R1).image).toBeNull()

    store.discardDraft(R1)

    expect(store.draftImage(R1).image).toEqual(OLD)
    await vi.waitFor(async () => expect(await stored(data)).toEqual([]))
  })

  it('leaves what waits below it when it is thrown away', async () => {
    const { store } = await openTab()
    server.fail('putImage')
    await edit(store, choose(1))
    const waiting = store.shownImage(R1)

    await store.startEdit(R1)
    store.chooseImage(R1, photo(2))
    expect(store.draftImage(R1).key).not.toBe(waiting.key)
    store.discardDraft(R1)

    expect(store.draftImage(R1)).toEqual(waiting)
    expect(store.imageStatus(R1)?.mark).toBe('imageWaits')
  })

  it('moves a photo, but nothing else, to a new recipe when the old one is gone', async () => {
    const { store } = await openTab()
    await store.startEdit(R1)
    store.chooseImage(R1, photo(3))
    server.recipes.delete(R1)
    expect(await store.saveDraft(R1)).toEqual({ kind: 'gone' })

    const renamed = store.keepAsNew(R1)!
    expect(renamed.imageChange).toBeDefined()
    const result = await store.saveDraft(renamed.id)
    if (result.kind !== 'saved') throw new Error(result.kind)
    expect(await result.image).toEqual({ kind: 'sent' })
    expect(server.image(renamed.id)).toEqual(store.get(renamed.id)?.image)
  })

  it('keeps a photo that waited for a new recipe when the old one is gone', async () => {
    const { store } = await openTab()
    server.fail('putImage')
    await edit(store, choose(3))
    await store.startEdit(R1)
    store.updateDraft(R1, { ...contentOf(store.get(R1)!), title: 'Neu' })
    server.recipes.delete(R1)

    expect(await store.saveDraft(R1)).toEqual({ kind: 'gone' })
    const renamed = store.keepAsNew(R1)!

    expect([...new Uint8Array(store.draftImage(renamed.id).files!.large)]).toEqual([3, 1])
  })

  it('does not take a crop along to a new recipe', async () => {
    const { store } = await openTab()
    await store.startEdit(R1)
    store.cropImage(R1, CROP)
    server.recipes.delete(R1)
    await store.saveDraft(R1)

    expect(store.keepAsNew(R1)!.imageChange).toBeUndefined()
  })
})

describe('sending', () => {
  it('saves the recipe first, then sends the image and forgets it here', async () => {
    const { store, data } = await openTab()
    const { id } = store.startNew()
    store.chooseImage(id, photo(), CROP)
    const held = server.hold()

    const result = await store.saveDraft(id)

    if (result.kind !== 'saved') throw new Error(result.kind)
    expect(store.draft(id)).toBeNull()
    await vi.waitFor(() =>
      expect(store.imageStatus(id)).toMatchObject({ mark: 'sending', progress: 40 }),
    )
    held.resolve()
    expect(await result.image).toEqual({ kind: 'sent' })

    expect(server.log).toHaveLength(1)
    expect(server.image(id)).toMatchObject(CROP)
    expect(store.get(id)).toMatchObject({ image: server.image(id), imageSeq: server.seq(id) })
    expect(store.imageStatus(id)).toBeNull()
    expect(store.shownImage(id)).toEqual({
      key: server.image(id)!.id,
      image: server.image(id),
      files: null,
    })
    expect(await stored(data)).toEqual([])
  })

  it('sends a crop or a removal without the files', async () => {
    const { store } = await openTab()
    expect(await edit(store, (s) => s.cropImage(R1, CROP))).toEqual({ kind: 'sent' })
    expect(server.image()).toEqual({ ...OLD, ...CROP })
    expect(await edit(store, (s) => s.removeImage(R1))).toEqual({ kind: 'sent' })
    expect(server.image()).toBeNull()
    expect(server.log.map((l) => l.split(' ')[0])).toEqual(['crop', 'remove'])
  })

  it('has no image to send after saving only text', async () => {
    const { store } = await openTab()
    expect(
      await edit(store, (s) => s.updateDraft(R1, { ...contentOf(s.get(R1)!), title: 'Neu' })),
    ).toBeUndefined()
  })

  it.each([
    ['no network', offline()],
    ['408', apiError('REQUEST_TIMEOUT', 408)],
    ['429', new ApiError('RATE_LIMITED', 429, 7)],
    ['500', apiError('INTERNAL', 500)],
    ['401', apiError('UNAUTHENTICATED', 401)],
    ['a proxy during a deployment', apiError(ERROR_CODE_UNKNOWN, 404)],
    ['a backend without the route', apiError('NOT_FOUND', 404)],
  ])('waits after %s, never sends by itself, and goes on after a reload', async (_name, error) => {
    const { store } = await openTab()
    server.fail('putImage', error)

    expect(await edit(store, choose())).toMatchObject({
      kind: 'waiting',
      code: error.code,
      retryAfterSeconds: error.retryAfterSeconds,
    })
    expect(store.imageStatus(R1)).toEqual({
      mark: 'imageWaits',
      progress: null,
      code: null,
      conflict: null,
    })
    expect(store.shownImage(R1).key).toMatch(/^local\//)

    const { store: reloaded } = await openTab()
    await reloaded.sync()
    expect(reloaded.imageStatus(R1)?.mark).toBe('imageWaits')
    expect(server.log).toHaveLength(1)

    expect(await reloaded.sendImage(R1)).toEqual({ kind: 'sent' })
    expect(server.image()?.id).toBe(reloaded.get(R1)?.image?.id)
  })

  it('marks a waiting crop as a change', async () => {
    const { store } = await openTab()
    server.fail('setImageCrop')
    await edit(store, (s) => s.cropImage(R1, CROP))
    expect(store.imageStatus(R1)?.mark).toBe('changeWaits')
    expect(store.shownImage(R1)).toEqual({ key: 'old', image: { ...OLD, ...CROP }, files: null })
  })

  it('does not send again what was refused for good, until there is another image', async () => {
    const { store } = await openTab()
    server.fail('putImage', apiError('RECIPE_IMAGE_INVALID', 400))
    const refused = { kind: 'refused', code: 'RECIPE_IMAGE_INVALID' }

    expect(await edit(store, choose())).toEqual(refused)
    const { store: reloaded } = await openTab()
    expect(reloaded.imageStatus(R1)).toMatchObject({ mark: 'refused', code: refused.code })
    expect(await reloaded.sendImage(R1)).toEqual(refused)
    expect(server.log).toHaveLength(1)

    expect(await edit(reloaded, choose(2))).toEqual({ kind: 'sent' })
  })

  it('runs once for a double tap', async () => {
    const { store } = await openTab()
    server.fail('putImage')
    await edit(store, choose())
    server.log.length = 0

    const [a, b] = await Promise.all([store.sendImage(R1), store.sendImage(R1)])

    expect(a).toEqual({ kind: 'sent' })
    expect(b).toBe(a)
    expect(server.log).toHaveLength(1)
  })

  it('can be canceled, and then waits', async () => {
    const { store } = await openTab()
    const held = server.hold()
    await store.startEdit(R1)
    store.chooseImage(R1, photo())
    const saved = await store.saveDraft(R1)
    await vi.waitFor(() => expect(server.log).toHaveLength(1))

    store.cancelImage(R1)

    expect(saved.kind === 'saved' && (await saved.image)).toEqual({ kind: 'canceled' })
    expect(store.imageStatus(R1)?.mark).toBe('imageWaits')
    // It arrives all the same, and that is no conflict.
    held.resolve()
    await flushPromises()
    expect(await store.sendImage(R1)).toEqual({ kind: 'sent' })
  })

  it('throws away what waits ("Verwerfen")', async () => {
    const { store } = await openTab()
    server.fail('putImage')
    await edit(store, choose())

    store.discardImage(R1)

    expect(store.imageStatus(R1)).toBeNull()
    expect(store.shownImage(R1).image).toEqual(OLD)
    expect(await store.sendImage(R1)).toEqual({ kind: 'nothing' })
  })

  it('keeps the photo in this tab if the device cannot store it', async () => {
    const data = createLocalData()
    const full: LocalData = { ...data, updateRecipeImage: async () => false }
    const { store } = await openTab({ storage: full })
    server.fail('putImage')
    await edit(store, choose())

    await store.sync()

    expect(store.imageStatus(R1)?.mark).toBe('imageWaits')
    expect(await store.sendImage(R1)).toEqual({ kind: 'sent' })
  })
})

describe('after an answer that was lost', () => {
  it('sends the same image again without a question', async () => {
    const { store } = await openTab()
    server.lose('putImage')
    expect(await edit(store, choose())).toMatchObject({ kind: 'waiting' })
    expect(await store.sendImage(R1)).toEqual({ kind: 'sent' })
  })

  it('knows it from the next sync and does not send it again', async () => {
    const { store, data } = await openTab()
    server.lose('putImage')
    await edit(store, choose())
    server.log.length = 0

    await store.sync()

    expect(store.imageStatus(R1)).toBeNull()
    expect(store.shownImage(R1).key).toBe(server.image()!.id)
    expect(server.log).toEqual([])
    await vi.waitFor(async () => expect(await stored(data)).toEqual([]))
  })

  it('sends a crop chosen since with its own request, and not the photo again and again', async () => {
    const { store } = await openTab()
    server.lose('putImage')
    await edit(store, choose())

    expect(await edit(store, (s) => s.cropImage(R1, CROP))).toEqual({ kind: 'sent' })

    expect(server.image()).toMatchObject(CROP)
    expect(server.log.map((l) => l.split(' ')[0])).toEqual(['put', 'crop'])
  })

  it.each<[string, (store: Store) => void]>([
    ['another photo', choose(2)],
    ['a removal', (s) => s.removeImage(R1)],
  ])('replaces it with %s without a question, also after a reload', async (_name, change) => {
    const { store } = await openTab()
    server.lose('putImage')
    await edit(store, choose(1))

    const { store: reloaded } = await openTab()
    expect(await edit(reloaded, change)).toEqual({ kind: 'sent' })
    expect(server.image()?.id).toBe(reloaded.get(R1)?.image?.id)
  })

  it('does not ask either if it was thrown away before', async () => {
    const { store } = await openTab()
    server.lose('putImage')
    await edit(store, choose(1))
    store.discardImage(R1)
    expect(await edit(store, choose(2))).toEqual({ kind: 'sent' })
  })
})

describe('changed elsewhere', () => {
  const THEIRS = makeRecipeImage({ id: uuidv7(() => Date.UTC(2026, 11, 23, 9)) })

  async function conflicting(change: (store: Store) => void, theirs: RecipeImage | null) {
    const tab = await openTab()
    server.setImage(R1, theirs)
    return { ...tab, result: await edit(tab.store, change) }
  }

  it('asks with both images and the time of a new one', async () => {
    const { store, result } = await conflicting(choose(1), THEIRS)

    expect(result).toMatchObject({
      kind: 'conflict',
      conflict: {
        mine: { change: 'new', picture: { key: expect.stringMatching(/^local\//) as string } },
        theirs: {
          change: 'new',
          picture: { key: THEIRS.id, image: THEIRS, files: null },
          at: '2026-12-23T09:00:00.000Z',
        },
      },
    })
    // Nothing changed on the server, and the question is still there later.
    expect(server.image()).toEqual(THEIRS)
    const { store: reloaded } = await openTab()
    expect(reloaded.imageStatus(R1)).toMatchObject({
      mark: 'imageWaits',
      conflict: { theirs: { change: 'new' } },
    })
    expect(store.get(R1)?.image).toEqual(THEIRS)
  })

  it('takes mine', async () => {
    const { store } = await conflicting(choose(1), THEIRS)
    const mine = store.shownImage(R1).image!
    expect(await store.takeMyImage(R1)).toEqual({ kind: 'sent' })
    expect(server.image()).toEqual(mine)
    expect(store.imageStatus(R1)).toBeNull()
  })

  it('takes the other without the network', async () => {
    const { store, data } = await conflicting(choose(1), THEIRS)
    server.log.length = 0
    store.takeOtherImage(R1)
    expect(store.imageStatus(R1)).toBeNull()
    expect(store.shownImage(R1).image).toEqual(THEIRS)
    expect(server.log).toEqual([])
    await vi.waitFor(async () => expect(await stored(data)).toEqual([]))
    // And goes on from there without a question.
    expect(await edit(store, choose(2))).toEqual({ kind: 'sent' })
  })

  it('asks again if it changed once more since the question', async () => {
    const { store } = await conflicting(choose(1), THEIRS)
    server.setImage(R1, null)
    expect(await store.takeMyImage(R1)).toMatchObject({
      kind: 'conflict',
      conflict: { theirs: { change: 'removed', at: null } },
    })
    expect(server.image()).toBeNull()
  })

  it('remembers "mine" when there is no network for it', async () => {
    const { store } = await conflicting(choose(1), THEIRS)
    server.fail('putImage')
    expect(await store.takeMyImage(R1)).toMatchObject({ kind: 'waiting' })
    expect(store.imageStatus(R1)?.conflict).toBeNull()
    expect(await store.sendImage(R1)).toEqual({ kind: 'sent' })
  })

  it('asks again as long as nothing was chosen', async () => {
    const { store } = await conflicting(choose(1), THEIRS)
    expect(await store.sendImage(R1)).toMatchObject({ kind: 'conflict' })
    expect(server.image()).toEqual(THEIRS)
  })

  it('asks between two crops of the same image', async () => {
    const { store, result } = await conflicting((s) => s.cropImage(R1, CROP), {
      ...OLD,
      ...OTHER_CROP,
    })
    expect(result).toMatchObject({
      conflict: {
        mine: { change: 'crop', picture: { key: 'old', image: CROP } },
        theirs: { change: 'crop', picture: { key: 'old', image: OTHER_CROP } },
      },
    })
    expect(await store.takeMyImage(R1)).toEqual({ kind: 'sent' })
    expect(server.image()).toMatchObject(CROP)
  })

  it('asks about the crop only, if my photo arrived and was cropped elsewhere since', async () => {
    const { store } = await openTab()
    server.lose('putImage')
    await edit(store, choose(1))
    server.setImage(R1, { ...server.image()!, ...OTHER_CROP })

    const result = await edit(store, (s) => s.cropImage(R1, CROP))
    expect(result).toMatchObject({
      kind: 'conflict',
      conflict: { mine: { change: 'crop' }, theirs: { change: 'crop' } },
    })
    // Asking twice is still a question, not an answer.
    expect(await store.sendImage(R1)).toMatchObject({ kind: 'conflict' })
    expect(await store.takeMyImage(R1)).toEqual({ kind: 'sent' })
    expect(server.image()).toMatchObject(CROP)
  })

  it.each([
    ['replaced', THEIRS, 'new'],
    ['removed', null, 'removed'],
  ] as const)('drops a crop whose image was %s', async (_name, theirs, image) => {
    const { store, result } = await conflicting((s) => s.cropImage(R1, CROP), theirs)
    expect(result).toEqual({ kind: 'pointless', image })
    expect(store.imageStatus(R1)).toBeNull()
    expect(store.shownImage(R1).image).toEqual(theirs)
  })

  it('has nothing to ask if both removed it', async () => {
    const { result } = await conflicting((s) => s.removeImage(R1), null)
    expect(result).toEqual({ kind: 'sent' })
  })

  it('waits if the network is gone before it knows what changed', async () => {
    const { store } = await openTab()
    server.setImage(R1, THEIRS)
    server.fail('get')
    expect(await edit(store, choose())).toMatchObject({ kind: 'waiting' })
    expect(await store.sendImage(R1)).toMatchObject({ kind: 'conflict' })
  })

  it('takes the number from the server, also a lower one after a restore', async () => {
    const { store } = await openTab()
    // The backup is from before: same image, lower number.
    server.recipes.set(R1, { ...server.recipes.get(R1)!, imageSeq: 2 })
    expect(await edit(store, choose())).toEqual({ kind: 'sent' })
    expect(store.get(R1)?.image).toEqual(server.image())

    // Even if the new number is still below the one held here.
    const image = server.image()!
    server.recipes.set(R1, { ...server.recipes.get(R1)!, image: null, imageSeq: 3 })
    expect(await edit(store, (s) => s.cropImage(R1, CROP))).toEqual({
      kind: 'pointless',
      image: 'removed',
    })
    expect(image).not.toBeNull()
    expect(store.get(R1)).toMatchObject({ image: null, imageSeq: 3 })
  })
})

describe('while it is being sent', () => {
  it('sends a photo chosen meanwhile instead, without a question', async () => {
    const { store } = await openTab()
    const held = server.hold()
    await store.startEdit(R1)
    store.chooseImage(R1, photo(1))
    const first = await store.saveDraft(R1)
    await vi.waitFor(() => expect(server.log).toHaveLength(1))

    // The first one arrives in the end, although it was aborted.
    const second = edit(store, (s) => {
      choose(2)(s)
      held.resolve()
    })

    expect(first.kind === 'saved' && (await first.image)).toEqual({ kind: 'nothing' })
    expect(await second).toEqual({ kind: 'sent' })
    expect(server.image()?.id).toBe(store.get(R1)?.image?.id)
    expect(server.log.at(-1)).toContain(server.image()!.id)
  })

  it('does not wait for the old photo on a slow connection', async () => {
    const { store } = await openTab()
    // Never answered.
    server.hold()
    await store.startEdit(R1)
    store.chooseImage(R1, photo(1))
    const first = await store.saveDraft(R1)
    await vi.waitFor(() => expect(server.log).toHaveLength(1))

    expect(await edit(store, choose(2))).toEqual({ kind: 'sent' })
    expect(first.kind === 'saved' && (await first.image)).toEqual({ kind: 'nothing' })
  })

  it('lets the photo arrive when only the crop changes, then sends the crop alone', async () => {
    const { store } = await openTab()
    const held = server.hold()
    await store.startEdit(R1)
    store.chooseImage(R1, photo(1))
    await store.saveDraft(R1)
    await vi.waitFor(() => expect(server.log).toHaveLength(1))

    const second = edit(store, (s) => s.cropImage(R1, CROP))
    await flushPromises()
    held.resolve()

    expect(await second).toEqual({ kind: 'sent' })
    expect(server.log.map((l) => l.split(' ')[0])).toEqual(['put', 'crop'])
    expect(server.image()).toMatchObject(CROP)
  })

  it('goes on from the sent image in a draft opened meanwhile', async () => {
    const { store } = await openTab()
    const held = server.hold()
    const first = store.startEdit(R1).then(() => {
      store.chooseImage(R1, photo(1))
      return store.saveDraft(R1)
    })
    const saved = await first
    await store.startEdit(R1)
    store.removeImage(R1)
    held.resolve()
    expect(saved.kind === 'saved' && (await saved.image)).toEqual({ kind: 'sent' })

    const result = await store.saveDraft(R1)
    expect(result.kind === 'saved' && (await result.image)).toEqual({ kind: 'sent' })
    expect(server.image()).toBeNull()
  })

  it('ends when the recipe is deleted here, without a word from elsewhere', async () => {
    const { store, data } = await openTab()
    const held = server.hold()
    await store.startEdit(R1)
    store.chooseImage(R1, photo())
    const saved = await store.saveDraft(R1)
    await vi.waitFor(() => expect(server.log).toHaveLength(1))

    await store.remove(R1)
    held.resolve()

    expect(saved.kind === 'saved' && (await saved.image)).toEqual({ kind: 'nothing' })
    expect(store.wasDeletedElsewhere(R1)).toBe(false)
    await vi.waitFor(async () => expect(await stored(data)).toEqual([]))
  })

  it('drops it with a recipe deleted elsewhere', async () => {
    const { store, data } = await openTab()
    server.fail('putImage')
    await edit(store, choose())
    server.recipes.delete(R1)

    expect(await store.sendImage(R1)).toEqual({ kind: 'gone' })

    expect(store.get(R1)).toBeNull()
    expect(store.wasDeletedElsewhere(R1)).toBe(true)
    await vi.waitFor(async () => expect(await stored(data)).toEqual([]))
  })

  it('stops when the user changes, and nothing of it reaches the next one', async () => {
    const user = ref<string | null>(ME)
    const { store, data } = await openTab({ user: () => user.value })
    const held = server.hold()
    await store.startEdit(R1)
    store.chooseImage(R1, photo())
    const saved = await store.saveDraft(R1)
    await vi.waitFor(() => expect(server.log).toHaveLength(1))

    await data.claim(makeUser({ id: 'u2' }))
    user.value = 'u2'
    await flushPromises()
    held.resolve()

    expect(saved.kind === 'saved' && (await saved.image)).toEqual({ kind: 'nothing' })
    expect(store.shownImage(R1).image).toBeNull()
    expect(await data.readRecipeImages('u2')).toEqual([])
  })
})

describe('two tabs', () => {
  it('has nothing to do once the other tab has sent it', async () => {
    const { store: a } = await openTab()
    server.fail('putImage')
    await edit(a, choose())
    const { store: b } = await openTab()
    expect(b.imageStatus(R1)?.mark).toBe('imageWaits')
    expect(await a.sendImage(R1)).toEqual({ kind: 'sent' })
    server.log.length = 0

    expect(await b.sendImage(R1)).toEqual({ kind: 'nothing' })
    expect(server.log).toEqual([])
    await b.sync()
    expect(b.shownImage(R1).image).toEqual(server.image())
  })

  it('both send the same: no question', async () => {
    const { store: a } = await openTab()
    server.fail('putImage')
    await edit(a, choose())
    const { store: b } = await openTab()

    const results = await Promise.all([a.sendImage(R1), b.sendImage(R1)])

    expect(results.map((r) => r.kind).sort()).not.toContain('conflict')
    expect(a.imageStatus(R1)).toBeNull()
    expect(b.imageStatus(R1)).toBeNull()
  })

  it('a newer photo of the other tab wins over one still on its way here', async () => {
    const { store: a } = await openTab()
    const { store: b } = await openTab()
    const held = server.hold()
    await a.startEdit(R1)
    a.chooseImage(R1, photo(1))
    const first = await a.saveDraft(R1)
    await vi.waitFor(() => expect(server.log).toHaveLength(1))

    expect(await edit(b, choose(2))).toEqual({ kind: 'sent' })
    held.resolve()

    expect(first.kind === 'saved' && (await first.image)).toEqual({ kind: 'nothing' })
    expect(server.image()?.id).toBe(b.get(R1)?.image?.id)
    expect(a.imageStatus(R1)).toBeNull()
  })

  it('does not wait any more if its own try fails after the other tab sent a newer photo', async () => {
    const { store: a } = await openTab()
    const { store: b } = await openTab()
    const held = server.hold()
    await a.startEdit(R1)
    a.chooseImage(R1, photo(1))
    const first = await a.saveDraft(R1)
    await vi.waitFor(() => expect(server.log).toHaveLength(1))

    expect(await edit(b, choose(2))).toEqual({ kind: 'sent' })
    server.fail('putImage')
    held.resolve()

    expect(first.kind === 'saved' && (await first.image)).toEqual({ kind: 'nothing' })
    expect(a.imageStatus(R1)).toBeNull()
  })

  it('does not ask about a try of the other tab whose answer was lost', async () => {
    const { store: a } = await openTab()
    const { store: b } = await openTab()
    server.lose('putImage')
    await edit(a, choose(1))
    expect(await edit(b, choose(2))).toEqual({ kind: 'sent' })
  })

  it('cleans up an image whose recipe is nowhere any more, with the next sync', async () => {
    const { store: a, data } = await openTab()
    server.fail('putImage')
    await edit(a, choose())
    // The other tab was closed after it removed the recipe, before the image.
    server.recipes.delete(R1)
    await data.writeRecipes(ME, [], [R1])
    const { store: b } = await openTab()
    expect(await stored(data)).toHaveLength(1)

    await b.sync()

    await vi.waitFor(async () => expect(await stored(data)).toEqual([]))
  })

  it('forgets the image of a recipe the other tab deleted, with the next sync', async () => {
    const { store: a, data } = await openTab()
    server.fail('putImage')
    await edit(a, choose())
    const { store: b } = await openTab()
    // Deleted without a trace here, as another device would do it.
    server.recipes.delete(R1)

    await b.sync()

    expect(b.imageStatus(R1)).toBeNull()
    await vi.waitFor(async () => expect(await stored(data)).toEqual([]))
  })
})
