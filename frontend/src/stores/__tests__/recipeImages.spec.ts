import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { ref } from 'vue'

import { ApiError, ERROR_CODE_NETWORK, ERROR_CODE_UNKNOWN } from '@/services/api/client'
import type { ImageUpload, RecipesService } from '@/services/api/recipes'
import { contentOf } from '@/services/recipeContent'
import type { ImageEntry } from '@/services/recipeImageChange'
import type { ShrunkPhoto } from '@/services/shrinkPhoto'
import {
  createLocalData,
  LOCAL_DATA_DB_NAME,
  LOCAL_DATA_DB_VERSION,
  type LocalData,
} from '@/services/storage/localData'
import { readUnsentData } from '@/services/unsentData'
import { uuidv7 } from '@/services/sync/uuidv7'
import type { ImageStatus } from '@/stores/recipeImages'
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

type Request = 'putImage' | 'setImageCrop' | 'removeImage' | 'get' | 'create'

// One device's connection to the server: `lose` applies the next request
// but loses its answer, `fail` does not even let it arrive.
function fakeServer() {
  const recipes = new Map<string, Recipe>()
  // The images others have at their recipes, by ID, to copy from.
  const originals = new Map<string, RecipeImage>()
  let seq = 100
  // An aborted request fails at once, whatever the server does with it.
  function abortable<T>(answer: Promise<T>, signal?: AbortSignal): Promise<T> {
    const aborted = new Promise<never>((_, reject) =>
      signal?.addEventListener('abort', () => reject(offline())),
    )
    return Promise.race([answer, aborted])
  }

  // The changes of images, in order.
  const log: string[] = []
  const signals: AbortSignal[] = []
  const trouble: { kind: 'lose' | 'fail'; request: Request; error: ApiError }[] = []
  let gate: Promise<unknown> | null = null

  async function serve<T>(request: Request, entry: string, apply: () => T): Promise<T> {
    if (request !== 'get' && request !== 'create') {
      log.push(entry)
      const held = gate
      gate = null
      await held
    }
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
    create: vi.fn(({ id, copyImage, recipe: content }) =>
      serve('create', '', () => {
        const existing = recipes.get(id!)
        if (existing) return existing
        const author = { id: ME, displayName: 'Lena', avatarUrl: null }
        const created = makeRecipe({ id: id!, author, title: content.title, serverSeq: ++seq })
        recipes.set(id!, { ...created, image: null, imageSeq: 0 })
        const original = copyImage && originals.get(copyImage.originalId)
        if (original) {
          const { id: imageId, focusX, focusY, zoom } = copyImage
          setImage(id!, { ...original, id: imageId, focusX, focusY, zoom })
        }
        return recipe(id!)
      }),
    ),
    get: (id, options) =>
      abortable(
        serve('get', 'get', () => recipe(id)),
        options?.signal,
      ),
    replace: vi.fn(async (id, baseSeq, content) => {
      if (recipe(id).serverSeq !== baseSeq) throw apiError('RECIPE_OUTDATED', 409)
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
      if (options?.signal) signals.push(options.signal)
      const answer = serve('putImage', `put ${meta.id} @${meta.baseSeq}`, () => {
        const current = recipe(id)
        if (current.image?.id === meta.id) return stateOf(current)
        requireSeq(id, meta.baseSeq)
        const { id: imageId, focusX, focusY, zoom } = meta
        return setImage(id, { id: imageId, width: 1600, height: 1200, focusX, focusY, zoom })
      })
      return abortable(answer, options?.signal)
    },
    setImageCrop: (id, { imageId, baseSeq, focusX, focusY, zoom }, options) => {
      const answer = serve('setImageCrop', `crop ${imageId} @${baseSeq}`, () => {
        const { image } = recipe(id)
        const wanted = image && { ...image, focusX, focusY, zoom }
        if (image?.id === imageId && JSON.stringify(image) === JSON.stringify(wanted)) {
          return stateOf(recipe(id))
        }
        requireSeq(id, baseSeq)
        if (image?.id !== imageId) throw apiError('RECIPE_IMAGE_OUTDATED', 409)
        return setImage(id, wanted)
      })
      return abortable(answer, options?.signal)
    },
    removeImage: (id, baseSeq, options) => {
      const answer = serve('removeImage', `remove @${baseSeq}`, () => {
        if (!recipe(id).image) return stateOf(recipe(id))
        requireSeq(id, baseSeq)
        return setImage(id, null)
      })
      return abortable(answer, options?.signal)
    },
  }
  return {
    service,
    log,
    signals,
    recipes,
    originals,
    setImage,
    image: (id = R1) => recipes.get(id)?.image ?? null,
    seq: (id = R1) => recipes.get(id)!.imageSeq,
    lose: (request: Request) => trouble.push({ kind: 'lose', request, error: offline() }),
    fail: (request: Request, error = offline()) => trouble.push({ kind: 'fail', request, error }),
    // Holds the next change of an image until the returned promise resolves.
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

// What the user has before them when they answer.
const seen = (store: Store) => store.imageStatus(R1)!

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

const bytes = (picture: { files: { large: ArrayBuffer } | null }) =>
  picture.files && [...new Uint8Array(picture.files.large)]

// Text and image: the text is sent as well.
const alsoText = (store: Store) =>
  store.updateDraft(R1, { ...contentOf(store.get(R1)!), title: 'Neu' })

// Saves a photo and stops while it is on its way.
async function uploading(store: Store, byte = 1) {
  const held = server.hold()
  await store.startEdit(R1)
  store.chooseImage(R1, photo(byte))
  const saved = await store.saveDraft(R1)
  if (saved.kind !== 'saved') throw new Error(saved.kind)
  await vi.waitFor(() => expect(server.log).toHaveLength(1))
  return { held, image: saved.image! }
}

// A device without space for a photo, while smaller entries still fit.
function fullDevice() {
  const data = createLocalData()
  const device = { full: true }
  const hasPhoto = (entry?: ImageEntry) =>
    entry?.draft?.kind === 'new' || entry?.waiting?.kind === 'new'
  const storage: LocalData = {
    ...data,
    async updateRecipeImage(userId, id, change) {
      let refused = false
      const done = await data.updateRecipeImage(userId, id, (entry) => {
        const next = change(entry)
        refused = device.full && hasPhoto(next)
        return refused ? entry : next
      })
      return done && !refused
    },
  }
  return { device, storage }
}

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

  it('takes only the crop from a whole image', async () => {
    const { store } = await openTab()
    await store.startEdit(R1)
    store.chooseImage(R1, photo(), { ...OLD, ...CROP })

    const { image } = store.draftImage(R1)
    expect(image).toMatchObject({ width: 1600, height: 1200, ...CROP })
    expect(image?.id).not.toBe(OLD.id)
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
    expect(store.draftImage(id)).toMatchObject({ key: '', image: null, files: null })
    expect(store.draft(id)?.imageChange).toBeUndefined()
  })

  it('comes back after it was removed, unless another one was chosen since', async () => {
    const { store, data } = await openTab()
    expect(store.removeImageWithUndo(R1)).toBeNull()
    await store.startEdit(R1)

    store.removeImageWithUndo(R1)!()
    expect(store.draftImage(R1).image).toEqual(OLD)
    expect(store.draft(R1)?.imageChange).toBeUndefined()

    store.chooseImage(R1, photo(1), CROP)
    const chosen = store.draftImage(R1)
    const undo = store.removeImageWithUndo(R1)!
    expect(undo()).toBe(true)
    expect(store.draftImage(R1)).toEqual(chosen)
    await flushPromises()
    await vi.waitFor(async () => {
      expect((await data.readRecipeImages(ME))?.[0]?.draft?.kind).toBe('new')
    })

    const late = store.removeImageWithUndo(R1)!
    store.chooseImage(R1, photo(2))
    const second = store.draftImage(R1).image?.id
    late()
    expect(store.draftImage(R1).image?.id).toBe(second)

    store.discardDraft(R1)
    expect(late()).toBe(false)
    expect(store.draftImage(R1).image).toEqual(OLD)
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

    expect(store.draftImage(R1)).toMatchObject(waiting)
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
    ['a nearly full disk of the server', apiError('RECIPE_IMAGE_NO_SPACE', 507)],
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
      key: expect.any(String) as string,
      kind: 'new',
      mark: 'imageWaits',
      onlyInThisTab: false,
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

  it.each<[string, (store: Store) => void]>([
    ['crop', (s) => s.cropImage(R1, CROP)],
    ['removal', (s) => s.removeImage(R1)],
  ])('a %s can be canceled as well, without waiting for the answer', async (_name, change) => {
    const { store } = await openTab()
    const held = server.hold()
    const image = edit(store, change)
    await vi.waitFor(() => expect(server.log).toHaveLength(1))

    store.cancelImage(R1)

    expect(await image).toEqual({ kind: 'canceled' })
    expect(store.imageStatus(R1)?.mark).toBe('changeWaits')
    held.resolve()
    await flushPromises()
    expect(await store.sendImage(R1)).toEqual({ kind: 'sent' })
  })

  it('can be canceled while it asks what was changed elsewhere, and asks nothing then', async () => {
    const { store } = await openTab()
    server.fail('putImage')
    await edit(store, choose())
    server.setImage(R1, null)
    const get = vi
      .spyOn(server.service, 'get')
      .mockImplementation(
        (_id, options) =>
          new Promise((_, reject) =>
            options?.signal?.addEventListener('abort', () => reject(offline())),
          ),
      )
    const image = store.sendImage(R1)
    await vi.waitFor(() => expect(get).toHaveBeenCalled())

    store.cancelImage(R1)

    expect(await image).toEqual({ kind: 'canceled' })
    expect(store.imageStatus(R1)?.conflict).toBeNull()
  })

  it('throws away what waits ("Verwerfen")', async () => {
    const { store } = await openTab()
    server.fail('putImage')
    await edit(store, choose())

    store.discardImage(R1, seen(store))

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

describe('saving a draft that only changes the image', () => {
  it('does not make a new version of the text', async () => {
    const { store } = await openTab()
    const { serverSeq } = store.get(R1)!

    expect(await edit(store, choose())).toEqual({ kind: 'sent' })

    expect(server.service.replace).not.toHaveBeenCalled()
    expect(store.get(R1)!.serverSeq).toBe(serverSeq)
    expect(store.draft(R1)).toBeNull()
  })

  it('sends the text as soon as it says something else', async () => {
    const { store } = await openTab()
    await edit(store, (s) => {
      choose()(s)
      alsoText(s)
    })
    expect(server.recipes.get(R1)?.title).toBe('Neu')
    expect(server.image()?.id).toBe(store.get(R1)?.image?.id)
  })

  it('does not claim to have saved without the network', async () => {
    const { store } = await openTab()
    await store.startEdit(R1)
    choose()(store)
    server.fail('get')
    expect(await store.saveDraft(R1)).toEqual({ kind: 'offline' })
    expect(store.draft(R1)?.imageChange).toBeDefined()
  })
})

// The rule: a draft that changes only the image takes over a text changed
// elsewhere, without a question. One changed word, and it asks as always.
describe('the text changed elsewhere while only the image changed here', () => {
  // The other device saves a text, on the version it finds.
  function textElsewhere(title: string, more: Partial<Recipe> = {}) {
    const now = server.recipes.get(R1)!
    const next: Recipe = { ...now, ...more, title, serverSeq: now.serverSeq + 1 }
    server.recipes.set(R1, next)
    return next
  }

  async function withPhoto() {
    const tab = await openTab()
    await tab.store.startEdit(R1)
    choose()(tab.store)
    return tab
  }

  async function imageOf(saving: ReturnType<Store['saveDraft']>) {
    const result = await saving
    if (result.kind !== 'saved') throw new Error(result.kind)
    return result.image
  }

  it.each<[string, (store: Store) => void, RegExp]>([
    ['a photo', choose(), /^put /],
    ['a crop', (s) => void s.cropImage(R1, CROP), /^crop old/],
    ['the removal', (s) => void s.removeImage(R1), /^remove/],
  ])('saves %s and takes the new text', async (_, change, request) => {
    const { store, data } = await openTab()
    await store.startEdit(R1)
    change(store)
    const theirs = textElsewhere('Anderswo', { visibility: 'private', durationMinutes: 50 })

    const result = await store.saveDraft(R1)

    expect(result).toMatchObject({
      kind: 'saved',
      recipe: { title: 'Anderswo' },
      textFromElsewhere: true,
    })
    expect(result.kind === 'saved' && (await result.image)).toEqual({ kind: 'sent' })
    expect(server.log).toEqual([expect.stringMatching(request)])
    expect(server.service.replace).not.toHaveBeenCalled()
    // The page of the recipe shows the text of the other device at once.
    expect(contentOf(store.get(R1)!)).toEqual(contentOf(theirs))
    expect(store.get(R1)!.serverSeq).toBe(theirs.serverSeq)
    expect(store.draft(R1)).toBeNull()
    await flushPromises()
    expect(await data.readRecipeDrafts(ME)).toEqual([])
  })

  it.each<[string, () => void]>([
    ['nothing', () => {}],
    [
      'a text and then the old one again',
      () => {
        const { title } = server.recipes.get(R1)!
        textElsewhere('Anderswo')
        textElsewhere(title)
      },
    ],
  ])('says nothing of a text from elsewhere if that saved %s', async (_, elsewhere) => {
    const { store } = await withPhoto()
    elsewhere()

    const result = await store.saveDraft(R1)

    expect(result.kind).toBe('saved')
    expect(result).not.toHaveProperty('textFromElsewhere')
  })

  it('takes the new text into the draft when a sync brings it, also on the device', async () => {
    const { store } = await withPhoto()
    const { updatedAt } = store.draft(R1)!
    const theirs = textElsewhere('Anderswo', { visibility: 'private' })

    await store.sync()

    const draft = store.draft(R1)!
    expect(draft).toMatchObject({ baseSeq: theirs.serverSeq, updatedAt })
    expect(draft.content).toEqual(contentOf(theirs))
    expect(bytes(store.draftImage(R1))).toEqual([1, 1])
    await flushPromises()

    const { store: reloaded } = await openTab()
    expect(reloaded.draft(R1)).toMatchObject({
      baseSeq: theirs.serverSeq,
      content: { title: 'Anderswo' },
    })
    // The draft shows that text already.
    const saving = reloaded.saveDraft(R1)
    expect(await saving).not.toHaveProperty('textFromElsewhere')
    expect(await imageOf(saving)).toEqual({ kind: 'sent' })
    expect(server.service.replace).not.toHaveBeenCalled()
    expect(server.recipes.get(R1)?.title).toBe('Anderswo')
  })

  it('does the same when the recipe is opened (fetch)', async () => {
    const { store } = await withPhoto()
    const theirs = textElsewhere('Anderswo')
    await store.fetch(R1)
    expect(store.draft(R1)).toMatchObject({
      baseSeq: theirs.serverSeq,
      content: { title: 'Anderswo' },
    })
    expect(store.draft(R1)?.imageChange).toBeDefined()
  })

  it.each([false, true])('asks as soon as one word was changed here (sync: %s)', async (synced) => {
    const { store } = await withPhoto()
    alsoText(store)
    const base = store.draft(R1)!.baseSeq
    const theirs = textElsewhere('Anderswo')
    if (synced) await store.sync()

    expect(store.draft(R1)).toMatchObject({ baseSeq: base, content: { title: 'Neu' } })
    expect(await store.saveDraft(R1)).toMatchObject({
      kind: 'conflict',
      current: { title: 'Anderswo' },
    })

    expect(server.log).toEqual([])
    expect(bytes(store.draftImage(R1))).toEqual([1, 1])
    // "Diese Fassung speichern" sends the text, and the photo with it.
    const saving = store.saveDraft(R1, { overwrite: theirs.serverSeq })
    expect(await imageOf(saving)).toEqual({ kind: 'sent' })
    expect(await saving).not.toHaveProperty('textFromElsewhere')
    expect(server.recipes.get(R1)?.title).toBe('Neu')
  })

  it.each<Partial<Recipe>>([
    { visibility: 'households' },
    { servings: 9 },
    { durationMinutes: 35 },
    { seasons: ['winter'] },
  ])('asks as well about %o, which belongs to the text', async (change) => {
    const { store } = await withPhoto()
    const content = contentOf(store.get(R1)!)
    expect(content).not.toMatchObject(change)
    store.updateDraft(R1, { ...content, ...change })
    textElsewhere('Anderswo')
    expect(await store.saveDraft(R1)).toMatchObject({ kind: 'conflict' })
  })

  it('asks if nothing tells any more what the draft is based on, unless the editor does', async () => {
    const { store: first, data } = await withPhoto()
    const base = structuredClone(server.recipes.get(R1)!)
    await flushPromises()
    first.$dispose()
    // Another tab without this draft stored the newer version.
    await data.writeRecipes(ME, [textElsewhere('Anderswo')], [])

    const { store } = await openTab()
    expect(await store.saveDraft(R1)).toMatchObject({ kind: 'conflict' })
    expect(await imageOf(store.saveDraft(R1, { base }))).toEqual({ kind: 'sent' })
    expect(server.recipes.get(R1)?.title).toBe('Anderswo')
  })

  it('leaves the draft an editor shows to the editor', async () => {
    const { store } = await withPhoto()
    const before = store.draft(R1)!
    const release = store.holdDraft(R1)
    textElsewhere('Anderswo')
    await store.sync()
    expect(store.draft(R1)).toMatchObject({ baseSeq: before.baseSeq, content: before.content })
    release()
  })

  it('takes the last text if it changes once more while the photo is on its way', async () => {
    const { store } = await withPhoto()
    textElsewhere('Zweite')
    const held = server.hold()
    const saved = await store.saveDraft(R1)
    await vi.waitFor(() => expect(server.log).toHaveLength(1))
    textElsewhere('Dritte')
    held.resolve()

    expect(saved.kind === 'saved' && (await saved.image)).toEqual({ kind: 'sent' })
    expect(server.recipes.get(R1)?.title).toBe('Dritte')
    await store.sync()
    expect(store.get(R1)?.title).toBe('Dritte')
    expect(store.get(R1)?.image).toEqual(server.image())
    expect(server.service.replace).not.toHaveBeenCalled()
  })

  it('takes the last text if a sync brings it before the answer to the save', async () => {
    const { store } = await withPhoto()
    const second = structuredClone(textElsewhere('Zweite'))
    const answer = deferred<Recipe>()
    vi.spyOn(server.service, 'get').mockReturnValueOnce(answer.promise)
    const saving = store.saveDraft(R1)
    const third = textElsewhere('Dritte')
    await store.sync()
    answer.resolve(second)

    expect(await saving).toMatchObject({ kind: 'saved', recipe: { title: 'Dritte' } })
    expect(await imageOf(saving)).toEqual({ kind: 'sent' })
    expect(store.get(R1)?.serverSeq).toBe(third.serverSeq)
    expect(store.draft(R1)).toBeNull()
  })

  it('a word another tab typed while it saves keeps its base, and asks', async () => {
    const { store: a } = await withPhoto()
    const { baseSeq, updatedAt } = a.draft(R1)!
    await flushPromises()
    const { store: b } = await openTab()
    textElsewhere('Anderswo')
    vi.spyOn(Date.prototype, 'toISOString').mockReturnValue(
      new Date(Date.parse(updatedAt) + 1000).toJSON(),
    )
    b.updateDraft(R1, { ...b.draft(R1)!.content, title: 'Aus Tab B' })
    vi.mocked(Date.prototype.toISOString).mockRestore()
    await flushPromises()

    expect(await imageOf(a.saveDraft(R1))).toEqual({ kind: 'sent' })

    expect(a.draft(R1)).toMatchObject({ baseSeq, content: { title: 'Aus Tab B' } })
    expect(await a.saveDraft(R1)).toMatchObject({ kind: 'conflict' })
    expect(server.recipes.get(R1)?.title).toBe('Anderswo')
  })

  it('a photo chosen while it saves goes on with the new text', async () => {
    const { store } = await withPhoto()
    const theirs = textElsewhere('Anderswo')
    const saving = store.saveDraft(R1)
    choose(2)(store)
    await imageOf(saving)

    expect(store.draft(R1)).toMatchObject({
      baseSeq: theirs.serverSeq,
      content: { title: 'Anderswo' },
    })
    expect(await imageOf(store.saveDraft(R1))).toEqual({ kind: 'sent' })
    expect(server.recipes.get(R1)?.title).toBe('Anderswo')
    expect(server.service.replace).not.toHaveBeenCalled()
  })

  it('leaves the draft that stays to an editor that shows it, with the old text', async () => {
    const { store } = await withPhoto()
    const { baseSeq, content } = store.draft(R1)!
    const base = structuredClone(server.recipes.get(R1)!)
    const release = store.holdDraft(R1)
    textElsewhere('Anderswo')
    const saving = store.saveDraft(R1)
    choose(2)(store)
    await imageOf(saving)

    expect(store.draft(R1)).toMatchObject({ baseSeq, content })
    expect(await imageOf(store.saveDraft(R1, { base }))).toEqual({ kind: 'sent' })
    expect(server.recipes.get(R1)?.title).toBe('Anderswo')
    expect(server.service.replace).not.toHaveBeenCalled()
    release()
  })

  it('asks which image stays if that was changed elsewhere as well', async () => {
    const { store } = await withPhoto()
    textElsewhere('Anderswo')
    server.setImage(R1, makeRecipeImage({ id: 'theirs' }))

    expect(await imageOf(store.saveDraft(R1))).toMatchObject({ kind: 'conflict' })

    expect(store.get(R1)?.title).toBe('Anderswo')
    expect(server.image()?.id).toBe('theirs')
    expect(await store.takeMyImage(R1, seen(store))).toEqual({ kind: 'sent' })
    expect(server.recipes.get(R1)?.title).toBe('Anderswo')
  })

  it('also asks that if a sync brought both', async () => {
    const { store } = await withPhoto()
    textElsewhere('Anderswo')
    server.setImage(R1, makeRecipeImage({ id: 'theirs' }))
    await store.sync()
    expect(await imageOf(store.saveDraft(R1))).toMatchObject({ kind: 'conflict' })
    expect(server.image()?.id).toBe('theirs')
  })

  it('keeps the photo when the recipe was deleted elsewhere', async () => {
    const { store } = await withPhoto()
    server.recipes.delete(R1)
    expect(await store.saveDraft(R1)).toEqual({ kind: 'gone' })
    expect(bytes(store.draftImage(R1))).toEqual([1, 1])
  })

  it('two devices end with the text of one and the photo of the other', async () => {
    const { store: phone } = await withPhoto()
    const phoneDb = indexedDB
    indexedDB = new IDBFactory()
    const laptopData = createLocalData()
    await laptopData.claim(makeUser({ id: ME }))
    const { store: laptop } = await openTab({ storage: laptopData })
    await laptop.sync()
    await laptop.startEdit(R1)
    alsoText(laptop)
    expect(await laptop.saveDraft(R1)).toMatchObject({ kind: 'saved' })
    indexedDB = phoneDb

    expect(await imageOf(phone.saveDraft(R1))).toEqual({ kind: 'sent' })
    await laptop.sync()

    for (const store of [phone, laptop]) {
      expect(store.get(R1)?.title).toBe('Neu')
      expect(store.get(R1)?.image).toEqual(server.image())
      expect(store.draft(R1)).toBeNull()
    }
    expect(server.image()?.id).not.toBe('old')
  })
})

describe('on a device that cannot store the photo', () => {
  it.each<[string, () => void, object]>([
    ['no network', () => server.fail('putImage'), { kind: 'waiting' }],
    ['another image there', () => server.setImage(R1, null), { kind: 'conflict' }],
    [
      'a refusal',
      () => server.fail('putImage', apiError('RECIPE_IMAGE_INVALID', 400)),
      { kind: 'refused' },
    ],
  ])('keeps it in this tab after %s', async (_name, trouble, result) => {
    const { store } = await openTab({ storage: fullDevice().storage })
    trouble()

    expect(await edit(store, choose(7))).toMatchObject(result)
    await store.sync()

    expect(bytes(store.shownImage(R1))).toEqual([7, 1])
    expect(store.imageStatus(R1)?.onlyInThisTab).toBe(true)
  })

  it('sends it with "Erneut versuchen", and keeps it when canceled', async () => {
    const { store } = await openTab({ storage: fullDevice().storage })
    const { image } = await uploading(store)
    store.cancelImage(R1)
    expect(await image).toEqual({ kind: 'canceled' })

    expect(store.imageStatus(R1)).toMatchObject({ mark: 'imageWaits', onlyInThisTab: true })
    expect(await store.sendImage(R1)).toEqual({ kind: 'sent' })
    expect(store.imageStatus(R1)).toBeNull()
  })

  it('says so in the editor, until there is space', async () => {
    const { device, storage } = fullDevice()
    const { store } = await openTab({ storage })
    await store.startEdit(R1)
    expect(store.draftImage(R1).onlyInThisTab).toBe(false)

    choose(7)(store)
    await vi.waitFor(() => expect(store.draftImage(R1).onlyInThisTab).toBe(true))

    device.full = false
    await store.sync()
    expect(store.draftImage(R1).onlyInThisTab).toBe(false)
    const { store: reloaded } = await openTab()
    await reloaded.startEdit(R1)
    expect(bytes(reloaded.draftImage(R1))).toEqual([7, 1])
  })

  it('says it only about the photo that is not stored', async () => {
    const { device, storage } = fullDevice()
    device.full = false
    const { store } = await openTab({ storage })
    server.fail('putImage')
    await edit(store, choose(1))
    device.full = true

    await store.startEdit(R1)
    choose(2)(store)

    await vi.waitFor(() => expect(store.draftImage(R1).onlyInThisTab).toBe(true))
    expect(store.imageStatus(R1)?.onlyInThisTab).toBe(false)
  })

  it('leaves the draft without a photo after a reload, not with a hint at one', async () => {
    const { store } = await openTab({ storage: fullDevice().storage })
    await store.startEdit(R1)
    choose()(store)
    await flushPromises()

    const { store: reloaded } = await openTab()
    await reloaded.startEdit(R1)
    expect(reloaded.draft(R1)?.imageChange).toBeUndefined()
    expect(reloaded.draftImage(R1).image).toEqual(OLD)
  })

  it('counts when signing out', async () => {
    const { storage } = fullDevice()
    const { store } = await openTab({ storage })
    server.fail('putImage')
    await edit(store, choose())
    expect((await readUnsentData(storage, ME)).images).toBe(0)
    expect((await readUnsentData(storage, ME, store.imagesOnlyInThisTab())).images).toBe(1)

    await store.sendImage(R1)
    expect(store.imagesOnlyInThisTab()).toEqual([])
  })

  it('does not show it to the next user', async () => {
    const user = ref<string | null>(ME)
    const { storage } = fullDevice()
    const { store } = await openTab({ user: () => user.value, storage })
    await store.startEdit(R1)
    choose()(store)
    await vi.waitFor(() => expect(store.draftImage(R1).onlyInThisTab).toBe(true))

    await storage.claim(makeUser({ id: 'u2' }))
    user.value = 'u2'
    await flushPromises()
    await store.loadLocal()

    expect(store.draftImage(R1)).toMatchObject({ image: null, files: null, onlyInThisTab: false })
    expect(store.imagesOnlyInThisTab()).toEqual([])
  })

  it('stores a photo late without taking the newer one of another tab away', async () => {
    const { device, storage } = fullDevice()
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 23, 10) })
    try {
      const { store: a } = await openTab({ storage })
      const { store: b } = await openTab()
      server.fail('putImage')
      await edit(a, choose(1))
      vi.setSystemTime(Date.UTC(2026, 11, 23, 11))
      server.fail('putImage')
      await edit(b, choose(2))

      device.full = false
      await a.sync()

      expect(bytes(a.shownImage(R1))).toEqual([2, 1])
      const [entry] = await stored(storage)
      expect(entry?.waiting?.image?.id).toBe(b.shownImage(R1).image!.id)
      // Both tries are known: neither leads to a question.
      expect(entry?.attempts).toHaveLength(2)
    } finally {
      vi.useRealTimers()
    }
  })

  describe('next to a newer photo of another tab', () => {
    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 23, 10) })
    })
    afterEach(() => vi.useRealTimers())

    it('leaves it in the draft', async () => {
      const { device, storage } = fullDevice()
      const { store: a } = await openTab({ storage })
      const { store: b } = await openTab()
      await a.startEdit(R1)
      choose(1)(a)
      await b.startEdit(R1)
      vi.setSystemTime(Date.UTC(2026, 11, 23, 11))
      choose(2)(b)
      await flushPromises()

      device.full = false
      await a.sync()

      expect(bytes(a.draftImage(R1))).toEqual([2, 1])
      expect((await stored(storage))[0]?.draft?.key).toBe(b.draft(R1)?.imageChange)
    })

    it('replaces the one that was here before, also if the clock was set back', async () => {
      const { device, storage } = fullDevice()
      device.full = false
      const { store } = await openTab({ storage })
      server.fail('putImage')
      await edit(store, choose(1))
      await store.startEdit(R1)
      choose(2)(store)
      await flushPromises()

      device.full = true
      vi.setSystemTime(Date.UTC(2026, 11, 23, 9))
      choose(3)(store)
      server.fail('putImage')
      await store.saveDraft(R1)
      await vi.waitFor(() => expect(store.imageStatus(R1)?.onlyInThisTab).toBe(true))
      device.full = false
      await store.sync()

      expect(bytes(store.shownImage(R1))).toEqual([3, 1])
      expect((await stored(storage))[0]).toMatchObject({ waiting: { kind: 'new' } })
    })

    it('does not mark it as refused, although its own was', async () => {
      const { device, storage } = fullDevice()
      const { store: a } = await openTab({ storage })
      const { store: b } = await openTab()
      server.fail('putImage', apiError('RECIPE_IMAGE_INVALID', 400))
      await edit(a, choose(1))
      vi.setSystemTime(Date.UTC(2026, 11, 23, 11))
      server.fail('putImage')
      await edit(b, choose(2))

      device.full = false
      await a.sync()

      expect(bytes(a.shownImage(R1))).toEqual([2, 1])
      expect(a.imageStatus(R1)?.mark).toBe('imageWaits')
    })
  })
})

// #489: the database does not open at first, and later it does.
describe('when the storage opens late', () => {
  // A device that can be out of reach. `tell` is what localData does once it
  // opened, `open` makes it work.
  function lateDevice(blocked = true) {
    const data = createLocalData()
    const listeners = new Set<() => void>()
    const state = { blocked }
    const storage: LocalData = {
      ...data,
      readRecipes: async (...args) => (state.blocked ? null : data.readRecipes(...args)),
      writeRecipes: async (...args) => (state.blocked ? undefined : data.writeRecipes(...args)),
      readRecipeDrafts: async (...args) => (state.blocked ? null : data.readRecipeDrafts(...args)),
      writeRecipeDraft: async (...args) =>
        state.blocked ? undefined : data.writeRecipeDraft(...args),
      removeRecipeDraft: async (...args) =>
        state.blocked ? undefined : data.removeRecipeDraft(...args),
      readRecipeImages: async (...args) => (state.blocked ? null : data.readRecipeImages(...args)),
      updateRecipeImage: async (...args) =>
        state.blocked ? false : data.updateRecipeImage(...args),
      onOpenedLate(listener) {
        listeners.add(listener)
        return () => listeners.delete(listener)
      },
    }
    async function tell() {
      for (const listener of listeners) listener()
      // Several transactions, one after the other.
      for (let i = 0; i < 20; i++) await flushPromises()
    }
    return {
      storage,
      data,
      tell,
      block: () => (state.blocked = true),
      open: () => ((state.blocked = false), tell()),
    }
  }

  // A tab that never reached the device, with the recipes from the server.
  async function blindTab() {
    const device = lateDevice()
    const { store } = await openTab({ storage: device.storage })
    await store.sync()
    return { ...device, store }
  }

  it('stores the photo of a draft with the draft, for the next start', async () => {
    const { store, open } = await blindTab()
    await store.startEdit(R1)
    choose(7)(store)
    await vi.waitFor(() => expect(store.draftImage(R1).onlyInThisTab).toBe(true))

    await open()

    expect(store.draftImage(R1).onlyInThisTab).toBe(false)
    const { store: reloaded } = await openTab()
    expect(reloaded.draft(R1)?.imageChange).toBe(store.draft(R1)?.imageChange)
    expect(bytes(reloaded.draftImage(R1))).toEqual([7, 1])
  })

  it('stands two calls, also if the first one cannot store anything', async () => {
    const { store, open, tell, data } = await blindTab()
    server.fail('putImage')
    await edit(store, choose(7))

    await tell()
    expect(store.imageStatus(R1)?.onlyInThisTab).toBe(true)
    await open()
    await tell()

    const entries = await stored(data)
    expect(entries).toHaveLength(1)
    expect(entries[0]).toMatchObject({ waiting: { kind: 'new' }, attempts: [{}] })
    expect(entries[0]!.attempts).toHaveLength(1)
    expect(await store.sendImage(R1)).toEqual({ kind: 'sent' })
    expect(await stored(data)).toEqual([])
  })

  it('merges place by place with what the device holds', async () => {
    const { store: before } = await openTab()
    server.fail('putImage')
    await edit(before, choose(1))
    const { store, open, data } = await blindTab()
    await store.startEdit(R1)
    choose(2)(store)

    await open()

    // The photo that waited there, and on top of it the one of the draft.
    expect(bytes(store.shownImage(R1))).toEqual([1, 1])
    expect(bytes(store.draftImage(R1))).toEqual([2, 1])
    const [entry] = await stored(data)
    expect(entry).toMatchObject({ draft: { kind: 'new' }, waiting: { kind: 'new' } })
  })

  it('remembers the tries of both', async () => {
    const { store: before } = await openTab()
    server.lose('putImage')
    await edit(before, choose(1))
    const { store, open, data } = await blindTab()
    server.fail('putImage')
    await edit(store, choose(2))

    await open()

    expect(bytes(store.shownImage(R1))).toEqual([2, 1])
    expect((await stored(data))[0]?.attempts).toHaveLength(2)
  })

  it('makes up for what was removed, but only for that', async () => {
    const { store: before } = await openTab()
    server.fail('putImage')
    await edit(before, choose(1))
    const { storage, block, open, data } = lateDevice(false)
    const { store } = await openTab({ storage })
    block()
    expect(await store.sendImage(R1)).toEqual({ kind: 'sent' })
    expect(await stored(data)).toHaveLength(1)

    await open()
    expect(await stored(data)).toEqual([])
  })

  it.each<[string, (store: Store) => unknown]>([
    ['the draft', (s) => s.discardDraft(R1)],
    ['the photo that waited', (s) => s.discardImage(R1, seen(s))],
  ])('throwing away %s here leaves the newer photo of the device', async (_name, discard) => {
    const { store: before } = await openTab()
    server.fail('putImage')
    await edit(before, choose(1))
    await before.startEdit(R1)
    choose(2)(before)
    await flushPromises()
    const { storage, block, open, data } = lateDevice(false)
    const { store } = await openTab({ storage })
    block()
    discard(store)
    // Meanwhile the other tab replaces both.
    server.fail('putImage')
    const saved = await before.saveDraft(R1)
    expect(saved.kind === 'saved' && (await saved.image)).toMatchObject({ kind: 'waiting' })
    await before.startEdit(R1)
    choose(3)(before)
    await flushPromises()

    await open()

    expect(bytes(store.shownImage(R1))).toEqual([2, 1])
    expect((await stored(data))[0]?.draft).toBeDefined()
  })

  describe('with a real database that another tab blocks', () => {
    let blockingTab: IDBDatabase

    beforeEach(async () => {
      for (const store of opened.splice(0)) store.$dispose()
      indexedDB = new IDBFactory()
      const older = LOCAL_DATA_DB_VERSION - 1
      await createLocalData(LOCAL_DATA_DB_NAME, older).claim(makeUser({ id: ME }))
      blockingTab = await new Promise((resolve, reject) => {
        const req = indexedDB.open(LOCAL_DATA_DB_NAME, older)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error as Error)
      })
      vi.spyOn(console, 'warn').mockImplementation(() => {})
    })
    afterEach(() => blockingTab.close())

    it('sends the photo all the same, and stores the next one once it is open', async () => {
      const data = createLocalData(LOCAL_DATA_DB_NAME, LOCAL_DATA_DB_VERSION, 10)
      const { store } = await openTab({ storage: data })
      await store.sync()

      expect(await edit(store, choose(1))).toEqual({ kind: 'sent' })
      await store.startEdit(R1)
      choose(2)(store)
      await vi.waitFor(() => expect(store.draftImage(R1).onlyInThisTab).toBe(true))

      blockingTab.close()

      await vi.waitFor(() => expect(store.draftImage(R1).onlyInThisTab).toBe(false))
      const { store: reloaded } = await openTab()
      expect(bytes(reloaded.draftImage(R1))).toEqual([2, 1])
      expect(reloaded.imageStatus(R1)).toBeNull()
    })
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
    store.discardImage(R1, seen(store))
    expect(await edit(store, choose(2))).toEqual({ kind: 'sent' })
  })
})

describe('attempts', () => {
  it('are on the device before anything is sent', async () => {
    const { store, data } = await openTab()
    const { held, image } = await uploading(store)
    const [entry] = await stored(data)
    expect(entry?.attempts).toEqual([entry?.waiting?.image])
    held.resolve()
    await image
  })

  it('do not take a removal made elsewhere for an own one that was thrown away', async () => {
    const { store } = await openTab()
    server.fail('removeImage')
    await edit(store, (s) => s.removeImage(R1))
    store.discardImage(R1, seen(store))
    server.setImage(R1, null)

    expect(await edit(store, choose())).toMatchObject({
      kind: 'conflict',
      conflict: { theirs: { change: 'removed' } },
    })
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
    expect(await store.takeMyImage(R1, seen(store))).toEqual({ kind: 'sent' })
    expect(server.image()).toEqual(mine)
    expect(store.imageStatus(R1)).toBeNull()
  })

  it('takes the other without the network', async () => {
    const { store, data } = await conflicting(choose(1), THEIRS)
    server.log.length = 0
    store.takeOtherImage(R1, seen(store))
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
    expect(await store.takeMyImage(R1, seen(store))).toMatchObject({
      kind: 'conflict',
      conflict: { theirs: { change: 'removed', at: null } },
    })
    expect(server.image()).toBeNull()
  })

  it('remembers "mine" when there is no network for it', async () => {
    const { store } = await conflicting(choose(1), THEIRS)
    server.fail('putImage')
    expect(await store.takeMyImage(R1, seen(store))).toMatchObject({ kind: 'waiting' })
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
    expect(await store.takeMyImage(R1, seen(store))).toEqual({ kind: 'sent' })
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
    expect(await store.takeMyImage(R1, seen(store))).toEqual({ kind: 'sent' })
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

  it.each(['of the draft', 'that waits'])(
    'crops the image that is shown, not the one a crop %s was for',
    async (which) => {
      const { store } = await openTab()
      if (which === 'that waits') {
        server.fail('setImageCrop')
        await edit(store, (s) => s.cropImage(R1, CROP))
      }
      await store.startEdit(R1)
      if (which === 'of the draft') store.cropImage(R1, CROP)
      server.setImage(R1, THEIRS)
      await store.sync()
      expect(store.draftImage(R1).image).toEqual(THEIRS)

      store.cropImage(R1, OTHER_CROP)

      expect(store.draftImage(R1).image).toEqual({ ...THEIRS, ...OTHER_CROP })
      const result = await store.saveDraft(R1)
      expect(result.kind === 'saved' && (await result.image)).toEqual({ kind: 'sent' })
      expect(server.image()).toEqual({ ...THEIRS, ...OTHER_CROP })
    },
  )

  it('removes the image that is shown instead of a crop that is pointless', async () => {
    const { store } = await openTab()
    await store.startEdit(R1)
    store.cropImage(R1, CROP)
    server.setImage(R1, THEIRS)
    await store.sync()

    store.removeImage(R1)

    const result = await store.saveDraft(R1)
    expect(result.kind === 'saved' && (await result.image)).toEqual({ kind: 'sent' })
    expect(server.image()).toBeNull()
  })

  it('does not take a conflict along to a new recipe', async () => {
    const { store } = await conflicting(choose(1), THEIRS)
    await store.startEdit(R1)
    alsoText(store)
    server.recipes.delete(R1)
    expect(await store.saveDraft(R1)).toEqual({ kind: 'gone' })
    const { id } = store.keepAsNew(R1)!
    server.fail('putImage')

    const result = await store.saveDraft(id)

    expect(result.kind === 'saved' && (await result.image)).toMatchObject({ kind: 'waiting' })
    expect(store.imageStatus(id)).toMatchObject({ mark: 'imageWaits', conflict: null })
  })

  it('has nothing to ask if both removed it', async () => {
    const { result } = await conflicting((s) => s.removeImage(R1), null)
    expect(result).toEqual({ kind: 'sent' })
  })

  it('waits if the network is gone before it knows what changed', async () => {
    const { store } = await openTab()
    server.setImage(R1, THEIRS)
    server.fail('get')
    const both = (s: Store) => {
      alsoText(s)
      choose()(s)
    }
    expect(await edit(store, both)).toMatchObject({ kind: 'waiting' })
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

    // Saved while the photo is still on its way, and the photo goes on.
    await store.startEdit(R1)
    store.cropImage(R1, CROP)
    const second = await store.saveDraft(R1)
    expect(store.imageStatus(R1)?.mark).toBe('sending')
    expect(store.shownImage(R1).image).toMatchObject(CROP)
    expect(server.signals[0]!.aborted).toBe(false)
    held.resolve()

    expect(second.kind === 'saved' && (await second.image)).toEqual({ kind: 'sent' })
    expect(server.log.map((l) => l.split(' ')[0])).toEqual(['put', 'crop'])
    expect(server.image()).toMatchObject(CROP)
  })

  describe('with a new crop waiting behind the upload', () => {
    async function withCropBehind() {
      const tab = await openTab()
      const first = await uploading(tab.store)
      await tab.store.startEdit(R1)
      tab.store.cropImage(R1, CROP)
      const saved = await tab.store.saveDraft(R1)
      if (saved.kind !== 'saved') throw new Error(saved.kind)
      return { ...tab, first: first.image, second: saved.image! }
    }

    it('cancels both', async () => {
      const { store, first, second } = await withCropBehind()
      store.cancelImage(R1)

      expect(server.signals[0]!.aborted).toBe(true)
      await first
      expect(await second).toEqual({ kind: 'canceled' })
      expect(store.imageStatus(R1)?.mark).toBe('imageWaits')
      expect(server.log).toHaveLength(1)
    })

    it.each<[string, (store: Store) => unknown]>([
      ['thrown away', (s) => s.discardImage(R1, seen(s))],
      ['deleted with the recipe', (s) => s.remove(R1)],
      ['replaced by another photo', (s) => edit(s, choose(2))],
      ['left by the user', (s) => s.reset()],
    ])('stops the upload when it is %s', async (_name, act) => {
      const { store } = await withCropBehind()
      await act(store)
      expect(server.signals[0]!.aborted).toBe(true)
    })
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

  it('brings a removed image back on top of what arrived meanwhile', async () => {
    const { store } = await openTab()
    const { held, image } = await uploading(store)
    await store.startEdit(R1)
    store.cropImage(R1, CROP)
    const undo = store.removeImageWithUndo(R1)!
    held.resolve()
    expect(await image).toEqual({ kind: 'sent' })

    undo()

    expect(store.draftImage(R1).image).toMatchObject(CROP)
    const result = await store.saveDraft(R1)
    expect(result.kind === 'saved' && (await result.image)).toEqual({ kind: 'sent' })
    // The photo is there already, so only its crop goes.
    expect(server.log.map((entry) => entry.split(' ')[0])).toEqual(['put', 'crop'])
    expect(server.image()).toMatchObject(CROP)
  })

  it('brings a new photo back after the removal before it arrived', async () => {
    const { store } = await openTab()
    const held = server.hold()
    await store.startEdit(R1)
    store.removeImage(R1)
    const saved = await store.saveDraft(R1)
    await store.startEdit(R1)
    store.chooseImage(R1, photo(1))
    const undo = store.removeImageWithUndo(R1)!
    held.resolve()
    expect(saved.kind === 'saved' && (await saved.image)).toEqual({ kind: 'sent' })

    undo()

    const result = await store.saveDraft(R1)
    expect(result.kind === 'saved' && (await result.image)).toEqual({ kind: 'sent' })
  })

  it('still asks if someone else added an image before the photo came back', async () => {
    server.setImage(R1, null)
    const { store } = await openTab()
    await store.fetch(R1)
    await store.startEdit(R1)
    store.chooseImage(R1, photo(1))
    const undo = store.removeImageWithUndo(R1)!
    server.setImage(R1, makeRecipeImage({ id: 'theirs' }))
    await store.fetch(R1)

    undo()

    const result = await store.saveDraft(R1)
    expect(result.kind === 'saved' && (await result.image)).toMatchObject({ kind: 'conflict' })
    expect(server.image()?.id).toBe('theirs')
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
    expect(server.signals[0]!.aborted).toBe(true)
    expect(store.shownImage(R1).image).toBeNull()
    expect(await data.readRecipeImages('u2')).toEqual([])
  })
})

describe('two tabs', () => {
  it('sends the photo of a draft the other tab went on writing', async () => {
    const { store: a } = await openTab()
    const { store: b } = await openTab()
    await a.startEdit(R1)
    await b.startEdit(R1)
    choose(7)(a)
    await flushPromises()
    alsoText(b)
    await flushPromises()

    const { store: reloaded } = await openTab()
    await reloaded.startEdit(R1)
    expect(bytes(reloaded.draftImage(R1))).toEqual([7, 1])
    expect(reloaded.draft(R1)).toMatchObject({ content: { title: 'Neu' } })
    const result = await reloaded.saveDraft(R1)

    expect(result.kind === 'saved' && (await result.image)).toEqual({ kind: 'sent' })
    expect(server.image()?.id).toBe(reloaded.get(R1)?.image?.id)
  })

  it('keeps the photo as a draft if the other tab saves without having shown it', async () => {
    const { store: a } = await openTab()
    const { store: b, data } = await openTab()
    await a.startEdit(R1)
    await b.startEdit(R1)
    choose(7)(a)
    await flushPromises()

    alsoText(b)
    expect(await b.saveDraft(R1)).toEqual({ kind: 'saved', recipe: b.get(R1) })

    expect(server.log).toEqual([])
    expect(b.draft(R1)).toMatchObject({ baseSeq: b.get(R1)!.serverSeq })
    expect(bytes(b.draftImage(R1))).toEqual([7, 1])
    expect((await data.readRecipeDrafts(ME))?.map((d) => d.id)).toEqual([R1])
    const result = await b.saveDraft(R1)
    expect(result.kind === 'saved' && (await result.image)).toEqual({ kind: 'sent' })
  })

  it('shows a photo whose draft the other tab threw away as a draft', async () => {
    const { store: a } = await openTab()
    const { store: b, data } = await openTab()
    await a.startEdit(R1)
    await b.startEdit(R1)
    alsoText(b)
    choose(7)(a)
    await flushPromises()
    b.discardDraft(R1)
    await flushPromises()
    expect(await data.readRecipeDrafts(ME)).toEqual([])

    const { store: reloaded } = await openTab()

    expect(reloaded.draft(R1)?.imageChange).toBeDefined()
    expect((await readUnsentData(data, ME)).drafts).toBe(1)
    reloaded.discardDraft(R1)
    await vi.waitFor(async () => expect(await stored(data)).toEqual([]))
  })

  it('leaving an unchanged editor does not throw the photo of the other tab away', async () => {
    const { store: a } = await openTab()
    const { store: b } = await openTab()
    await a.startEdit(R1)
    await b.startEdit(R1)
    choose(7)(a)
    await flushPromises()
    b.updateDraft(R1, contentOf(b.get(R1)!))

    expect(await b.discardDraftUnlessNewerStored(R1, () => true)).toBe(false)
    expect(bytes(b.draftImage(R1))).toEqual([7, 1])
  })

  it('reads what the other tab chose when the editor opens, and with a sync', async () => {
    const { store: a } = await openTab()
    const { store: b } = await openTab()
    const { store: c } = await openTab()
    await a.startEdit(R1)
    choose(7)(a)
    await flushPromises()

    await b.startEdit(R1)
    expect(bytes(b.draftImage(R1))).toEqual([7, 1])
    expect(b.draft(R1)?.imageChange).toBe(a.draft(R1)?.imageChange)
    await c.sync()
    expect(bytes(c.draftImage(R1))).toEqual([7, 1])
  })

  it('a sync leaves the photo of a new recipe that is not saved yet', async () => {
    const { store, data } = await openTab()
    const { id } = store.startNew()
    store.chooseImage(id, photo(7))
    await flushPromises()

    await store.sync()
    const { store: other } = await openTab()
    await other.sync()

    expect(bytes(store.draftImage(id))).toEqual([7, 1])
    expect(await stored(data)).toHaveLength(1)
  })

  it.each<[string, Partial<LocalData>]>([
    ['', {}],
    [' if it cannot read the recipes', { readRecipes: async () => null }],
  ])(
    'a sync leaves the photo of a new recipe the other tab saves meanwhile%s',
    async (_n, trouble) => {
      const data = createLocalData()
      const { store: b } = await openTab({ storage: { ...data, ...trouble } })
      const { store: a } = await openTab()
      const { id } = a.startNew()
      a.chooseImage(id, photo(7))
      await flushPromises()
      // Knows the photo from here on, but not the draft.
      await b.sync()
      expect(b.draft(id)).toBeNull()
      // The server answers without the recipe, then the other tab saves it.
      const answer = await server.service.collection()
      vi.spyOn(server.service, 'collection').mockImplementationOnce(async () => {
        server.fail('putImage')
        const saved = await a.saveDraft(id)
        expect(saved.kind === 'saved' && (await saved.image)).toMatchObject({ kind: 'waiting' })
        await flushPromises()
        return answer
      })

      await b.sync()
      await flushPromises()

      expect(await data.readRecipeDrafts(ME)).toEqual([])
      expect((await stored(data)).map((e) => e.id)).toEqual([id])
      expect(await a.sendImage(id)).toEqual({ kind: 'sent' })
    },
  )

  it('a sync cleans up the photo of a draft that is nowhere, with its recipe', async () => {
    const { store: b, data } = await openTab()
    const { store: a } = await openTab()
    await a.startEdit(R1)
    choose()(a)
    await flushPromises()
    // Closed before the draft was stored.
    await data.removeRecipeDraft(ME, R1)
    await b.sync()
    server.recipes.delete(R1)

    await b.sync()

    await vi.waitFor(async () => expect(await stored(data)).toEqual([]))
  })

  it('asks about a new crop of a photo the other tab has sent', async () => {
    const { store: a } = await openTab()
    const { store: b } = await openTab()
    await a.startEdit(R1)
    choose()(a)
    await flushPromises()
    await b.startEdit(R1)
    const saved = await b.saveDraft(R1)
    expect(saved.kind === 'saved' && (await saved.image)).toEqual({ kind: 'sent' })

    a.cropImage(R1, CROP)
    const result = await a.saveDraft(R1)

    expect(result.kind === 'saved' && (await result.image)).toMatchObject({
      kind: 'conflict',
      conflict: { mine: { change: 'crop' }, theirs: { change: 'crop' } },
    })
    expect(await a.takeMyImage(R1, seen(a))).toEqual({ kind: 'sent' })
    expect(server.image()).toMatchObject(CROP)
  })

  describe('an answer about an image the other tab has replaced', () => {
    const THEIRS = makeRecipeImage({ id: 'theirs' })

    // Photo 1 waits in both; then b saves photo 2, and a does not know yet.
    async function replaced({ conflict = false } = {}) {
      const { store: a } = await openTab()
      if (conflict) server.setImage(R1, THEIRS)
      else server.fail('putImage')
      await edit(a, choose(1))
      const before = seen(a)
      expect(before.conflict !== null).toBe(conflict)
      const { store: b, data } = await openTab()
      server.fail('putImage')
      await edit(b, choose(2))
      await flushPromises()
      return { a, b, data, before }
    }
    const waits = async (data: LocalData) => (await stored(data))[0]?.waiting

    it.each<[string, boolean, (a: Store, before: ImageStatus) => unknown]>([
      ['"Verwerfen"', false, (a, before) => a.discardImage(R1, before)],
      ['mine', true, (a, before) => a.takeMyImage(R1, before)],
      ['the other', true, (a, before) => a.takeOtherImage(R1, before)],
    ])('%s does nothing once this tab knows it', async (_name, conflict, act) => {
      const { a, data, before } = await replaced({ conflict })
      await a.startEdit(R1)
      expect(bytes(a.shownImage(R1))).toEqual([2, 1])
      server.log.length = 0

      await act(a, before)
      await flushPromises()

      expect(bytes(a.shownImage(R1))).toEqual([2, 1])
      expect(await waits(data)).toMatchObject({ kind: 'new', key: seen(a).key })
      expect(server.log).toEqual([])
    })

    it('"mine" asks about the new one before it replaces the one on the server', async () => {
      const { a, before } = await replaced({ conflict: true })

      expect(await a.takeMyImage(R1, before)).toMatchObject({ kind: 'conflict' })

      expect(bytes(a.shownImage(R1))).toEqual([2, 1])
      expect(server.image()).toEqual(THEIRS)
    })

    it('"the other" leaves the new one, and it is still asked about', async () => {
      const { a, b, before } = await replaced({ conflict: true })

      a.takeOtherImage(R1, before)
      await flushPromises()

      expect(await b.sendImage(R1)).toMatchObject({ kind: 'conflict' })
      expect(bytes(b.shownImage(R1))).toEqual([2, 1])
      expect(server.image()).toEqual(THEIRS)
    })
  })

  it('an answer does not count for an image of the server the user has not seen', async () => {
    const { store: a } = await openTab()
    server.setImage(R1, makeRecipeImage({ id: 'theirs' }))
    await edit(a, choose(1))
    const before = seen(a)
    // The other tab learns that it was changed once more.
    const { store: b } = await openTab()
    server.setImage(R1, null)
    expect(await b.takeMyImage(R1, seen(b))).toMatchObject({ kind: 'conflict' })
    await a.startEdit(R1)
    expect(seen(a).key).toBe(before.key)

    expect(await a.takeMyImage(R1, before)).toEqual({ kind: 'nothing' })
    a.takeOtherImage(R1, before)

    expect(seen(a).conflict?.theirs.change).toBe('removed')
    expect(server.image()).toBeNull()
  })

  it('the last one to save wins, also if the clock was set back', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 23, 12) })
    try {
      const { store: a } = await openTab()
      const { store: b, data } = await openTab()
      await a.startEdit(R1)
      server.fail('putImage')
      await edit(b, choose(1))

      vi.setSystemTime(Date.UTC(2026, 11, 23, 11))
      choose(2)(a)
      const mine = a.draftImage(R1).image!.id
      const saved = await a.saveDraft(R1)

      expect(saved.kind === 'saved' && (await saved.image)).toEqual({ kind: 'sent' })
      expect(server.image()?.id).toBe(mine)
      expect(await stored(data)).toEqual([])
    } finally {
      vi.useRealTimers()
    }
  })

  it('so does the last one to choose a photo for the draft', async () => {
    vi.useFakeTimers({ toFake: ['Date'], now: Date.UTC(2026, 11, 23, 12) })
    try {
      const { store: a } = await openTab()
      const { store: b, data } = await openTab()
      await a.startEdit(R1)
      await b.startEdit(R1)
      choose(1)(b)
      await flushPromises()

      vi.setSystemTime(Date.UTC(2026, 11, 23, 11))
      choose(2)(a)
      await flushPromises()

      expect((await stored(data))[0]?.draft?.key).toBe(a.draft(R1)?.imageChange)
    } finally {
      vi.useRealTimers()
    }
  })

  it('saving leaves a photo the other tab has chosen for the draft since', async () => {
    const { store: a } = await openTab()
    const { store: b } = await openTab()
    await a.startEdit(R1)
    choose(1)(a)
    await flushPromises()
    await b.startEdit(R1)
    choose(2)(b)
    await flushPromises()

    const saved = await a.saveDraft(R1)

    expect(saved.kind === 'saved' && (await saved.image)).toEqual({ kind: 'sent' })
    expect(server.image()?.id).not.toBe(b.draftImage(R1).image!.id)
    expect(bytes(a.draftImage(R1))).toEqual([2, 1])
    const { store: reloaded } = await openTab()
    expect(bytes(reloaded.draftImage(R1))).toEqual([2, 1])
  })

  it('a photo chosen while the device is being read stays', async () => {
    const { store: other, data } = await openTab()
    const held = deferred<void>()
    let holding = false
    let isRead = false
    const storage: LocalData = {
      ...data,
      async readRecipeImages(...args) {
        const read = await data.readRecipeImages(...args)
        if (holding) {
          isRead = true
          await held.promise
        }
        return read
      },
    }
    const { store } = await openTab({ storage })
    await store.startEdit(R1)
    holding = true
    const synced = store.sync()
    await vi.waitFor(() => expect(isRead).toBe(true))

    choose(7)(store)
    // Time enough to store it, if it did not wait for its turn.
    for (let i = 0; i < 20; i++) await flushPromises()
    holding = false
    held.resolve()
    await synced

    expect(bytes(store.draftImage(R1))).toEqual([7, 1])
    await other.startEdit(R1)
    expect(bytes(other.draftImage(R1))).toEqual([7, 1])
  })

  it('a photo that waited goes to a draft only the other tab has, when the recipe is gone', async () => {
    const { store: a } = await openTab()
    server.fail('putImage')
    await edit(a, choose(7))
    const { store: b } = await openTab()
    await a.startEdit(R1)
    alsoText(a)
    await flushPromises()
    server.recipes.delete(R1)

    await b.sync()

    // After a reload, with what the device has.
    const { store: reloaded } = await openTab()
    expect(await reloaded.saveDraft(R1)).toEqual({ kind: 'gone' })
    expect(bytes(reloaded.draftImage(reloaded.keepAsNew(R1)!.id))).toEqual([7, 1])
  })

  it('nor is it lost if this tab learns it by sending', async () => {
    const { store: a } = await openTab()
    server.fail('putImage')
    await edit(a, choose(7))
    const { store: b } = await openTab()
    await a.startEdit(R1)
    alsoText(a)
    await flushPromises()
    server.recipes.delete(R1)

    expect(await b.sendImage(R1)).toEqual({ kind: 'gone' })

    // After a reload, with what the device has.
    const { store: reloaded } = await openTab()
    expect(await reloaded.saveDraft(R1)).toEqual({ kind: 'gone' })
    expect(bytes(reloaded.draftImage(reloaded.keepAsNew(R1)!.id))).toEqual([7, 1])
  })

  it.each<[string, (store: Store) => Promise<unknown>]>([
    ['a sync', (s) => s.sync()],
    ['sending', (s) => s.sendImage(R1)],
    ['loading it', (s) => s.fetch(R1)],
  ])(
    '%s keeps the photo of a recipe that is gone if it cannot read the drafts',
    async (_n, act) => {
      const { store: a, data } = await openTab()
      server.fail('putImage')
      await edit(a, choose(7))
      await a.startEdit(R1)
      alsoText(a)
      await flushPromises()
      const storage: LocalData = { ...data, readRecipeDrafts: async () => null }
      const { store: b } = await openTab({ storage })
      server.recipes.delete(R1)

      await act(b)
      await flushPromises()

      expect((await stored(data))[0]?.draft?.kind).toBe('new')
    },
  )

  it('a sync that cannot read the drafts leaves their photos', async () => {
    const { store: a, data } = await openTab()
    const { id } = a.startNew()
    a.chooseImage(id, photo(7))
    await flushPromises()
    const storage: LocalData = { ...data, readRecipeDrafts: async () => null }
    const { store: b } = await openTab({ storage })

    await b.sync()
    await flushPromises()

    expect((await stored(data)).map((e) => e.id)).toEqual([id])
  })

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

describe('a copy of a recipe with an image', () => {
  const PICTURE: RecipeImage = makeRecipeImage({ id: 'p1', focusX: 0.4, zoom: 1.5 })
  const original = makeRecipe({
    id: '0190a8c4-0000-7000-8000-0000000000e2',
    author: { id: 'u2', displayName: 'Sophie', avatarUrl: null },
    title: 'Lasagne',
    image: PICTURE,
    imageSeq: 7,
  })
  const source = { recipeId: original.id, imageId: 'p1' }

  beforeEach(() => void server.originals.set('p1', PICTURE))

  async function startCopy(change: (store: Store, id: string) => void = () => {}) {
    const tab = await openTab()
    const { id } = tab.store.startCopy(original)
    change(tab.store, id)
    return { ...tab, id }
  }
  const save = async (store: Store, id: string) => {
    const result = await store.saveDraft(id)
    if (result.kind !== 'saved') throw new Error(result.kind)
    await result.image
    await flushPromises()
    return result
  }
  const sentCopies = () =>
    vi.mocked(server.service.create).mock.calls.map(([request]) => request.copyImage)

  it('shows it at once, also after a reload, and stores no file', async () => {
    const { store, data, id } = await startCopy()

    const shown = store.draftImage(id)
    expect(shown).toMatchObject({ image: { ...PICTURE, id: shown.key }, files: null, source })
    expect(shown.key).not.toBe('p1')
    // Nothing changed about it: it is no change of the image.
    expect(store.draft(id)?.imageChange).toBeUndefined()
    await flushPromises()

    const { store: reloaded } = await openTab()
    await reloaded.startEdit(id)
    expect(reloaded.draftImage(id)).toEqual(shown)
    expect(await stored(data)).toEqual([])
  })

  it('gets its own image when it is saved, with nothing more to send', async () => {
    const { store, id } = await startCopy()
    const { image } = store.draftImage(id)

    const result = await save(store, id)

    const { focusX, focusY, zoom } = PICTURE
    expect(sentCopies()).toEqual([{ id: image!.id, originalId: 'p1', focusX, focusY, zoom }])
    expect(result.imageMissing).toBeUndefined()
    expect(store.shownImage(id)).toEqual({ key: image!.id, image, files: null })
    expect(store.imageStatus(id)).toBeNull()
    expect(store.draft(id)).toBeNull()
    expect(server.log).toEqual([])
  })

  it('takes the crop chosen in the copy along', async () => {
    const { store, data, id } = await startCopy((s, copy) => void s.cropImage(copy, CROP))
    expect(store.draftImage(id)).toMatchObject({ image: CROP, files: null, source })

    await save(store, id)

    expect(server.image(id)).toMatchObject(CROP)
    expect(server.log).toEqual([])
    expect(store.imageStatus(id)).toBeNull()
    expect(await stored(data)).toEqual([])
  })

  it('comes without it if it was removed, unless that was undone', async () => {
    const { store, data, id } = await startCopy()
    const undo = store.removeImageWithUndo(id)!
    expect(store.draftImage(id)).toMatchObject({ image: null, files: null })
    undo()
    expect(store.draftImage(id)).toMatchObject({ image: { zoom: 1.5 }, source })
    store.removeImage(id)

    const result = await save(store, id)

    expect(sentCopies()).toEqual([undefined])
    // As the user wanted it: nothing is missing, nothing is to be sent.
    expect(result.imageMissing).toBeUndefined()
    expect(server.log).toEqual([])
    expect(await stored(data)).toEqual([])
  })

  it('uploads a photo chosen instead', async () => {
    const { store, id } = await startCopy((s, copy) => void s.chooseImage(copy, photo(3)))
    const { image } = store.draftImage(id)
    expect(store.draftImage(id).source).toBeUndefined()

    await save(store, id)

    expect(sentCopies()).toEqual([undefined])
    expect(server.log).toEqual([`put ${image!.id} @0`])
    expect(server.image(id)?.id).toBe(image!.id)
  })

  it.each([
    ['as it is', () => {}],
    ['cropped', (s: Store, copy: string) => void s.cropImage(copy, CROP)],
  ])('is saved without it if the server could not copy it, and says so (%s)', async (_, change) => {
    const { store, data, id } = await startCopy(change)
    server.originals.clear()

    const result = await save(store, id)

    expect(result.imageMissing).toBe(true)
    expect(store.shownImage(id).image).toBeNull()
    expect(store.imageStatus(id)).toBeNull()
    expect(server.log).toEqual([])
    expect(await stored(data)).toEqual([])
  })

  it('keeps the draft with its image offline', async () => {
    const { store, id } = await startCopy()
    const shown = store.draftImage(id)
    server.fail('create')

    await expect(store.saveDraft(id)).resolves.toEqual({ kind: 'offline' })

    expect(store.draftImage(id)).toEqual(shown)
    await save(store, id)
    expect(server.image(id)?.id).toBe(shown.key)
  })

  it('is not created for the next user if this one changes before it is sent', async () => {
    let user: string | null = ME
    const { store } = await openTab({ user: () => user })
    const { id } = store.startCopy(original)

    const saving = store.saveDraft(id)
    user = 'u2'
    store.reset()

    await expect(saving).resolves.toEqual({ kind: 'noDraft' })
    expect(server.service.create).not.toHaveBeenCalled()
  })

  describe('after an answer that was lost', () => {
    // The recipe is there with its image, but this device does not know.
    async function lost(first: (store: Store, id: string) => void = () => {}) {
      const tab = await startCopy(first)
      server.lose('create')
      await expect(tab.store.saveDraft(tab.id)).resolves.toEqual({ kind: 'offline' })
      return { ...tab, copied: server.image(tab.id)!, seq: server.seq(tab.id) }
    }

    it('is done with the next try', async () => {
      const { store, id, copied } = await lost()

      const result = await save(store, id)

      expect(result.imageMissing).toBeUndefined()
      expect(server.image(id)).toEqual(copied)
      expect(store.shownImage(id).image).toEqual(copied)
      expect(server.log).toEqual([])
    })

    it('is not told that the image is missing if it was removed on another device', async () => {
      const { store, id } = await lost()
      server.setImage(id, null)

      expect((await save(store, id)).imageMissing).toBeUndefined()
      expect(store.shownImage(id).image).toBeNull()
    })

    it('sends the crop chosen since, without a question', async () => {
      const { store, id, copied, seq } = await lost((s, copy) => void s.cropImage(copy, OTHER_CROP))
      store.cropImage(id, CROP)

      await save(store, id)

      expect(server.log).toEqual([`crop ${copied.id} @${seq}`])
      expect(server.image(id)).toEqual({ ...copied, ...CROP })
      expect(store.imageStatus(id)).toBeNull()
    })

    it('removes the image if it was removed here since', async () => {
      const { store, id, seq } = await lost()
      store.removeImage(id)

      await save(store, id)

      expect(server.log).toEqual([`remove @${seq}`])
      expect(server.image(id)).toBeNull()
      expect(store.imageStatus(id)).toBeNull()
    })

    it('replaces it with the photo chosen since', async () => {
      const { store, id, seq } = await lost()
      store.chooseImage(id, photo(4))
      const { image } = store.draftImage(id)

      await save(store, id)

      expect(server.log).toEqual([`put ${image!.id} @${seq}`])
      expect(server.image(id)?.id).toBe(image!.id)
    })

    // The same tab, or the app after a reload: then a sync has brought the
    // recipe before the user saves again.
    const reopen = {
      'in the same tab': async (store: Store, id: string) => {
        await store.startEdit(id)
        return store
      },
      'after a reload': async (_: Store, id: string) => {
        await flushPromises()
        const { store } = await openTab()
        await store.startEdit(id)
        return store
      },
      'after a reload and a sync': async (_: Store, id: string) => {
        await flushPromises()
        const { store } = await openTab()
        await store.sync()
        await store.startEdit(id)
        return store
      },
    }
    const ways = Object.entries(reopen)
    const cropped = (s: Store, copy: string) => void s.cropImage(copy, CROP)
    const inEditor = (store: Store, id: string) => store.draftImage(id).image

    describe.each(ways)('%s', (_, again) => {
      it('sends the crop of the original if the one sent was reset since', async () => {
        const first = await lost(cropped)
        const { id, data, copied, seq } = first
        first.store.cropImage(id, PICTURE)
        const store = await again(first.store, id)
        expect(inEditor(store, id)).toEqual({ ...PICTURE, id: copied.id })

        await save(store, id)

        expect(server.log).toEqual([`crop ${copied.id} @${seq}`])
        expect(server.image(id)).toEqual({ ...PICTURE, id: copied.id })
        expect(store.shownImage(id).image).toEqual({ ...PICTURE, id: copied.id })
        expect(store.imageStatus(id)).toBeNull()
        expect(await stored(data)).toEqual([])
      })

      it('leaves a newer crop of another device if nothing was changed here since', async () => {
        const { id, data, copied, ...first } = await lost(cropped)
        const theirs = { ...copied, ...OTHER_CROP }
        server.setImage(id, theirs)
        const store = await again(first.store, id)

        await save(store, id)

        expect(server.log).toEqual([])
        expect(server.image(id)).toEqual(theirs)
        expect(store.shownImage(id).image).toEqual(theirs)
        expect(store.imageStatus(id)).toBeNull()
        expect(await stored(data)).toEqual([])
      })

      it.each([
        ['another one', OTHER_CROP],
        // The version the copy started from: still a change made there.
        ['the one of the original', PICTURE],
      ])('asks if both chose a crop since, there %s', async (_there, crop) => {
        const { id, copied, ...first } = await lost(cropped)
        const { focusX, focusY, zoom } = crop
        const theirs = { ...copied, focusX, focusY, zoom }
        server.setImage(id, theirs)
        first.store.cropImage(id, { ...CROP, zoom: 3 })
        const store = await again(first.store, id)

        await save(store, id)

        expect(server.image(id)).toEqual(theirs)
        expect(store.imageStatus(id)?.conflict).toMatchObject({
          mine: { change: 'crop', picture: { image: { zoom: 3 } } },
          theirs: { change: 'crop', picture: { image: theirs } },
        })
        await store.takeMyImage(id, store.imageStatus(id)!)
        expect(server.image(id)).toEqual({ ...copied, ...CROP, zoom: 3 })
      })

      it('asks before it removes an image cropped on another device since', async () => {
        const { id, copied, ...first } = await lost()
        const theirs = { ...copied, ...OTHER_CROP }
        server.setImage(id, theirs)
        first.store.removeImage(id)
        const store = await again(first.store, id)

        await save(store, id)

        expect(server.image(id)).toEqual(theirs)
        expect(store.imageStatus(id)?.conflict?.mine.change).toBe('removed')
      })
    })

    it('sends the first crop again if only a later try arrived', async () => {
      const { store, id } = await startCopy(cropped)
      server.fail('create')
      await expect(store.saveDraft(id)).resolves.toEqual({ kind: 'offline' })
      store.cropImage(id, OTHER_CROP)
      server.lose('create')
      await expect(store.saveDraft(id)).resolves.toEqual({ kind: 'offline' })
      expect(server.image(id)).toMatchObject(OTHER_CROP)
      store.cropImage(id, CROP)

      await save(store, id)

      expect(server.image(id)).toMatchObject(CROP)
    })

    it('knows a try of another tab', async () => {
      const { store, id } = await startCopy()
      await flushPromises()
      const { store: other } = await openTab()
      other.cropImage(id, CROP)
      server.lose('create')
      await expect(other.saveDraft(id)).resolves.toEqual({ kind: 'offline' })
      store.cropImage(id, OTHER_CROP)

      await save(store, id)

      expect(server.image(id)).toMatchObject(OTHER_CROP)
      expect(store.imageStatus(id)).toBeNull()
    })

    it('sends the crop chosen in a tab after another one has saved the copy', async () => {
      const { store, id, copied } = await lost(cropped)
      await flushPromises()
      const { store: other } = await openTab()
      await other.startEdit(id)
      other.cropImage(id, OTHER_CROP)
      await flushPromises()
      await save(store, id)
      expect(server.image(id)).toEqual(copied)

      await save(other, id)

      expect(server.image(id)).toEqual({ ...copied, ...OTHER_CROP })
      expect(other.imageStatus(id)).toBeNull()
    })

    it('sends the crop chosen in a tab that does not know another one has the recipe', async () => {
      const { store, id, copied } = await lost(cropped)
      await flushPromises()
      const { store: other } = await openTab()
      await other.sync()
      store.cropImage(id, OTHER_CROP)

      await save(store, id)

      expect(server.image(id)).toEqual({ ...copied, ...OTHER_CROP })
      expect(store.imageStatus(id)).toBeNull()
    })

    it('still saves a draft from before the tries were noted', async () => {
      const { store, data, id, copied } = await lost(cropped)
      await data.updateRecipeImage(ME, id, (entry) => entry && { ...entry, attempts: [] })
      await flushPromises()
      const { store: reloaded } = await openTab()
      await reloaded.startEdit(id)
      expect(inEditor(reloaded, id)).toEqual(copied)
      expect(store.draft(id)).not.toBeNull()

      await save(reloaded, id)

      expect(server.image(id)).toEqual(copied)
      expect(reloaded.imageStatus(id)).toBeNull()
    })

    // #589 takes a text from elsewhere over without a question, but only into
    // a draft based on a version. This one is on none: it asks about the text.
    describe('and the text was changed elsewhere since', () => {
      async function textElsewhere(first?: (store: Store, id: string) => void) {
        const tab = await lost(first)
        const now = server.recipes.get(tab.id)!
        const updatedAt = new Date(Date.parse(now.createdAt) + 60_000).toISOString()
        const theirs = { ...now, title: 'Anderswo', updatedAt, serverSeq: now.serverSeq + 1 }
        server.recipes.set(tab.id, theirs)
        return { ...tab, theirs }
      }
      async function conflicting(store: Store, id: string) {
        const result = await store.saveDraft(id)
        if (result.kind !== 'conflict') throw new Error(result.kind)
        return result.current
      }
      async function overwrite(store: Store, id: string, overwritten: number) {
        const result = await store.saveDraft(id, { overwrite: overwritten })
        if (result.kind !== 'saved') throw new Error(result.kind)
        const image = await result.image
        await flushPromises()
        return image
      }

      it('asks about the text, and keeps the image chosen here in the draft', async () => {
        const { store, id, copied } = await textElsewhere(cropped)
        store.cropImage(id, PICTURE)

        expect(await conflicting(store, id)).toMatchObject({ title: 'Anderswo', image: copied })

        expect(inEditor(store, id)).toEqual({ ...PICTURE, id: copied.id })
        expect(server.log).toEqual([])
      })

      it('sends the crop reset here with "Überschreiben"', async () => {
        const { store, data, id, copied, seq } = await textElsewhere(cropped)
        store.cropImage(id, PICTURE)
        const { serverSeq } = await conflicting(store, id)

        expect(await overwrite(store, id, serverSeq)).toEqual({ kind: 'sent' })

        expect(server.recipes.get(id)?.title).toBe('Lasagne')
        expect(server.log).toEqual([`crop ${copied.id} @${seq}`])
        expect(server.image(id)).toEqual({ ...PICTURE, id: copied.id })
        expect(await stored(data)).toEqual([])
      })

      it('removes the image with "Überschreiben" without a second question', async () => {
        const { store, id } = await textElsewhere(cropped)
        store.removeImage(id)
        const { serverSeq } = await conflicting(store, id)

        expect(await overwrite(store, id, serverSeq)).toEqual({ kind: 'sent' })
        expect(server.image(id)).toBeNull()
      })

      it('leaves a newer crop from there with "Überschreiben"', async () => {
        const { store, id, copied } = await textElsewhere(cropped)
        const theirs = { ...copied, ...OTHER_CROP }
        server.setImage(id, theirs)
        const { serverSeq } = await conflicting(store, id)

        expect(await overwrite(store, id, serverSeq)).toBeUndefined()
        expect(server.image(id)).toEqual(theirs)
        expect(store.imageStatus(id)).toBeNull()
      })

      it('has text and image from there with "Neu laden"', async () => {
        const { store, id, copied } = await textElsewhere(cropped)
        store.cropImage(id, PICTURE)
        await conflicting(store, id)

        store.discardDraft(id)
        const fresh = (await store.startEdit(id))!

        expect(fresh.content.title).toBe('Anderswo')
        expect(fresh.imageChange).toBeUndefined()
        expect(inEditor(store, id)).toEqual(copied)
      })
    })

    it('goes on from the server once a sync has brought the recipe', async () => {
      const { store, id, copied } = await lost()
      await store.sync()
      await flushPromises()
      expect(store.draftImage(id)).toMatchObject({ image: copied })
      expect(store.draftImage(id).source).toBeUndefined()

      await save(store, id)
      expect(server.image(id)).toEqual(copied)
    })
  })

  it('deleted elsewhere right after it was created, it can be saved again as it was', async () => {
    const { store, id } = await startCopy((s, copy) => void s.cropImage(copy, CROP))
    server.fail('create', apiError('RECIPE_NOT_FOUND', 404))
    await expect(store.saveDraft(id)).resolves.toEqual({ kind: 'gone' })

    const renamed = store.keepAsNew(id)!
    expect(store.draftImage(renamed.id)).toMatchObject({ image: CROP, source })
    await save(store, renamed.id)

    expect(server.image(renamed.id)).toMatchObject(CROP)
  })

  it('once saved, its image is its own: deleted elsewhere, it is gone', async () => {
    const { store, id } = await startCopy()
    await save(store, id)
    await store.startEdit(id)
    server.recipes.delete(id)
    store.updateDraft(id, { ...contentOf(store.get(id)!), title: 'Neu' })
    vi.mocked(server.service.replace).mockRejectedValueOnce(apiError('RECIPE_NOT_FOUND', 404))
    await expect(store.saveDraft(id)).resolves.toEqual({ kind: 'gone' })

    const renamed = store.keepAsNew(id)!
    expect(store.draftImage(renamed.id).image).toBeNull()
  })

  it('is also its own if the draft stayed, because another tab went on writing', async () => {
    const { store, id } = await startCopy()
    await flushPromises()
    const { store: other } = await openTab()
    const { content } = (await other.startEdit(id))!
    await vi.waitFor(() => {
      expect(Date.now()).toBeGreaterThan(Date.parse(store.draft(id)!.updatedAt))
    })
    other.updateDraft(id, { ...content, title: 'Im anderen Tab' })
    await flushPromises()
    await save(store, id)
    // The draft of the other tab, now based on the saved version.
    expect(store.draft(id)).toMatchObject({ content: { title: 'Im anderen Tab' } })
    expect(store.draft(id)!.baseSeq).not.toBeNull()
    server.recipes.delete(id)
    await expect(store.saveDraft(id)).resolves.toEqual({ kind: 'gone' })

    const renamed = store.keepAsNew(id)!
    expect(store.draftImage(renamed.id).image).toBeNull()
  })
})

describe('onImageResult', () => {
  it('tells once how sending ended, whoever asked for it', async () => {
    const { store } = await openTab()
    const heard = vi.fn()
    const stop = store.onImageResult(heard)
    server.fail('putImage')
    await edit(store, choose())
    // The status is up to date by then: a page can go by both.
    heard.mockImplementationOnce(() => expect(store.imageStatus(R1)).toBeNull())
    const again = store.sendImage(R1)
    void store.sendImage(R1)
    await again
    await flushPromises()

    expect(heard.mock.calls).toEqual([
      [R1, { kind: 'waiting', code: ERROR_CODE_NETWORK, retryAfterSeconds: undefined }],
      [R1, { kind: 'sent' }],
    ])

    stop()
    await edit(store, choose(2))
    await flushPromises()
    expect(heard).toHaveBeenCalledTimes(2)
  })

  it('stays quiet once another user is there, and with nothing to send', async () => {
    const { store } = await openTab()
    const heard = vi.fn()
    store.onImageResult(heard)
    await store.sendImage(R1)
    const { held, image } = await uploading(store)

    store.reset()
    held.resolve()
    await image
    await flushPromises()

    expect(heard).not.toHaveBeenCalled()
  })
})
