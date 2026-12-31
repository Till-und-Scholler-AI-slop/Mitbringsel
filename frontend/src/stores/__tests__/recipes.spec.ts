import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia } from 'pinia'
import { ref } from 'vue'

import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import type { RecipesService } from '@/services/api/recipes'
import { contentOf, emptyRecipeContent, type RecipeDraft } from '@/services/recipeContent'
import { createLocalData, LOCAL_DATA_DB_NAME, type LocalData } from '@/services/storage/localData'
import { COLLECTION_MAX_AGE_MS, defineRecipesStore } from '@/stores/recipes'
import { makeRecipe, makeRecipeImage, makeUser } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import { createFakeStores } from '@/test/stores'
import type { Recipe, RecipeContent, RecipeSummary } from '@/types/api'

const ME = 'u1'
const R1 = '0190a8c4-0000-7000-8000-0000000000e1'
const R2 = '0190a8c4-0000-7000-8000-0000000000e2'
const UUIDV7 = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

function recipe(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({
    id: R1,
    author: { id: ME, displayName: 'Lena', avatarUrl: null },
    ...overrides,
  })
}

function summary(r: Recipe, relations: RecipeSummary['relations'] = ['mine']): RecipeSummary {
  return {
    id: r.id,
    serverSeq: r.serverSeq,
    relations,
    author: r.author,
    visibility: r.visibility,
    title: r.title,
    servings: r.servings,
    durationMinutes: r.durationMinutes,
    course: r.course,
    diets: r.diets,
    difficulty: r.difficulty,
    seasons: r.seasons,
    cuisine: r.cuisine,
    ingredientNames: r.ingredients.map((i) => i.name),
    saved: r.saved,
    savedAt: null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    image: r.image,
    imageSeq: r.imageSeq,
  }
}

function content(title: string): RecipeContent {
  return { ...emptyRecipeContent(), title }
}

function storedDraft(overrides: Partial<RecipeDraft> = {}): RecipeDraft {
  return {
    id: R1,
    baseSeq: 1,
    content: content('Pfannkuchen vom Handy'),
    editor: null,
    createdAt: '2026-01-02T10:00:00Z',
    updatedAt: '2026-01-02T10:00:00Z',
    ...overrides,
  }
}

// The server's answer to content: a recipe as it would store it.
function stored(id: string, c: RecipeContent, serverSeq: number): Recipe {
  return recipe({ id, title: c.title, servings: c.servings, visibility: c.visibility, serverSeq })
}

const offline = () => new ApiError(ERROR_CODE_NETWORK)
const apiError = (code: string, status: number) => new ApiError(code, status)

function setup(userId: string | null | (() => string | null) = ME) {
  return createFakeStores({ userId })
}

afterEach(() => {
  vi.useRealTimers()
})

describe('recipes store', () => {
  // The stored database opened only after the store had read it (#489).
  describe('when the storage opens late', () => {
    function setupLate(userId?: () => string | null) {
      const context = setup(userId)
      const { storage } = context
      // What the device holds: nothing can be read or written before.
      const device = new Map<string, RecipeDraft>()
      return {
        ...context,
        device,
        async openLate() {
          storage.readRecipeDrafts.mockImplementation(async () => [...device.values()])
          storage.writeRecipeDraft.mockImplementation(async (_userId, draft) => {
            device.set(draft.id, JSON.parse(JSON.stringify(draft)))
          })
          storage.removeRecipeDraft.mockImplementation(async (_userId, id) => {
            device.delete(id)
          })
          for (const [listener] of storage.onOpenedLate.mock.calls) listener()
          await flushPromises()
        },
      }
    }

    it('stores the drafts written meanwhile, but not an untouched one', async () => {
      const { stores, device, openLate } = setupLate()
      await stores.recipes.loadLocal()
      const { id } = stores.recipes.startNew()
      stores.recipes.updateDraft(id, content('Pfannkuchen'))
      stores.recipes.startNew()
      await flushPromises()

      await openLate()

      expect([...device.keys()]).toEqual([id])
      expect(device.get(id)?.content.title).toBe('Pfannkuchen')
    })

    it('shows the drafts of the device', async () => {
      const { stores, device, openLate } = setupLate()
      device.set(R1, storedDraft())
      await stores.recipes.loadLocal()
      expect(stores.recipes.draft(R1)).toBeNull()

      await openLate()

      expect(stores.recipes.draft(R1)).toEqual(storedDraft())
    })

    it('keeps the newer one of two drafts of a recipe', async () => {
      const { stores, device, openLate } = setupLate()
      stores.recipes.recipes[R1] = recipe()
      await stores.recipes.startEdit(R1)
      stores.recipes.updateDraft(R1, content('Newer here'))
      device.set(R1, storedDraft())

      await openLate()

      expect(stores.recipes.draft(R1)?.content.title).toBe('Newer here')
      expect(device.get(R1)?.content.title).toBe('Newer here')
    })

    it('does not lose a draft of the device to an editor opened without a change', async () => {
      const { stores, device, openLate } = setupLate()
      stores.recipes.recipes[R1] = recipe()
      await stores.recipes.startEdit(R1)
      device.set(R1, storedDraft())

      await openLate()

      expect(stores.recipes.draft(R1)).toEqual(storedDraft())
      expect(device.get(R1)).toEqual(storedDraft())
    })

    // The editor holds the draft it shows (useRecipeDraft).
    describe('under an open editor', () => {
      const v5 = recipe({ serverSeq: 5 })

      async function openEditor() {
        const context = setupLate()
        const { recipes } = context.stores
        recipes.recipes[R1] = v5
        await recipes.startEdit(R1)
        const release = recipes.holdDraft(R1)
        return { ...context, recipes, release }
      }

      it('saves on the version the editor shows', async () => {
        const { recipes, services, device, openLate } = await openEditor()
        device.set(R1, storedDraft({ baseSeq: 1 }))
        await openLate()

        recipes.updateDraft(R1, content('Waffeln'))
        await flushPromises()
        expect(device.get(R1)).toMatchObject({ baseSeq: 5, content: { title: 'Waffeln' } })
        services.recipes.replace.mockResolvedValue(stored(R1, content('Waffeln'), 6))
        await recipes.saveDraft(R1)

        expect(services.recipes.replace).toHaveBeenCalledWith(R1, 5, content('Waffeln'))
      })

      it('does not take the version of a newer draft for a changed one either', async () => {
        const { recipes, device, openLate } = await openEditor()
        recipes.updateDraft(R1, content('Waffeln'))
        await flushPromises()
        const other = storedDraft({ baseSeq: 7, updatedAt: '2099-01-01T00:00:00Z' })
        device.set(R1, other)

        await openLate()

        expect(recipes.draft(R1)).toMatchObject({ baseSeq: 5, content: { title: 'Waffeln' } })
        expect(device.get(R1)).toEqual(other)
      })

      it('keeps the draft of the device if the editor is left without a change, and shows it', async () => {
        const { recipes, release, device, openLate } = await openEditor()
        device.set(R1, storedDraft())
        await openLate()

        await expect(recipes.discardDraftUnlessNewerStored(R1, () => true)).resolves.toBe(false)
        release()
        await flushPromises()

        expect(device.get(R1)).toEqual(storedDraft())
        expect(recipes.draft(R1)).toEqual(storedDraft())
      })
    })

    it('does not show the drafts to another user who signed in while they were read', async () => {
      const userId = ref<string | null>(ME)
      const { stores, storage } = setupLate(() => userId.value)
      await stores.recipes.loadLocal()
      const read = deferred<RecipeDraft[] | null>()
      storage.readRecipeDrafts.mockReturnValueOnce(read.promise)

      for (const [listener] of storage.onOpenedLate.mock.calls) listener()
      userId.value = 'u2'
      await flushPromises()
      read.resolve([storedDraft()])
      await flushPromises()

      expect(stores.recipes.draft(R1)).toBeNull()
    })

    it('does not remove a draft of the device for one thrown away here meanwhile', async () => {
      const { stores, device, openLate } = setupLate()
      stores.recipes.recipes[R1] = recipe()
      await stores.recipes.startEdit(R1)
      stores.recipes.updateDraft(R1, content('Thrown away'))
      stores.recipes.discardDraft(R1)
      await flushPromises()
      device.set(R1, storedDraft())

      await openLate()

      expect(stores.recipes.draft(R1)).toEqual(storedDraft())
      expect(device.get(R1)).toEqual(storedDraft())
    })
  })

  describe('new recipe', () => {
    it('starts a draft with a UUIDv7, empty content and no baseSeq', () => {
      const { stores, storage } = setup()

      const draft = stores.recipes.startNew()

      expect(draft.id).toMatch(UUIDV7)
      expect(draft).toMatchObject({ baseSeq: null, content: emptyRecipeContent(), editor: null })
      expect(stores.recipes.draft(draft.id)).toEqual(draft)
      expect(stores.recipes.mine).toEqual([{ id: draft.id, recipe: null, draft }])
      // Stored with its first change only.
      expect(storage.writeRecipeDraft).not.toHaveBeenCalled()
    })

    it('stores a draft on this device when it changes, as a copy', async () => {
      const { stores, storage } = setup()
      const { id } = stores.recipes.startNew()
      const changed = content('Pfannkuchen')

      stores.recipes.updateDraft(id, changed, { step: 2 })
      changed.title = 'changed afterwards'
      await flushPromises()

      expect(stores.recipes.draft(id)).toMatchObject({
        content: content('Pfannkuchen'),
        editor: { step: 2 },
      })
      expect(storage.writeRecipeDraft).toHaveBeenCalledWith(
        ME,
        expect.objectContaining({ id, content: content('Pfannkuchen'), editor: { step: 2 } }),
      )
    })

    it('keeps the editor state when an update leaves it out', () => {
      const { stores } = setup()
      const { id } = stores.recipes.startNew()

      stores.recipes.updateDraft(id, content('A'), { step: 3 })
      stores.recipes.updateDraft(id, content('B'))

      expect(stores.recipes.draft(id)).toMatchObject({ content: content('B'), editor: { step: 3 } })
    })

    it('ignores an update of an unknown draft', async () => {
      const { stores, storage } = setup()

      stores.recipes.updateDraft(R1, content('Late'))
      await flushPromises()

      expect(stores.recipes.draft(R1)).toBeNull()
      expect(storage.writeRecipeDraft).not.toHaveBeenCalled()
    })

    it('creates the recipe with the draft ID, then holds it and drops the draft', async () => {
      const { stores, services, storage } = setup()
      const { id } = stores.recipes.startNew()
      stores.recipes.updateDraft(id, content('Pfannkuchen'))
      const answer = stored(id, content('Pfannkuchen'), 5)
      services.recipes.create.mockResolvedValueOnce(answer)

      await expect(stores.recipes.saveDraft(id)).resolves.toEqual({ kind: 'saved', recipe: answer })
      await flushPromises()

      expect(services.recipes.create).toHaveBeenCalledWith({ id, recipe: content('Pfannkuchen') })
      expect(stores.recipes.get(id)).toEqual(answer)
      expect(stores.recipes.draft(id)).toBeNull()
      expect(storage.writeRecipes).toHaveBeenLastCalledWith(ME, [answer], [])
      expect(storage.removeRecipeDraft).toHaveBeenLastCalledWith(ME, id)
    })

    it('sends one request for a double tap', async () => {
      const { stores, services } = setup()
      const { id } = stores.recipes.startNew()
      stores.recipes.updateDraft(id, content('Pfannkuchen'))
      const answer = deferred<Recipe>()
      services.recipes.create.mockReturnValueOnce(answer.promise)

      const first = stores.recipes.saveDraft(id)
      const second = stores.recipes.saveDraft(id)
      answer.resolve(stored(id, content('Pfannkuchen'), 5))

      expect(await second).toEqual(await first)
      expect(services.recipes.create).toHaveBeenCalledTimes(1)
    })

    it('replaces the stored recipe when a repeated create answers older content', async () => {
      // The first try arrived, its answer got lost, then the user wrote on.
      const { stores, services } = setup()
      const { id } = stores.recipes.startNew()
      stores.recipes.updateDraft(id, content('Pfannkuchen mit Zucker'))
      services.recipes.create.mockResolvedValueOnce(stored(id, content('Pfannkuchen'), 5))
      const replaced = stored(id, content('Pfannkuchen mit Zucker'), 6)
      services.recipes.replace.mockResolvedValueOnce(replaced)

      await expect(stores.recipes.saveDraft(id)).resolves.toEqual({
        kind: 'saved',
        recipe: replaced,
      })

      expect(services.recipes.replace).toHaveBeenCalledWith(
        id,
        5,
        content('Pfannkuchen mit Zucker'),
      )
      expect(stores.recipes.get(id)).toEqual(replaced)
    })

    it('is a conflict when a repeated create answers a version changed since', async () => {
      // The first try arrived, its answer got lost; another device changed
      // the recipe since. Replacing it blindly would lose that change.
      const { stores, services } = setup()
      const { id } = stores.recipes.startNew()
      stores.recipes.updateDraft(id, content('Pfannkuchen'))
      const current = {
        ...stored(id, content('Pfannkuchen vom Laptop'), 7),
        updatedAt: '2026-01-03T10:00:00Z',
      }
      services.recipes.create.mockResolvedValueOnce(current)

      await expect(stores.recipes.saveDraft(id)).resolves.toEqual({ kind: 'conflict', current })

      expect(services.recipes.replace).not.toHaveBeenCalled()
      expect(stores.recipes.get(id)).toEqual(current)
      expect(stores.recipes.draft(id)).toMatchObject({
        baseSeq: null,
        content: content('Pfannkuchen'),
      })

      // Keeping the own version replaces the one the user saw.
      const answer = stored(id, content('Pfannkuchen'), 8)
      services.recipes.replace.mockResolvedValueOnce(answer)
      await expect(stores.recipes.saveDraft(id, { overwrite: 7 })).resolves.toEqual({
        kind: 'saved',
        recipe: answer,
      })
      expect(services.recipes.replace).toHaveBeenCalledWith(id, 7, content('Pfannkuchen'))
    })

    it('keeps a draft that changed while it was saved, based on the saved version', async () => {
      const { stores, services, storage } = setup()
      const { id } = stores.recipes.startNew()
      stores.recipes.updateDraft(id, content('Pfannkuchen'))
      const answer = deferred<Recipe>()
      services.recipes.create.mockReturnValueOnce(answer.promise)

      const saving = stores.recipes.saveDraft(id)
      stores.recipes.updateDraft(id, content('Pfannkuchen mit Zucker'))
      answer.resolve(stored(id, content('Pfannkuchen'), 5))
      await saving
      await flushPromises()

      expect(stores.recipes.draft(id)).toMatchObject({
        baseSeq: 5,
        content: content('Pfannkuchen mit Zucker'),
      })
      expect(storage.writeRecipeDraft).toHaveBeenLastCalledWith(
        ME,
        expect.objectContaining({ id, baseSeq: 5 }),
      )
    })
  })

  describe('copy', () => {
    const original = recipe({
      id: R2,
      author: { id: 'u2', displayName: 'Sophie', avatarUrl: null },
      title: 'Lasagne',
      servings: 6,
      visibility: 'households',
      diets: ['vegetarian'],
      steps: ['Schichten.'],
    })

    it('starts a private draft with the content, stored on the device at once', async () => {
      const { stores, services, storage } = setup()

      const copy = stores.recipes.startCopy(original)
      await flushPromises()

      expect(copy.id).toMatch(UUIDV7)
      expect(copy).toMatchObject({
        baseSeq: null,
        copiedFromId: R2,
        content: { ...contentOf(original), visibility: 'private' },
        editor: null,
      })
      expect(storage.writeRecipeDraft.mock.calls).toEqual([[ME, copy]])
      expect(stores.recipes.mine).toEqual([{ id: copy.id, recipe: null, draft: copy }])
      expect(services.recipes.create).not.toHaveBeenCalled()
    })

    // Written out, not contentOf(): that is what this checks. Required, so a
    // new field of the contract fails the type check until it is here.
    it('takes over every field of the original but its visibility', () => {
      const { stores } = setup()

      const copy = stores.recipes.startCopy(
        recipe({
          id: R2,
          author: { id: 'u2', displayName: 'Sophie', avatarUrl: null },
          visibility: 'households',
          title: 'Lasagne',
          description: 'Von Oma.',
          servings: 6,
          durationMinutes: 90,
          sourceUrl: 'https://example.com/lasagne',
          course: 'main',
          diets: ['vegetarian', 'lactoseFree'],
          difficulty: 'medium',
          seasons: ['autumn', 'winter'],
          cuisine: 'italian',
          ingredients: [
            {
              name: 'Mehl',
              quantity: 50,
              unit: 'g',
              note: 'gesiebt',
              optional: true,
              section: 'Soße',
              step: 2,
            },
            {
              name: 'Salz',
              quantity: null,
              unit: null,
              note: null,
              optional: false,
              section: null,
              step: null,
            },
          ],
          steps: ['Ofen vorheizen.', 'Soße kochen.'],
        }),
      )

      const expected: Required<RecipeContent> = {
        visibility: 'private',
        title: 'Lasagne',
        description: 'Von Oma.',
        servings: 6,
        durationMinutes: 90,
        sourceUrl: 'https://example.com/lasagne',
        course: 'main',
        diets: ['vegetarian', 'lactoseFree'],
        difficulty: 'medium',
        seasons: ['autumn', 'winter'],
        cuisine: 'italian',
        ingredients: [
          {
            name: 'Mehl',
            quantity: 50,
            unit: 'g',
            note: 'gesiebt',
            optional: true,
            section: 'Soße',
            step: 2,
          },
          {
            name: 'Salz',
            quantity: null,
            unit: null,
            note: null,
            optional: false,
            section: null,
            step: null,
          },
        ],
        steps: ['Ofen vorheizen.', 'Soße kochen.'],
      }
      expect(copy.content).toEqual(expected)
    })

    it('starts another copy each time, beside the draft of a new recipe', () => {
      const { stores } = setup()
      const { id } = stores.recipes.startNew()
      stores.recipes.updateDraft(id, content('Pfannkuchen'))

      const first = stores.recipes.startCopy(original)
      stores.recipes.updateDraft(first.id, content('Lasagne mit Spinat'))
      const second = stores.recipes.startCopy(original)

      expect(new Set([id, first.id, second.id]).size).toBe(3)
      expect(stores.recipes.draft(id)?.content.title).toBe('Pfannkuchen')
      expect(stores.recipes.draft(first.id)?.content.title).toBe('Lasagne mit Spinat')
      expect(stores.recipes.draft(second.id)?.content.title).toBe('Lasagne')
    })

    it('names the original when it is created, also again after a failure', async () => {
      const { stores, services } = setup()
      const { id } = stores.recipes.startCopy(original)
      stores.recipes.updateDraft(id, content('Lasagne mit Spinat'))
      const request = { id, copiedFromId: R2, recipe: content('Lasagne mit Spinat') }
      services.recipes.create.mockRejectedValueOnce(offline())

      await expect(stores.recipes.saveDraft(id)).resolves.toEqual({ kind: 'offline' })
      expect(stores.recipes.draft(id)?.copiedFromId).toBe(R2)

      const answer = stored(id, content('Lasagne mit Spinat'), 5)
      services.recipes.create.mockResolvedValueOnce(answer)
      await expect(stores.recipes.saveDraft(id)).resolves.toEqual({ kind: 'saved', recipe: answer })
      expect(services.recipes.create.mock.calls).toEqual([[request], [request]])
    })

    it('is thrown away like any draft, here and on the device', async () => {
      const { stores, storage } = setup()
      const { id } = stores.recipes.startCopy(original)

      stores.recipes.discardDraft(id)
      await flushPromises()

      expect(stores.recipes.mine).toEqual([])
      expect(storage.removeRecipeDraft).toHaveBeenLastCalledWith(ME, id)
    })

    it('goes with the user', async () => {
      const userId = ref<string | null>(ME)
      const { stores, storage } = setup(() => userId.value)
      stores.recipes.startCopy(original)

      userId.value = 'u2'
      await flushPromises()

      expect(stores.recipes.mine).toEqual([])
      expect(storage.writeRecipeDraft).not.toHaveBeenCalledWith('u2', expect.anything())
    })

    it('keeps its origin when a saved copy deleted elsewhere is created again', async () => {
      const { stores, services, storage } = setup()
      storage.readRecipes.mockResolvedValue([
        recipe({ copiedFrom: { recipeId: R2, authorName: 'Sophie' } }),
      ])
      await stores.recipes.startEdit(R1)

      const renamed = stores.recipes.keepAsNew(R1)!
      services.recipes.create.mockResolvedValueOnce(stored(renamed.id, renamed.content, 5))
      await stores.recipes.saveDraft(renamed.id)

      expect(services.recipes.create).toHaveBeenCalledWith(
        expect.objectContaining({ id: renamed.id, copiedFromId: R2 }),
      )
    })
  })

  describe('editing', () => {
    async function withRecipe(r: Recipe = recipe({ serverSeq: 4 })) {
      const context = setup()
      context.services.recipes.get.mockResolvedValueOnce(r)
      await context.stores.recipes.fetch(r.id)
      return context
    }

    it('starts a draft from the recipe with its serverSeq', async () => {
      const r = recipe({ serverSeq: 4, title: 'Pfannkuchen' })
      const { stores } = await withRecipe(r)

      const draft = await stores.recipes.startEdit(R1)

      expect(draft).toMatchObject({ id: R1, baseSeq: 4, content: contentOf(r) })
      expect(stores.recipes.mine).toEqual([{ id: R1, recipe: r, draft }])
    })

    it('continues an existing draft', async () => {
      const { stores } = await withRecipe()
      await stores.recipes.startEdit(R1)
      stores.recipes.updateDraft(R1, content('Changed'))

      const draft = await stores.recipes.startEdit(R1)

      expect(draft?.content).toEqual(content('Changed'))
    })

    it('reads the draft again on opening, so the newer one of another tab wins', async () => {
      const { stores, storage } = await withRecipe()
      vi.useFakeTimers({ now: new Date('2026-01-01T12:00:00Z'), toFake: ['Date'] })
      await stores.recipes.startEdit(R1)
      stores.recipes.updateDraft(R1, content('This tab'))
      storage.readRecipeDrafts.mockResolvedValueOnce([
        storedDraft({ content: content('Other tab'), updatedAt: '2026-01-01T12:05:00Z' }),
      ])

      const draft = await stores.recipes.startEdit(R1)

      expect(draft?.content).toEqual(content('Other tab'))
    })

    it('answers null for a recipe it does not know', async () => {
      const { stores } = setup()

      await expect(stores.recipes.startEdit(R1)).resolves.toBeNull()
    })

    it('replaces the recipe with the baseSeq of the draft', async () => {
      const { stores, services } = await withRecipe()
      await stores.recipes.startEdit(R1)
      stores.recipes.updateDraft(R1, content('Crêpes'))
      const answer = stored(R1, content('Crêpes'), 9)
      services.recipes.replace.mockResolvedValueOnce(answer)

      await expect(stores.recipes.saveDraft(R1)).resolves.toEqual({ kind: 'saved', recipe: answer })

      expect(services.recipes.replace).toHaveBeenCalledWith(R1, 4, content('Crêpes'))
      expect(stores.recipes.get(R1)).toEqual(answer)
      expect(stores.recipes.draft(R1)).toBeNull()
    })

    it('keeps newer changes another tab stored meanwhile, based on the saved version', async () => {
      const { stores, services, storage } = await withRecipe()
      vi.useFakeTimers({ now: new Date('2026-01-01T12:00:00Z'), toFake: ['Date'] })
      await stores.recipes.startEdit(R1)
      stores.recipes.updateDraft(R1, content('This tab'))
      await flushPromises()
      // The other tab wrote on after this tab's last change.
      const other = storedDraft({
        content: content('Other tab'),
        baseSeq: 4,
        updatedAt: '2026-01-01T12:05:00Z',
      })
      storage.readRecipeDrafts.mockResolvedValueOnce([other])
      storage.removeRecipeDraft.mockClear()
      services.recipes.replace.mockResolvedValueOnce(stored(R1, content('This tab'), 9))

      await expect(stores.recipes.saveDraft(R1)).resolves.toMatchObject({ kind: 'saved' })
      await flushPromises()

      expect(stores.recipes.draft(R1)).toEqual({ ...other, baseSeq: 9 })
      expect(storage.writeRecipeDraft).toHaveBeenLastCalledWith(ME, { ...other, baseSeq: 9 })
      expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
    })

    it('drops the draft after saving when the stored one is not newer', async () => {
      const { stores, services, storage } = await withRecipe()
      vi.useFakeTimers({ now: new Date('2026-01-01T12:00:00Z'), toFake: ['Date'] })
      await stores.recipes.startEdit(R1)
      stores.recipes.updateDraft(R1, content('This tab'))
      storage.readRecipeDrafts.mockResolvedValueOnce([
        storedDraft({ content: content('Older'), updatedAt: '2026-01-01T11:00:00Z' }),
      ])
      services.recipes.replace.mockResolvedValueOnce(stored(R1, content('This tab'), 9))

      await stores.recipes.saveDraft(R1)
      await flushPromises()

      expect(stores.recipes.draft(R1)).toBeNull()
      expect(storage.removeRecipeDraft).toHaveBeenLastCalledWith(ME, R1)
    })

    describe('RECIPE_OUTDATED', () => {
      it('counts as saved if the newest version says what the draft says', async () => {
        // The save arrived, its answer got lost, and the retry is outdated.
        const { stores, services } = await withRecipe()
        await stores.recipes.startEdit(R1)
        stores.recipes.updateDraft(R1, content('Crêpes'))
        services.recipes.replace.mockRejectedValueOnce(apiError('RECIPE_OUTDATED', 409))
        const current = stored(R1, content('Crêpes'), 9)
        services.recipes.get.mockResolvedValueOnce(current)

        await expect(stores.recipes.saveDraft(R1)).resolves.toEqual({
          kind: 'saved',
          recipe: current,
        })
        expect(stores.recipes.draft(R1)).toBeNull()
        expect(stores.recipes.get(R1)).toEqual(current)
      })

      it('is a conflict otherwise: the draft stays, the newest version is held', async () => {
        const { stores, services } = await withRecipe()
        await stores.recipes.startEdit(R1)
        stores.recipes.updateDraft(R1, content('Crêpes'))
        services.recipes.replace.mockRejectedValueOnce(apiError('RECIPE_OUTDATED', 409))
        const current = stored(R1, content('Pancakes from the laptop'), 9)
        services.recipes.get.mockResolvedValueOnce(current)

        await expect(stores.recipes.saveDraft(R1)).resolves.toEqual({ kind: 'conflict', current })
        expect(stores.recipes.draft(R1)).toMatchObject({ baseSeq: 4, content: content('Crêpes') })
        expect(stores.recipes.get(R1)).toEqual(current)
      })

      it('overwrites the newest version when asked to', async () => {
        const { stores, services } = await withRecipe()
        await stores.recipes.startEdit(R1)
        stores.recipes.updateDraft(R1, content('Crêpes'))
        services.recipes.replace.mockRejectedValueOnce(apiError('RECIPE_OUTDATED', 409))
        services.recipes.get.mockResolvedValueOnce(stored(R1, content('Laptop'), 9))
        await stores.recipes.saveDraft(R1)
        const answer = stored(R1, content('Crêpes'), 10)
        services.recipes.replace.mockResolvedValueOnce(answer)

        await expect(stores.recipes.saveDraft(R1, { overwrite: 9 })).resolves.toEqual({
          kind: 'saved',
          recipe: answer,
        })
        expect(services.recipes.replace).toHaveBeenLastCalledWith(R1, 9, content('Crêpes'))
        expect(stores.recipes.draft(R1)).toBeNull()
      })

      it('does not overwrite a version newer than the one the user saw', async () => {
        const { stores, services } = await withRecipe()
        await stores.recipes.startEdit(R1)
        stores.recipes.updateDraft(R1, content('Crêpes'))
        services.recipes.replace.mockRejectedValueOnce(apiError('RECIPE_OUTDATED', 409))
        services.recipes.get.mockResolvedValueOnce(stored(R1, content('Laptop'), 9))
        await stores.recipes.saveDraft(R1)
        // Before the user decides, version 10 arrives from another device.
        const newer = stored(R1, content('Tablet'), 10)
        services.recipes.get.mockResolvedValueOnce(newer)
        await stores.recipes.fetch(R1)
        services.recipes.replace.mockRejectedValueOnce(apiError('RECIPE_OUTDATED', 409))
        services.recipes.get.mockResolvedValueOnce(newer)

        await expect(stores.recipes.saveDraft(R1, { overwrite: 9 })).resolves.toEqual({
          kind: 'conflict',
          current: newer,
        })
        expect(services.recipes.replace).toHaveBeenLastCalledWith(R1, 9, content('Crêpes'))
        expect(stores.recipes.draft(R1)?.content).toEqual(content('Crêpes'))
      })

      it('takes the other version by throwing the draft away', async () => {
        const { stores, services } = await withRecipe()
        await stores.recipes.startEdit(R1)
        stores.recipes.updateDraft(R1, content('Crêpes'))
        services.recipes.replace.mockRejectedValueOnce(apiError('RECIPE_OUTDATED', 409))
        const current = stored(R1, content('Laptop'), 9)
        services.recipes.get.mockResolvedValueOnce(current)
        await stores.recipes.saveDraft(R1)

        stores.recipes.discardDraft(R1)

        expect(stores.recipes.mine).toEqual([{ id: R1, recipe: current, draft: null }])
      })

      it('is offline if loading the newest version fails', async () => {
        const { stores, services } = await withRecipe()
        await stores.recipes.startEdit(R1)
        services.recipes.replace.mockRejectedValueOnce(apiError('RECIPE_OUTDATED', 409))
        services.recipes.get.mockRejectedValueOnce(offline())

        await expect(stores.recipes.saveDraft(R1)).resolves.toEqual({ kind: 'offline' })
        expect(stores.recipes.draft(R1)).not.toBeNull()
      })
    })

    describe('deleted elsewhere', () => {
      it('is gone: the local copy goes, the draft stays', async () => {
        const { stores, services, storage } = await withRecipe()
        await stores.recipes.startEdit(R1)
        stores.recipes.updateDraft(R1, content('Crêpes'))
        services.recipes.replace.mockRejectedValueOnce(apiError('RECIPE_NOT_FOUND', 404))

        await expect(stores.recipes.saveDraft(R1)).resolves.toEqual({ kind: 'gone' })
        await flushPromises()

        expect(stores.recipes.get(R1)).toBeNull()
        expect(stores.recipes.draft(R1)?.content).toEqual(content('Crêpes'))
        expect(storage.writeRecipes).toHaveBeenLastCalledWith(ME, [], [R1])
      })

      it('keeps the draft as a new recipe with a new ID, stored on the device', async () => {
        const { stores, services, storage } = await withRecipe()
        await stores.recipes.startEdit(R1)
        stores.recipes.updateDraft(R1, content('Crêpes'), { step: 2 })
        services.recipes.replace.mockRejectedValueOnce(apiError('RECIPE_NOT_FOUND', 404))
        await stores.recipes.saveDraft(R1)

        const renamed = stores.recipes.keepAsNew(R1)
        await flushPromises()

        expect(renamed?.id).toMatch(UUIDV7)
        expect(renamed).toMatchObject({
          baseSeq: null,
          content: content('Crêpes'),
          editor: { step: 2 },
        })
        expect(stores.recipes.draft(R1)).toBeNull()
        expect(stores.recipes.mine).toEqual([{ id: renamed!.id, recipe: null, draft: renamed }])
        expect(storage.writeRecipeDraft).toHaveBeenLastCalledWith(ME, renamed)
        expect(storage.removeRecipeDraft).toHaveBeenLastCalledWith(ME, R1)

        // Saving it is an ordinary create with the new ID.
        const answer = stored(renamed!.id, content('Crêpes'), 11)
        services.recipes.create.mockResolvedValueOnce(answer)
        await expect(stores.recipes.saveDraft(renamed!.id)).resolves.toEqual({
          kind: 'saved',
          recipe: answer,
        })
        expect(services.recipes.create).toHaveBeenLastCalledWith({
          id: renamed!.id,
          recipe: content('Crêpes'),
        })
      })

      it('keeps nothing as new for an unknown draft', () => {
        const { stores } = setup()

        expect(stores.recipes.keepAsNew(R1)).toBeNull()
      })
    })

    it('is offline without a network, and the draft stays', async () => {
      const { stores, services } = await withRecipe()
      await stores.recipes.startEdit(R1)
      stores.recipes.updateDraft(R1, content('Crêpes'))
      services.recipes.replace.mockRejectedValueOnce(offline())

      await expect(stores.recipes.saveDraft(R1)).resolves.toEqual({ kind: 'offline' })
      expect(stores.recipes.draft(R1)?.content).toEqual(content('Crêpes'))
    })

    it.each([
      ['RECIPE_TITLE_INVALID', 400],
      ['TOO_MANY_RECIPES', 409],
      ['RECIPE_PUBLIC_DISABLED', 403],
      ['INTERNAL_ERROR', 500],
    ])('passes %s on as rejected, and the draft stays', async (code, httpStatus) => {
      const { stores, services } = setup()
      const { id } = stores.recipes.startNew()
      services.recipes.create.mockRejectedValueOnce(apiError(code, httpStatus))

      await expect(stores.recipes.saveDraft(id)).resolves.toEqual({ kind: 'rejected', code })
      expect(stores.recipes.draft(id)).not.toBeNull()
    })

    it('answers noDraft for a draft that does not exist', async () => {
      const { stores, services } = setup()

      await expect(stores.recipes.saveDraft(R1)).resolves.toEqual({ kind: 'noDraft' })
      expect(services.recipes.create).not.toHaveBeenCalled()
      expect(services.recipes.replace).not.toHaveBeenCalled()
    })
  })

  describe('remove', () => {
    it('deletes on the server, then the recipe and its draft here', async () => {
      const { stores, services, storage } = setup()
      services.recipes.get.mockResolvedValueOnce(recipe())
      await stores.recipes.fetch(R1)
      await stores.recipes.startEdit(R1)
      stores.recipes.updateDraft(R1, content('Changed'))
      services.recipes.remove.mockResolvedValueOnce()

      await stores.recipes.remove(R1)
      await flushPromises()

      expect(services.recipes.remove).toHaveBeenCalledWith(R1)
      expect(stores.recipes.mine).toEqual([])
      expect(storage.writeRecipes).toHaveBeenLastCalledWith(ME, [], [R1])
      expect(storage.removeRecipeDraft).toHaveBeenLastCalledWith(ME, R1)
    })

    it('counts a recipe that is gone already as deleted', async () => {
      const { stores, services } = setup()
      services.recipes.get.mockResolvedValueOnce(recipe())
      await stores.recipes.fetch(R1)
      services.recipes.remove.mockRejectedValueOnce(apiError('RECIPE_NOT_FOUND', 404))

      await stores.recipes.remove(R1)

      expect(stores.recipes.get(R1)).toBeNull()
    })

    it('throws on any other failure and keeps the recipe', async () => {
      const { stores, services } = setup()
      services.recipes.get.mockResolvedValueOnce(recipe())
      await stores.recipes.fetch(R1)
      services.recipes.remove.mockRejectedValueOnce(offline())

      await expect(stores.recipes.remove(R1)).rejects.toMatchObject({ code: ERROR_CODE_NETWORK })
      expect(stores.recipes.get(R1)).not.toBeNull()
    })

    it('waits for a running save, so a create on the way cannot bring the recipe back', async () => {
      const { stores, services } = setup()
      const { id } = stores.recipes.startNew()
      stores.recipes.updateDraft(id, content('Pfannkuchen'))
      const answer = deferred<Recipe>()
      services.recipes.create.mockReturnValueOnce(answer.promise)
      services.recipes.remove.mockResolvedValueOnce()

      const saving = stores.recipes.saveDraft(id)
      const removing = stores.recipes.remove(id)
      await flushPromises()
      expect(services.recipes.remove).not.toHaveBeenCalled()

      answer.resolve(stored(id, content('Pfannkuchen'), 5))
      await saving
      await removing

      expect(services.recipes.remove).toHaveBeenCalledWith(id)
      expect(stores.recipes.mine).toEqual([])
    })

    it('throws a draft never saved away here, without the network', async () => {
      const { stores, services, storage } = setup()
      const { id } = stores.recipes.startNew()
      stores.recipes.updateDraft(id, content('Pfannkuchen'))

      await stores.recipes.remove(id)
      await flushPromises()

      expect(services.recipes.remove).not.toHaveBeenCalled()
      expect(stores.recipes.mine).toEqual([])
      expect(storage.removeRecipeDraft).toHaveBeenLastCalledWith(ME, id)
    })
  })

  describe('fetch', () => {
    it('keeps an own recipe and stores it', async () => {
      const { stores, services, storage } = setup()
      services.recipes.get.mockResolvedValueOnce(recipe())

      await expect(stores.recipes.fetch(R1)).resolves.toEqual(recipe())
      await flushPromises()

      expect(stores.recipes.get(R1)).toEqual(recipe())
      expect(storage.writeRecipes).toHaveBeenCalledWith(ME, [recipe()], [])
    })

    it('only returns a recipe of someone else', async () => {
      const { stores, services } = setup()
      const other = recipe({ author: { id: 'u2', displayName: 'Ben', avatarUrl: null } })
      services.recipes.get.mockResolvedValueOnce(other)

      await expect(stores.recipes.fetch(R1)).resolves.toEqual(other)
      expect(stores.recipes.get(R1)).toBeNull()
    })

    describe('a recipe that is gone', () => {
      async function withDraft() {
        const context = setup()
        context.services.recipes.get.mockResolvedValueOnce(recipe())
        await context.stores.recipes.fetch(R1)
        await context.stores.recipes.startEdit(R1)
        context.services.recipes.get.mockRejectedValueOnce(apiError('RECIPE_NOT_FOUND', 404))
        return context
      }

      it('removes the local copy and an unchanged draft, also on the device', async () => {
        const { stores, storage } = await withDraft()

        await expect(stores.recipes.fetch(R1)).resolves.toBeNull()
        await flushPromises()

        expect(stores.recipes.get(R1)).toBeNull()
        expect(stores.recipes.draft(R1)).toBeNull()
        expect(storage.removeRecipeDraft).toHaveBeenCalledWith(ME, R1)
      })

      it('keeps a draft with a change', async () => {
        const { stores } = await withDraft()
        stores.recipes.updateDraft(R1, content('Crêpes'))

        await expect(stores.recipes.fetch(R1)).resolves.toBeNull()

        expect(stores.recipes.get(R1)).toBeNull()
        expect(stores.recipes.draft(R1)?.content.title).toBe('Crêpes')
      })

      it('keeps an unchanged draft while an editor shows it', async () => {
        const { stores } = await withDraft()
        stores.recipes.holdDraft(R1)

        await expect(stores.recipes.fetch(R1)).resolves.toBeNull()

        expect(stores.recipes.get(R1)).toBeNull()
        expect(stores.recipes.draft(R1)).not.toBeNull()
      })
    })

    it('throws on any other failure', async () => {
      const { stores, services } = setup()
      services.recipes.get.mockRejectedValueOnce(offline())

      await expect(stores.recipes.fetch(R1)).rejects.toMatchObject({ code: ERROR_CODE_NETWORK })
    })
  })

  describe('sync', () => {
    it('loads the own recipes that are missing or changed, nothing else', async () => {
      const { stores, services } = setup()
      const unchanged = recipe({ id: R1, serverSeq: 3 })
      services.recipes.get.mockResolvedValueOnce(unchanged)
      await stores.recipes.fetch(R1)
      const added = recipe({ id: R2, serverSeq: 2 })
      const household = recipe({
        id: 'h1',
        author: { id: 'u2', displayName: 'Ben', avatarUrl: null },
      })
      services.recipes.collection.mockResolvedValueOnce([
        summary(unchanged),
        summary(added),
        summary(household, ['household']),
      ])
      services.recipes.getMany.mockResolvedValueOnce([added])

      await stores.recipes.sync()

      expect(services.recipes.getMany).toHaveBeenCalledTimes(1)
      expect(services.recipes.getMany).toHaveBeenCalledWith([R2])
      expect(stores.recipes.status).toBe('ready')
      expect(stores.recipes.get(R2)).toEqual(added)
      expect(stores.recipes.get('h1')).toBeNull()
    })

    it('loads a recipe whose serverSeq changed', async () => {
      const { stores, services } = setup()
      services.recipes.get.mockResolvedValueOnce(recipe({ serverSeq: 3 }))
      await stores.recipes.fetch(R1)
      const changed = recipe({ serverSeq: 7, title: 'Crêpes' })
      services.recipes.collection.mockResolvedValueOnce([summary(changed)])
      services.recipes.getMany.mockResolvedValueOnce([changed])

      await stores.recipes.sync()

      expect(stores.recipes.get(R1)).toEqual(changed)
    })

    it('asks in batches of 50', async () => {
      const { stores, services } = setup()
      const all = Array.from({ length: 120 }, (_, i) =>
        recipe({ id: `r${String(i).padStart(3, '0')}` }),
      )
      services.recipes.collection.mockResolvedValueOnce(all.map((r) => summary(r)))
      services.recipes.getMany.mockImplementation((ids) =>
        Promise.resolve(all.filter((r) => ids.includes(r.id))),
      )

      await stores.recipes.sync()

      expect(services.recipes.getMany.mock.calls.map(([ids]) => ids.length)).toEqual([50, 50, 20])
      expect(stores.recipes.mine).toHaveLength(120)
    })

    it('removes own recipes the collection no longer names, here and on the device', async () => {
      const { stores, services, storage } = setup()
      storage.readRecipes.mockResolvedValueOnce([recipe({ id: R1 }), recipe({ id: R2 })])
      services.recipes.collection.mockResolvedValueOnce([summary(recipe({ id: R2 }))])
      services.recipes.getMany.mockResolvedValue([])

      await stores.recipes.sync()
      await flushPromises()

      expect(stores.recipes.mine.map((e) => e.id)).toEqual([R2])
      expect(storage.writeRecipes).toHaveBeenLastCalledWith(ME, [], [R1])
    })

    it('removes a recipe that was named but not answered (deleted in between)', async () => {
      const { stores, services } = setup()
      services.recipes.collection.mockResolvedValueOnce([summary(recipe({ id: R1 }))])
      services.recipes.getMany.mockResolvedValueOnce([])

      await stores.recipes.sync()

      expect(stores.recipes.get(R1)).toBeNull()
    })

    it('keeps a recipe saved while it ran', async () => {
      const { stores, services } = setup()
      const collection = deferred<RecipeSummary[]>()
      services.recipes.collection.mockReturnValueOnce(collection.promise)
      const syncing = stores.recipes.sync()
      const { id } = stores.recipes.startNew()
      stores.recipes.updateDraft(id, content('New'))
      services.recipes.create.mockResolvedValueOnce(stored(id, content('New'), 1))
      await stores.recipes.saveDraft(id)

      collection.resolve([])
      await syncing

      expect(stores.recipes.get(id)).not.toBeNull()
    })

    it('does not bring back a recipe removed while it ran', async () => {
      const { stores, services, storage } = setup()
      services.recipes.get.mockResolvedValueOnce(recipe({ serverSeq: 1 }))
      await stores.recipes.fetch(R1)
      const newer = recipe({ serverSeq: 2, title: 'Crêpes' })
      services.recipes.collection.mockResolvedValueOnce([summary(newer)])
      const many = deferred<Recipe[]>()
      services.recipes.getMany.mockReturnValueOnce(many.promise)
      const syncing = stores.recipes.sync()
      await flushPromises()
      expect(services.recipes.getMany).toHaveBeenCalledWith([R1])
      services.recipes.remove.mockResolvedValueOnce()
      await stores.recipes.remove(R1)

      many.resolve([newer])
      await syncing
      await flushPromises()

      expect(stores.recipes.get(R1)).toBeNull()
      expect(stores.recipes.mine).toEqual([])
      expect(storage.writeRecipes).toHaveBeenLastCalledWith(ME, [], [R1])
    })

    it('removes nothing and keeps the stored versions when one batch fails', async () => {
      const { stores, services, storage } = setup()
      const held = Array.from({ length: 51 }, (_, i) =>
        recipe({ id: `r${String(i).padStart(3, '0')}`, serverSeq: 1 }),
      )
      const changed = held.map((r) => ({ ...r, serverSeq: 2 }))
      storage.readRecipes.mockResolvedValueOnce(held)
      services.recipes.collection.mockResolvedValueOnce(changed.map((r) => summary(r)))
      services.recipes.getMany
        .mockResolvedValueOnce(changed.slice(0, 50))
        .mockRejectedValueOnce(offline())

      await stores.recipes.sync()

      expect(services.recipes.getMany.mock.calls.map(([ids]) => ids.length)).toEqual([50, 1])
      expect(stores.recipes.status).toBe('error')
      expect(stores.recipes.errorCode).toBe(ERROR_CODE_NETWORK)
      expect(stores.recipes.mine.map((e) => e.recipe)).toEqual(
        expect.arrayContaining(
          held.map((r) => expect.objectContaining({ id: r.id, serverSeq: 1 })),
        ),
      )
      expect(stores.recipes.mine).toHaveLength(51)
    })

    describe('drafts of recipes deleted elsewhere', () => {
      const saved = recipe({ title: 'Pfannkuchen', steps: ['Backen.'], serverSeq: 3 })
      const unchanged = storedDraft({ baseSeq: 3, content: contentOf(saved) })

      async function syncWithout(draft: RecipeDraft, held: Recipe | null = saved) {
        const context = setup()
        context.storage.readRecipes.mockResolvedValueOnce(held ? [held] : [])
        context.storage.readRecipeDrafts.mockResolvedValue([draft])
        context.services.recipes.collection.mockResolvedValueOnce([])
        await context.stores.recipes.sync()
        await flushPromises()
        return context
      }

      it('throws away a draft that changes nothing, here and on the device', async () => {
        const { stores, storage } = await syncWithout(unchanged)

        expect(stores.recipes.get(R1)).toBeNull()
        expect(stores.recipes.draft(R1)).toBeNull()
        expect(stores.recipes.mine).toEqual([])
        expect(storage.removeRecipeDraft).toHaveBeenCalledWith(ME, R1)
      })

      it('also when it was deleted between collection and batch', async () => {
        const { stores, services, storage } = setup()
        storage.readRecipes.mockResolvedValueOnce([saved])
        storage.readRecipeDrafts.mockResolvedValue([unchanged])
        services.recipes.collection.mockResolvedValueOnce([summary({ ...saved, serverSeq: 4 })])
        services.recipes.getMany.mockResolvedValueOnce([])

        await stores.recipes.sync()

        expect(stores.recipes.get(R1)).toBeNull()
        expect(stores.recipes.draft(R1)).toBeNull()
      })

      it.each([
        [
          'other content',
          storedDraft({ baseSeq: 3, content: { ...contentOf(saved), title: 'Crêpes' } }),
        ],
        [
          'a typed line',
          storedDraft({
            baseSeq: 3,
            content: contentOf(saved),
            editor: { v: 1, screen: 'steps', active: 0, line: '2 Eier' },
          }),
        ],
        // A change against its base that happens to say what a later
        // version says: unchanged only against that version.
        ['an older base', storedDraft({ baseSeq: 2, content: contentOf(saved) })],
      ])('keeps a draft with %s', async (_, changed) => {
        const { stores, storage } = await syncWithout(changed)

        expect(stores.recipes.get(R1)).toBeNull()
        expect(stores.recipes.draft(R1)).toEqual(changed)
        expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
      })

      it('keeps a draft of a recipe this device does not hold', async () => {
        const { stores, storage } = await syncWithout(unchanged, null)

        expect(stores.recipes.draft(R1)).toEqual(unchanged)
        expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
      })

      it('keeps a draft never saved', async () => {
        const fresh = storedDraft({ id: R2, baseSeq: null })
        const { stores, storage } = await syncWithout(fresh)

        expect(stores.recipes.draft(R2)).toEqual(fresh)
        expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
      })

      it('keeps an unchanged draft of a recipe that is still there', async () => {
        const { stores, services, storage } = setup()
        storage.readRecipes.mockResolvedValueOnce([saved])
        storage.readRecipeDrafts.mockResolvedValue([unchanged])
        services.recipes.collection.mockResolvedValueOnce([summary(saved)])

        await stores.recipes.sync()

        expect(stores.recipes.draft(R1)).toEqual(unchanged)
        expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
      })

      it('keeps an unchanged draft while an editor shows it, not after', async () => {
        const { stores, services, storage } = setup()
        storage.readRecipes.mockResolvedValueOnce([saved])
        storage.readRecipeDrafts.mockResolvedValue([unchanged])
        await stores.recipes.loadLocal()
        const release = stores.recipes.holdDraft(R1)
        const again = stores.recipes.holdDraft(R1)
        // The recipe comes back with one sync and is deleted with the next.
        async function syncBackThenGone() {
          services.recipes.collection.mockResolvedValueOnce([summary(saved)])
          services.recipes.getMany.mockResolvedValueOnce([saved])
          await stores.recipes.sync()
          expect(stores.recipes.get(R1)).toEqual(saved)
          services.recipes.collection.mockResolvedValueOnce([])
          await stores.recipes.sync()
          expect(stores.recipes.get(R1)).toBeNull()
        }

        services.recipes.collection.mockResolvedValueOnce([])
        await stores.recipes.sync()
        expect(stores.recipes.get(R1)).toBeNull()
        expect(stores.recipes.draft(R1)).toEqual(unchanged)

        // Released twice by the same editor: the other one still holds it.
        release()
        release()
        await syncBackThenGone()
        expect(stores.recipes.draft(R1)).toEqual(unchanged)

        again()
        await syncBackThenGone()
        expect(stores.recipes.draft(R1)).toBeNull()
      })

      it('judges the stored draft if another tab stored a newer one', async () => {
        const { stores, services, storage } = setup()
        const newer = storedDraft({
          baseSeq: 3,
          content: { ...contentOf(saved), title: 'Crêpes' },
          updatedAt: '2026-01-02T11:00:00Z',
        })
        storage.readRecipes.mockResolvedValueOnce([saved])
        storage.readRecipeDrafts.mockResolvedValueOnce([unchanged]).mockResolvedValue([newer])
        services.recipes.collection.mockResolvedValueOnce([])

        await stores.recipes.sync()
        await flushPromises()

        expect(stores.recipes.get(R1)).toBeNull()
        expect(stores.recipes.draft(R1)).not.toBeNull()
        expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
      })

      it('throws away a newer stored draft of another tab that changes nothing', async () => {
        const { stores, services, storage } = setup()
        const newer = { ...unchanged, updatedAt: '2026-01-02T11:00:00Z' }
        storage.readRecipes.mockResolvedValueOnce([saved])
        storage.readRecipeDrafts.mockResolvedValueOnce([unchanged]).mockResolvedValue([newer])
        services.recipes.collection.mockResolvedValueOnce([])

        await stores.recipes.sync()
        await flushPromises()

        expect(stores.recipes.draft(R1)).toBeNull()
        expect(storage.removeRecipeDraft).toHaveBeenCalledWith(ME, R1)
      })

      it('judges its own draft if the stored one is not newer', async () => {
        const { stores, services, storage } = setup()
        const older = storedDraft({
          baseSeq: 3,
          content: { ...contentOf(saved), title: 'Crêpes' },
          updatedAt: '2026-01-02T09:00:00Z',
        })
        storage.readRecipes.mockResolvedValueOnce([saved])
        storage.readRecipeDrafts.mockResolvedValueOnce([unchanged]).mockResolvedValue([older])
        services.recipes.collection.mockResolvedValueOnce([])

        await stores.recipes.sync()
        await flushPromises()

        expect(stores.recipes.draft(R1)).toBeNull()
        expect(storage.removeRecipeDraft).toHaveBeenCalledWith(ME, R1)
      })
    })

    it('never throws: a failure keeps the stored state and reports the error', async () => {
      const { stores, services, storage } = setup()
      storage.readRecipes.mockResolvedValueOnce([recipe()])
      storage.readRecipeDrafts.mockResolvedValueOnce([storedDraft({ id: R2, baseSeq: null })])
      services.recipes.collection.mockRejectedValueOnce(offline())

      await expect(stores.recipes.sync()).resolves.toBeUndefined()

      expect(stores.recipes.status).toBe('error')
      expect(stores.recipes.errorCode).toBe(ERROR_CODE_NETWORK)
      expect(stores.recipes.get(R1)).toEqual(recipe())
      expect(stores.recipes.draft(R2)).not.toBeNull()
    })

    it('does not set ready from the stored state', async () => {
      const { stores, services, storage } = setup()
      storage.readRecipes.mockResolvedValueOnce([recipe()])
      const collection = deferred<RecipeSummary[]>()
      services.recipes.collection.mockReturnValueOnce(collection.promise)

      const syncing = stores.recipes.sync()
      await flushPromises()

      expect(stores.recipes.status).toBe('loading')
      expect(stores.recipes.get(R1)).toEqual(recipe())
      collection.resolve([summary(recipe())])
      await syncing
      expect(stores.recipes.status).toBe('ready')
    })

    it('reads the stored state only once, and it does not replace what changed here', async () => {
      const { stores, services, storage } = setup()
      const read = deferred<Recipe[] | null>()
      storage.readRecipes.mockReturnValueOnce(read.promise)
      services.recipes.collection.mockRejectedValue(offline())
      const newer = recipe({ serverSeq: 9, title: 'Newer' })
      services.recipes.get.mockResolvedValueOnce(newer)

      const syncing = stores.recipes.sync()
      // fetch() waits for the stored state as well.
      const fetching = stores.recipes.fetch(R1)
      await flushPromises()
      read.resolve([recipe({ serverSeq: 3 })])
      await Promise.all([syncing, fetching])
      await stores.recipes.sync()

      expect(stores.recipes.get(R1)).toEqual(newer)
      expect(storage.readRecipes).toHaveBeenCalledTimes(1)
    })

    it('joins a sync that runs already', async () => {
      const { stores, services } = setup()
      services.recipes.collection.mockResolvedValue([])

      await Promise.all([stores.recipes.sync(), stores.recipes.sync()])

      expect(services.recipes.collection).toHaveBeenCalledTimes(1)
    })
  })

  describe('image (imageSeq)', () => {
    const A = makeRecipeImage({ id: 'a' })
    const B = makeRecipeImage({ id: 'b', focusX: 0.2, zoom: 2 })

    // The store holds the recipe with image A (imageSeq 5).
    async function holding(overrides: Partial<Recipe> = {}) {
      const ctx = setup()
      const held = recipe({ serverSeq: 3, image: A, imageSeq: 5, ...overrides })
      ctx.services.recipes.get.mockResolvedValueOnce(held)
      await ctx.stores.recipes.fetch(R1)
      await flushPromises()
      ctx.storage.writeRecipes.mockClear()
      return { ...ctx, held }
    }

    it.each([
      ['another image', { image: B, imageSeq: 8 }],
      ['another crop', { image: { ...A, focusY: 0.9 }, imageSeq: 8 }],
      ['no image any more', { image: null, imageSeq: 8 }],
    ])('takes %s from the collection, without loading the recipe', async (_, next) => {
      const { stores, services, storage, held } = await holding()
      services.recipes.collection.mockResolvedValueOnce([summary({ ...held, ...next })])

      await stores.recipes.sync()
      await flushPromises()

      const now = { ...held, ...next }
      expect(stores.recipes.get(R1)).toEqual(now)
      expect(services.recipes.getMany).not.toHaveBeenCalled()
      expect(storage.writeRecipes).toHaveBeenCalledExactlyOnceWith(ME, [now], [])
    })

    it.each([
      ['an older one', { image: B, imageSeq: 4 }],
      ['the same one', { image: A, imageSeq: 5 }],
      ['none, as a server from before the images answers', { image: null, imageSeq: 0 }],
    ])('leaves its image when the collection has %s', async (_, next) => {
      const { stores, services, storage, held } = await holding()
      services.recipes.collection.mockResolvedValueOnce([summary({ ...held, ...next })])

      await stores.recipes.sync()
      await flushPromises()

      expect(stores.recipes.get(R1)).toEqual(held)
      expect(storage.writeRecipes).not.toHaveBeenCalled()
    })

    it('takes the text of an answer and keeps its newer image, and the other way round', async () => {
      const { stores, services, storage, held } = await holding()
      const text = { ...held, serverSeq: 9, title: 'Crêpes' }

      services.recipes.get.mockResolvedValueOnce({ ...text, image: null, imageSeq: 0 })
      await stores.recipes.fetch(R1)
      expect(stores.recipes.get(R1)).toEqual(text)

      services.recipes.get.mockResolvedValueOnce({ ...held, image: B, imageSeq: 8 })
      await stores.recipes.fetch(R1)
      await flushPromises()
      const both = { ...text, image: B, imageSeq: 8 }
      expect(stores.recipes.get(R1)).toEqual(both)
      expect(storage.writeRecipes).toHaveBeenLastCalledWith(ME, [both], [])
    })

    it('takes the newer image if it changed between collection and batch', async () => {
      const { stores, services, held } = await holding()
      const inCollection = { ...held, serverSeq: 9, image: B, imageSeq: 8 }
      const loaded = { ...inCollection, image: null, imageSeq: 10 }
      services.recipes.collection.mockResolvedValueOnce([summary(inCollection)])
      services.recipes.getMany.mockResolvedValueOnce([loaded])

      await stores.recipes.sync()

      expect(stores.recipes.get(R1)).toEqual(loaded)
    })

    it('does not bring back a recipe removed while the sync ran', async () => {
      const { stores, services, held } = await holding()
      const answer = deferred<RecipeSummary[]>()
      services.recipes.collection.mockReturnValueOnce(answer.promise)
      const syncing = stores.recipes.sync()
      services.recipes.remove.mockResolvedValueOnce(undefined)
      await stores.recipes.remove(R1)

      answer.resolve([summary({ ...held, image: B, imageSeq: 8 })])
      await syncing

      expect(stores.recipes.get(R1)).toBeNull()
    })

    it('leaves an unsaved draft and its base alone', async () => {
      const { stores, services, held } = await holding()
      await stores.recipes.startEdit(R1)
      stores.recipes.updateDraft(R1, content('Neu'))
      const before = stores.recipes.draft(R1)
      services.recipes.collection.mockResolvedValueOnce([
        summary({ ...held, image: B, imageSeq: 8 }),
      ])

      await stores.recipes.sync()

      expect(stores.recipes.get(R1)?.image).toEqual(B)
      expect(stores.recipes.draft(R1)).toEqual(before)
    })
  })

  describe('a recipe saved elsewhere (#401)', () => {
    const v1 = recipe({ title: 'Pfannkuchen', steps: ['Backen.'], serverSeq: 1 })
    const v2 = recipe({
      title: 'Crêpes',
      steps: ['Dünn backen.'],
      serverSeq: 2,
      updatedAt: '2026-01-03T10:00:00Z',
    })
    const v3 = recipe({
      title: 'Galettes',
      steps: ['Mit Buchweizen backen.'],
      serverSeq: 3,
      updatedAt: '2026-01-04T10:00:00Z',
    })
    // Opened and only moved to the end: no change of the recipe.
    const unchanged = storedDraft({
      baseSeq: 1,
      content: contentOf(v1),
      editor: { v: 1, screen: 'end', active: 0, line: '' },
    })
    const changed = storedDraft({ baseSeq: 1, content: { ...contentOf(v1), title: 'Waffeln' } })

    // The device holds `held` and `drafts`; sync() brings `next`.
    async function syncTo(next: Recipe, drafts: RecipeDraft[], held: Recipe = v1) {
      const context = setup()
      context.storage.readRecipes.mockResolvedValueOnce([held])
      context.storage.readRecipeDrafts.mockResolvedValue(drafts)
      context.services.recipes.collection.mockResolvedValueOnce([summary(next)])
      context.services.recipes.getMany.mockResolvedValueOnce([next])
      await context.stores.recipes.sync()
      await flushPromises()
      return context
    }

    it('throws away a draft that changes nothing, here and on the device', async () => {
      const { stores, storage } = await syncTo(v2, [unchanged])

      expect(stores.recipes.get(R1)).toEqual(v2)
      expect(stores.recipes.draft(R1)).toBeNull()
      expect(stores.recipes.mine).toEqual([{ id: R1, recipe: v2, draft: null }])
      expect(storage.removeRecipeDraft).toHaveBeenCalledWith(ME, R1)
    })

    it.each([
      ['other content', changed],
      [
        'a typed line',
        storedDraft({
          baseSeq: 1,
          content: contentOf(v1),
          editor: { v: 1, screen: 'steps', active: 0, line: '2 Eier' },
        }),
      ],
    ])('keeps a draft with %s, on its base', async (_, draft) => {
      const { stores, storage } = await syncTo(v2, [draft])

      expect(stores.recipes.get(R1)).toEqual(v2)
      expect(stores.recipes.draft(R1)).toEqual(draft)
      expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
      expect(storage.writeRecipeDraft).not.toHaveBeenCalled()
    })

    it('keeps a draft that an editor shows, and after it is released', async () => {
      const { stores, services, storage } = setup()
      storage.readRecipes.mockResolvedValueOnce([v1])
      storage.readRecipeDrafts.mockResolvedValue([unchanged])
      await stores.recipes.loadLocal()
      const release = stores.recipes.holdDraft(R1)
      services.recipes.collection.mockResolvedValueOnce([summary(v2)])
      services.recipes.getMany.mockResolvedValueOnce([v2])

      await stores.recipes.sync()
      expect(stores.recipes.get(R1)).toEqual(v2)
      expect(stores.recipes.draft(R1)).toEqual(unchanged)

      // Its base is gone now: nothing tells any more that it changes nothing.
      release()
      services.recipes.collection.mockResolvedValueOnce([summary(v2)])
      await stores.recipes.sync()
      await flushPromises()

      expect(stores.recipes.draft(R1)).toEqual(unchanged)
      expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
    })

    it('keeps an unchanged draft if another tab stored a newer change', async () => {
      const { stores, services, storage } = setup()
      const newer = { ...changed, updatedAt: '2026-01-02T11:00:00Z' }
      storage.readRecipes.mockResolvedValueOnce([v1])
      storage.readRecipeDrafts.mockResolvedValueOnce([unchanged]).mockResolvedValue([newer])
      services.recipes.collection.mockResolvedValueOnce([summary(v2)])
      services.recipes.getMany.mockResolvedValueOnce([v2])

      await stores.recipes.sync()
      await flushPromises()

      expect(stores.recipes.draft(R1)).not.toBeNull()
      expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
    })

    it('throws away a change here if another tab stored it newer and unchanged', async () => {
      const { stores, services, storage } = setup()
      const newer = { ...unchanged, updatedAt: '2026-01-02T11:00:00Z' }
      storage.readRecipes.mockResolvedValueOnce([v1])
      storage.readRecipeDrafts.mockResolvedValueOnce([changed]).mockResolvedValue([newer])
      services.recipes.collection.mockResolvedValueOnce([summary(v2)])
      services.recipes.getMany.mockResolvedValueOnce([v2])

      await stores.recipes.sync()
      await flushPromises()

      expect(stores.recipes.draft(R1)).toBeNull()
      expect(storage.removeRecipeDraft).toHaveBeenCalledWith(ME, R1)
    })

    describe('when the device no longer holds its base', () => {
      it('keeps a draft that says something else than the new version', async () => {
        const { stores, storage } = await syncTo(v3, [unchanged], v2)

        expect(stores.recipes.get(R1)).toEqual(v3)
        expect(stores.recipes.draft(R1)).toEqual(unchanged)
        expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
      })

      it('throws away a draft that says what the new version says', async () => {
        const sameAsV3 = storedDraft({ baseSeq: 1, content: contentOf(v3) })
        const { stores, storage } = await syncTo(v3, [sameAsV3], v2)

        expect(stores.recipes.draft(R1)).toBeNull()
        expect(storage.removeRecipeDraft).toHaveBeenCalledWith(ME, R1)
      })
    })

    it('keeps a draft never saved, even if it says what the new version says', async () => {
      const fresh = storedDraft({ baseSeq: null, content: contentOf(v2) })
      const { stores, storage } = await syncTo(v2, [fresh])

      expect(stores.recipes.draft(R1)).toEqual(fresh)
      expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
    })

    describe('discardDraftUnlessNewerStored', () => {
      const newer = { ...changed, updatedAt: '2026-01-02T11:00:00Z' }

      async function holding(draft: RecipeDraft, onDevice: RecipeDraft[]) {
        const context = setup()
        context.storage.readRecipes.mockResolvedValueOnce([v1])
        context.storage.readRecipeDrafts.mockResolvedValueOnce([draft]).mockResolvedValue(onDevice)
        await context.stores.recipes.loadLocal()
        return context
      }

      it('throws the draft away if the device stores no newer one', async () => {
        const { stores, storage } = await holding(unchanged, [unchanged])

        await expect(stores.recipes.discardDraftUnlessNewerStored(R1, () => true)).resolves.toBe(
          true,
        )
        await flushPromises()

        expect(stores.recipes.draft(R1)).toBeNull()
        expect(storage.removeRecipeDraft).toHaveBeenCalledWith(ME, R1)
      })

      it('keeps it if another tab stored a newer one that changes something', async () => {
        const { stores, storage } = await holding(unchanged, [newer])
        const changes = vi.fn(() => true)

        await expect(stores.recipes.discardDraftUnlessNewerStored(R1, changes)).resolves.toBe(false)
        await flushPromises()

        expect(changes).toHaveBeenCalledWith(newer)
        expect(stores.recipes.draft(R1)).toEqual(unchanged)
        expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
      })

      it('throws it away if the newer one changes nothing', async () => {
        const { stores, storage } = await holding(unchanged, [newer])

        await expect(stores.recipes.discardDraftUnlessNewerStored(R1, () => false)).resolves.toBe(
          true,
        )
        await flushPromises()

        expect(storage.removeRecipeDraft).toHaveBeenCalledWith(ME, R1)
      })

      it('keeps it if it changed here while the device was read', async () => {
        const { stores, storage } = await holding(unchanged, [])
        const read = deferred<RecipeDraft[] | null>()
        storage.readRecipeDrafts.mockReturnValueOnce(read.promise)
        const discarding = stores.recipes.discardDraftUnlessNewerStored(R1, () => true)

        stores.recipes.updateDraft(R1, { ...contentOf(v1), title: 'Waffeln' })
        read.resolve([])

        await expect(discarding).resolves.toBe(false)
        expect(stores.recipes.draft(R1)?.content.title).toBe('Waffeln')
        await flushPromises()
        expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
      })
    })

    it('keeps an unchanged draft while the version stays', async () => {
      const { stores, storage } = await syncTo(v1, [unchanged])

      expect(stores.recipes.draft(R1)).toEqual(unchanged)
      expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
    })

    describe('fetch', () => {
      async function withDraft(draft: RecipeDraft) {
        const context = setup()
        context.storage.readRecipes.mockResolvedValueOnce([v1])
        context.storage.readRecipeDrafts.mockResolvedValue([draft])
        await context.stores.recipes.loadLocal()
        return context
      }

      it('throws away a draft that changes nothing', async () => {
        const { stores, services, storage } = await withDraft(unchanged)
        services.recipes.get.mockResolvedValueOnce(v2)

        await expect(stores.recipes.fetch(R1)).resolves.toEqual(v2)
        await flushPromises()

        expect(stores.recipes.get(R1)).toEqual(v2)
        expect(stores.recipes.draft(R1)).toBeNull()
        expect(storage.removeRecipeDraft).toHaveBeenCalledWith(ME, R1)
      })

      it('keeps a draft with a change', async () => {
        const { stores, services } = await withDraft(changed)
        services.recipes.get.mockResolvedValueOnce(v2)

        await stores.recipes.fetch(R1)

        expect(stores.recipes.get(R1)).toEqual(v2)
        expect(stores.recipes.draft(R1)).toEqual(changed)
      })

      it('changes nothing for a recipe of someone else', async () => {
        const { stores, services, storage } = await withDraft(unchanged)
        const other = { ...v2, author: { id: 'u2', displayName: 'Ben', avatarUrl: null } }
        services.recipes.get.mockResolvedValueOnce(other)

        await expect(stores.recipes.fetch(R1)).resolves.toEqual(other)
        await flushPromises()

        expect(stores.recipes.get(R1)).toEqual(v1)
        expect(stores.recipes.draft(R1)).toEqual(unchanged)
        expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
      })

      it('judges after the stored state is read, on a cold start', async () => {
        const { stores, services, storage } = setup()
        const local = deferred<Recipe[] | null>()
        storage.readRecipes.mockReturnValueOnce(local.promise)
        storage.readRecipeDrafts.mockResolvedValue([unchanged])
        services.recipes.get.mockResolvedValueOnce(v2)
        const fetching = stores.recipes.fetch(R1)
        await flushPromises()

        local.resolve([v1])
        await expect(fetching).resolves.toEqual(v2)
        await flushPromises()

        expect(stores.recipes.get(R1)).toEqual(v2)
        expect(stores.recipes.draft(R1)).toBeNull()
        expect(storage.removeRecipeDraft).toHaveBeenCalledWith(ME, R1)
      })

      it('changes nothing if the user changed while the stored draft was read', async () => {
        const userId = ref<string | null>(ME)
        const { stores, services, storage } = setup(() => userId.value)
        storage.readRecipes.mockResolvedValueOnce([v1])
        storage.readRecipeDrafts.mockResolvedValueOnce([unchanged])
        await stores.recipes.loadLocal()
        const read = deferred<RecipeDraft[] | null>()
        storage.readRecipeDrafts.mockReturnValueOnce(read.promise)
        services.recipes.get.mockResolvedValueOnce(v2)
        const fetching = stores.recipes.fetch(R1)
        await flushPromises()

        userId.value = 'u2'
        await flushPromises()
        read.resolve([unchanged])
        await fetching
        await flushPromises()

        expect(stores.recipes.mine).toEqual([])
        expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
        expect(storage.writeRecipes).not.toHaveBeenCalled()
      })
    })
  })

  describe('deleted elsewhere (#409)', () => {
    const v1 = recipe({ title: 'Pfannkuchen', serverSeq: 1 })
    const changed = storedDraft({ baseSeq: 1, content: { ...contentOf(v1), title: 'Waffeln' } })

    // The device holds `held` and `drafts`, an editor shows R1.
    async function opened(drafts: RecipeDraft[] = [changed], held: Recipe[] = [v1]) {
      const context = setup()
      context.storage.readRecipes.mockResolvedValueOnce(held)
      context.storage.readRecipeDrafts.mockResolvedValue(drafts)
      await context.stores.recipes.loadLocal()
      context.stores.recipes.holdDraft(R1)
      return context
    }

    it('marks an own recipe the collection no longer names', async () => {
      const { stores, services } = await opened()
      services.recipes.collection.mockResolvedValueOnce([])

      await stores.recipes.sync()

      expect(stores.recipes.get(R1)).toBeNull()
      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(true)
    })

    it('marks one without a draft as well', async () => {
      const { stores, services } = await opened([])
      services.recipes.collection.mockResolvedValueOnce([])

      await stores.recipes.sync()

      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(true)
    })

    it('marks one deleted between collection and batch', async () => {
      const { stores, services } = await opened()
      const v2 = recipe({ title: 'Crêpes', serverSeq: 2 })
      services.recipes.collection.mockResolvedValueOnce([summary(v2)])
      services.recipes.getMany.mockResolvedValueOnce([])

      await stores.recipes.sync()

      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(true)
    })

    it('marks the draft of a recipe that was gone before the sync', async () => {
      const { stores, services } = await opened([changed], [])
      services.recipes.collection.mockResolvedValueOnce([])

      await stores.recipes.sync()

      expect(stores.recipes.draft(R1)).toEqual(changed)
      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(true)
    })

    it('does not mark a new recipe, nor a recipe the collection names', async () => {
      const fresh = storedDraft({ id: R2, baseSeq: null })
      const { stores, services } = await opened([changed, fresh])
      services.recipes.collection.mockResolvedValueOnce([summary(v1)])

      await stores.recipes.sync()

      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(false)
      expect(stores.recipes.wasDeletedElsewhere(R2)).toBe(false)
    })

    it('does not mark the draft of a recipe saved while the sync ran', async () => {
      const { stores, services } = await opened([], [])
      const { id } = stores.recipes.startNew()
      stores.recipes.updateDraft(id, content('Pfannkuchen'))
      const collection = deferred<RecipeSummary[]>()
      services.recipes.collection.mockReturnValueOnce(collection.promise)
      const answer = deferred<Recipe>()
      services.recipes.create.mockReturnValueOnce(answer.promise)
      const syncing = stores.recipes.sync()
      const saving = stores.recipes.saveDraft(id)
      await flushPromises()
      // Changed while the save was on the way: the draft stays, on the saved version.
      stores.recipes.updateDraft(id, content('Pfannkuchen mit Zucker'))

      answer.resolve(stored(id, content('Pfannkuchen'), 1))
      await saving
      collection.resolve([])
      await syncing

      expect(stores.recipes.draft(id)?.baseSeq).toBe(1)
      expect(stores.recipes.wasDeletedElsewhere(id)).toBe(false)
    })

    it('marks nothing when the sync fails', async () => {
      const { stores, services } = await opened([changed], [])
      services.recipes.collection.mockRejectedValueOnce(offline())

      await stores.recipes.sync()

      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(false)
    })

    it('marks an own recipe that fetch finds gone', async () => {
      const { stores, services } = await opened()
      services.recipes.get.mockRejectedValueOnce(apiError('RECIPE_NOT_FOUND', 404))

      await expect(stores.recipes.fetch(R1)).resolves.toBeNull()

      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(true)
    })

    it('never marks a recipe of someone else', async () => {
      const { stores, services } = setup()
      services.recipes.get.mockRejectedValueOnce(apiError('RECIPE_NOT_FOUND', 404))

      await expect(stores.recipes.fetch(R2)).resolves.toBeNull()

      expect(stores.recipes.wasDeletedElsewhere(R2)).toBe(false)
    })

    it('marks a recipe whose save finds it gone', async () => {
      const { stores, services } = await opened()
      services.recipes.replace.mockRejectedValueOnce(apiError('RECIPE_NOT_FOUND', 404))

      await expect(stores.recipes.saveDraft(R1)).resolves.toEqual({ kind: 'gone' })

      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(true)
    })

    it('marks a recipe that is gone when saving, also without a copy here', async () => {
      const { stores, services } = await opened([changed], [])
      services.recipes.replace.mockRejectedValueOnce(apiError('RECIPE_NOT_FOUND', 404))

      await stores.recipes.saveDraft(R1)

      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(true)
    })

    it('does not mark a recipe deleted here, and forgets an earlier mark', async () => {
      const { stores, services } = await opened()
      services.recipes.remove.mockResolvedValueOnce()
      await stores.recipes.remove(R1)
      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(false)

      const again = await opened([changed], [])
      again.services.recipes.collection.mockResolvedValueOnce([])
      await again.stores.recipes.sync()
      again.services.recipes.remove.mockResolvedValueOnce()
      await again.stores.recipes.remove(R1)

      expect(again.stores.recipes.wasDeletedElsewhere(R1)).toBe(false)
    })

    it('turns into a new recipe without a mark, and forgets the old one', async () => {
      const { stores, services } = await opened()
      services.recipes.collection.mockResolvedValueOnce([])
      await stores.recipes.sync()

      const renamed = stores.recipes.keepAsNew(R1)!

      expect(stores.recipes.wasDeletedElsewhere(renamed.id)).toBe(false)
      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(false)
    })

    it('forgets the mark when the server delivers the recipe again', async () => {
      const { stores, services } = await opened()
      services.recipes.collection.mockResolvedValueOnce([])
      await stores.recipes.sync()
      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(true)

      services.recipes.collection.mockResolvedValueOnce([summary(v1)])
      services.recipes.getMany.mockResolvedValueOnce([v1])
      await stores.recipes.sync()

      expect(stores.recipes.get(R1)).toEqual(v1)
      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(false)
    })

    it('forgets every mark on a reset', async () => {
      const { stores, services } = await opened()
      services.recipes.collection.mockResolvedValueOnce([])
      await stores.recipes.sync()

      stores.recipes.reset()

      expect(stores.recipes.wasDeletedElsewhere(R1)).toBe(false)
    })
  })

  describe('collection', () => {
    const BEN = { id: 'u2', displayName: 'Ben', avatarUrl: null }
    const H1 = '0190a8c4-0000-7000-8000-0000000000f1'
    const S1 = '0190a8c4-0000-7000-8000-0000000000f2'
    const own = () => summary(recipe({ id: R1 }))
    const household = () => summary(recipe({ id: H1, author: BEN }), ['household'])
    const saved = () => summary(recipe({ id: S1, author: BEN, saved: true }), ['saved'])
    const groupChanged = {
      type: 'groupChanged',
      payload: { groupId: 'g1', actorId: 'u2' },
    } as const
    const groupRemoved = {
      type: 'groupRemoved',
      payload: { groupId: 'g1', actorId: 'u2', reason: 'removed' },
    } as const

    it('keeps the summaries of the last answer, in memory', async () => {
      const { stores, services } = setup()
      services.recipes.collection.mockResolvedValueOnce([own(), household(), saved()])
      services.recipes.getMany.mockResolvedValueOnce([recipe({ id: R1 })])
      expect(stores.recipes.collection).toEqual([])
      expect(stores.recipes.collectionStatus).toBe('idle')

      await stores.recipes.sync()

      expect(stores.recipes.collection).toEqual([own(), household(), saved()])
      expect(stores.recipes.collectionStatus).toBe('ready')
      // Someone else's recipes are not held as own ones.
      expect(stores.recipes.get(H1)).toBeNull()
      expect(stores.recipes.get(S1)).toBeNull()
    })

    it('replaces the summaries with the next answer', async () => {
      const { stores, services } = setup()
      services.recipes.collection
        .mockResolvedValueOnce([household(), saved()])
        .mockResolvedValueOnce([saved()])

      await stores.recipes.sync()
      await stores.recipes.sync()

      expect(stores.recipes.collection).toEqual([saved()])
    })

    it('is loading during the first sync only', async () => {
      const { stores, services } = setup()
      const first = deferred<RecipeSummary[]>()
      const second = deferred<RecipeSummary[]>()
      services.recipes.collection
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)

      const syncing = stores.recipes.sync()
      expect(stores.recipes.collectionStatus).toBe('loading')
      first.resolve([household()])
      await syncing
      const again = stores.recipes.sync()

      expect(stores.recipes.collectionStatus).toBe('ready')
      expect(stores.recipes.collection).toEqual([household()])
      second.resolve([])
      await again
    })

    it('stores nothing of it on the device', async () => {
      const { stores, services, storage } = setup()
      services.recipes.collection.mockResolvedValueOnce([own(), household(), saved()])
      services.recipes.getMany.mockResolvedValueOnce([recipe({ id: R1 })])

      await stores.recipes.sync()
      await flushPromises()

      const written = storage.writeRecipes.mock.calls.flatMap(([, put, removed]) => [
        ...put.map((r) => r.id),
        ...removed,
      ])
      expect(written).toEqual([R1])
      expect(storage.writeRecipeDraft).not.toHaveBeenCalled()
    })

    it('keeps the own recipes and the last collection when a sync fails', async () => {
      const { stores, services } = setup()
      services.recipes.collection
        .mockResolvedValueOnce([own(), household()])
        .mockRejectedValueOnce(offline())
      services.recipes.getMany.mockResolvedValueOnce([recipe({ id: R1 })])
      await stores.recipes.sync()

      await stores.recipes.sync()

      expect(stores.recipes.collectionStatus).toBe('error')
      expect(stores.recipes.status).toBe('error')
      expect(stores.recipes.collection).toEqual([own(), household()])
      expect(stores.recipes.get(R1)).not.toBeNull()
    })

    it('keeps the last collection when loading the own recipes fails', async () => {
      const { stores, services } = setup()
      const changed = summary(recipe({ id: R1, serverSeq: 2 }))
      services.recipes.collection
        .mockResolvedValueOnce([household()])
        .mockResolvedValueOnce([changed, saved()])
      services.recipes.getMany.mockRejectedValueOnce(offline())
      await stores.recipes.sync()

      await stores.recipes.sync()

      expect(stores.recipes.collectionStatus).toBe('error')
      expect(stores.recipes.collection).toEqual([household()])
    })

    describe('syncIfStale', () => {
      beforeEach(() => {
        vi.useFakeTimers({ toFake: ['Date'] })
        vi.setSystemTime(new Date('2026-12-19T10:00:00Z'))
      })

      it('syncs when there was no sync yet', async () => {
        const { stores, services } = setup()
        services.recipes.collection.mockResolvedValue([household()])

        await stores.recipes.syncIfStale()

        expect(services.recipes.collection).toHaveBeenCalledTimes(1)
        expect(stores.recipes.collection).toEqual([household()])
      })

      it('syncs again only when the last successful sync is older than a minute', async () => {
        const { stores, services } = setup()
        services.recipes.collection.mockResolvedValue([])
        await stores.recipes.sync()

        vi.advanceTimersByTime(COLLECTION_MAX_AGE_MS)
        await stores.recipes.syncIfStale()
        expect(services.recipes.collection).toHaveBeenCalledTimes(1)

        vi.advanceTimersByTime(1)
        await stores.recipes.syncIfStale()
        expect(services.recipes.collection).toHaveBeenCalledTimes(2)
      })

      it('counts the minute from when the last sync was done', async () => {
        const { stores, services } = setup()
        const answer = deferred<RecipeSummary[]>()
        services.recipes.collection.mockReturnValueOnce(answer.promise).mockResolvedValue([])
        const syncing = stores.recipes.sync()
        vi.advanceTimersByTime(30_000)
        answer.resolve([])
        await syncing

        vi.advanceTimersByTime(40_000)
        await stores.recipes.syncIfStale()

        expect(services.recipes.collection).toHaveBeenCalledTimes(1)
      })

      it('syncs after a first sync that failed', async () => {
        const { stores, services } = setup()
        services.recipes.collection.mockRejectedValueOnce(offline()).mockResolvedValue([])
        await stores.recipes.sync()

        await stores.recipes.syncIfStale()

        expect(services.recipes.collection).toHaveBeenCalledTimes(2)
        expect(stores.recipes.collectionStatus).toBe('ready')
      })

      // The minute only saves duplicate requests; it does not hold on to a
      // failure.
      it('syncs again within the minute after a sync that failed', async () => {
        const { stores, services } = setup()
        services.recipes.collection
          .mockResolvedValueOnce([])
          .mockRejectedValueOnce(offline())
          .mockResolvedValue([household()])
        await stores.recipes.sync()
        vi.advanceTimersByTime(20_000)
        await stores.recipes.sync()
        expect(stores.recipes.collectionStatus).toBe('error')

        vi.advanceTimersByTime(10_000)
        await stores.recipes.syncIfStale()

        expect(services.recipes.collection).toHaveBeenCalledTimes(3)
        expect(stores.recipes.collectionStatus).toBe('ready')
        expect(stores.recipes.collection).toEqual([household()])
      })

      it('joins a sync that runs already', async () => {
        const { stores, services } = setup()
        const answer = deferred<RecipeSummary[]>()
        services.recipes.collection.mockReturnValueOnce(answer.promise)

        const syncing = stores.recipes.sync()
        const joined = stores.recipes.syncIfStale()
        answer.resolve([household()])
        await Promise.all([syncing, joined])

        expect(services.recipes.collection).toHaveBeenCalledTimes(1)
      })
    })

    describe('household events', () => {
      it.each([groupChanged, groupRemoved])('syncs again after $type', async (message) => {
        const { stores, services, events } = setup()
        services.recipes.collection.mockResolvedValueOnce([]).mockResolvedValueOnce([household()])
        await stores.recipes.sync()

        events.emit(message)
        await flushPromises()

        expect(services.recipes.collection).toHaveBeenCalledTimes(2)
        expect(stores.recipes.collection).toEqual([household()])
      })

      it('does nothing before the first sync (e.g. without recipes on the server)', async () => {
        const { services, events } = setup()

        events.emit(groupChanged)
        events.emit(groupRemoved)
        await flushPromises()

        expect(services.recipes.collection).not.toHaveBeenCalled()
      })

      it('syncs once more after a running sync, for a burst of events', async () => {
        const { stores, services, events } = setup()
        services.recipes.collection.mockResolvedValueOnce([])
        await stores.recipes.sync()
        const running = deferred<RecipeSummary[]>()
        services.recipes.collection
          .mockReturnValueOnce(running.promise)
          .mockResolvedValueOnce([household()])
        const syncing = stores.recipes.sync()

        // The running sync may have asked before the change: one more after it.
        events.emit(groupChanged)
        events.emit(groupChanged)
        events.emit(groupRemoved)
        running.resolve([])
        await syncing
        await flushPromises()

        expect(services.recipes.collection).toHaveBeenCalledTimes(3)
        expect(stores.recipes.collection).toEqual([household()])
      })

      it('syncs once more for an event during the follow-up sync', async () => {
        const { stores, services, events } = setup()
        services.recipes.collection.mockResolvedValueOnce([])
        await stores.recipes.sync()
        const running = deferred<RecipeSummary[]>()
        const followUp = deferred<RecipeSummary[]>()
        services.recipes.collection
          .mockReturnValueOnce(running.promise)
          .mockReturnValueOnce(followUp.promise)
          .mockResolvedValueOnce([household()])
        const syncing = stores.recipes.sync()
        events.emit(groupChanged)
        running.resolve([])
        await syncing
        await flushPromises()
        expect(services.recipes.collection).toHaveBeenCalledTimes(3)

        // The follow-up may have asked before this change as well.
        events.emit(groupRemoved)
        followUp.resolve([])
        await flushPromises()

        expect(services.recipes.collection).toHaveBeenCalledTimes(4)
        expect(stores.recipes.collection).toEqual([household()])
      })
    })
  })

  describe('bookmarks', () => {
    const BEN = { id: 'u2', displayName: 'Ben', avatarUrl: null }
    const H1 = '0190a8c4-0000-7000-8000-0000000000f1'
    const S1 = '0190a8c4-0000-7000-8000-0000000000f2'
    const SAVED_AT = '2026-01-05T10:00:00Z'
    const theirs = (id: string) => recipe({ id, author: BEN })
    // Of a household, with and without a bookmark; S1 is only bookmarked.
    const household = () => summary(recipe({ id: H1, author: BEN }), ['household'])
    const householdSaved = () => ({
      ...summary(recipe({ id: H1, author: BEN, saved: true }), ['household', 'saved']),
      savedAt: SAVED_AT,
    })
    const onlySaved = () => ({
      ...summary(recipe({ id: S1, author: BEN, saved: true }), ['saved']),
      savedAt: SAVED_AT,
    })

    async function synced(...summaries: RecipeSummary[]) {
      const context = setup()
      context.services.recipes.save.mockResolvedValue(undefined)
      context.services.recipes.unsave.mockResolvedValue(undefined)
      context.services.recipes.collection.mockResolvedValueOnce(summaries)
      await context.stores.recipes.sync()
      return context
    }

    it('bookmarks a recipe: in the collection at once, then as the server says', async () => {
      const { stores, services } = await synced(household())
      const next = deferred<RecipeSummary[]>()
      services.recipes.collection.mockReturnValueOnce(next.promise)

      await expect(stores.recipes.setSaved(theirs(H1), true)).resolves.toBe(true)

      expect(services.recipes.save).toHaveBeenCalledWith(H1)
      expect(services.recipes.collection).toHaveBeenCalledTimes(2)
      expect(stores.recipes.collection).toEqual([
        { ...householdSaved(), savedAt: expect.any(String) },
      ])
      next.resolve([householdSaved()])
      await flushPromises()
      expect(stores.recipes.collection).toEqual([householdSaved()])
    })

    it('takes a bookmark away: a recipe there only for it leaves, another one stays', async () => {
      const { stores, services } = await synced(householdSaved(), onlySaved())
      services.recipes.collection.mockReturnValue(deferred<RecipeSummary[]>().promise)

      await stores.recipes.setSaved(theirs(H1), false)
      await stores.recipes.setSaved(theirs(S1), false)

      expect(services.recipes.unsave.mock.calls).toEqual([[H1], [S1]])
      expect(stores.recipes.collection).toEqual([household()])
    })

    it('does not let the older answer of a running sync undo it, and asks once more', async () => {
      const { stores, services } = await synced(householdSaved(), onlySaved())
      const running = deferred<RecipeSummary[]>()
      const followUp = deferred<RecipeSummary[]>()
      services.recipes.collection
        .mockReturnValueOnce(running.promise)
        .mockReturnValueOnce(followUp.promise)
      const syncing = stores.recipes.sync()
      await stores.recipes.setSaved(theirs(S1), false)
      await stores.recipes.setSaved(theirs(H1), false)

      running.resolve([householdSaved(), onlySaved()])
      await syncing
      await flushPromises()

      expect(stores.recipes.collection).toEqual([household()])
      expect(services.recipes.collection).toHaveBeenCalledTimes(3)

      // Asked afterwards: the server is right, e.g. bookmarked on another device.
      followUp.resolve([householdSaved()])
      await flushPromises()
      expect(stores.recipes.collection).toEqual([householdSaved()])
      expect(services.recipes.collection).toHaveBeenCalledTimes(3)
    })

    it('does not sync before the first sync', async () => {
      const { stores, services } = setup()
      services.recipes.save.mockResolvedValue(undefined)

      await expect(stores.recipes.setSaved(theirs(H1), true)).resolves.toBe(true)
      await flushPromises()

      expect(services.recipes.collection).not.toHaveBeenCalled()
    })

    it('sends requests for the same recipe one after the other', async () => {
      const { stores, services } = await synced(household())
      services.recipes.collection.mockResolvedValue([household()])
      const saving = deferred<void>()
      services.recipes.save.mockReturnValueOnce(saving.promise)

      const first = stores.recipes.setSaved(theirs(H1), true)
      const second = stores.recipes.setSaved(theirs(H1), false)
      await flushPromises()
      expect(services.recipes.unsave).not.toHaveBeenCalled()

      // Also after a failure.
      saving.reject(apiError('INTERNAL', 500))
      await expect(first).rejects.toMatchObject({ code: 'INTERNAL' })
      await expect(second).resolves.toBe(true)
      expect(services.recipes.unsave).toHaveBeenCalledTimes(1)
    })

    it('loads a recipe only after its running request, so the answer has it', async () => {
      const { stores, services } = await synced(household())
      const saving = deferred<void>()
      services.recipes.save.mockReturnValueOnce(saving.promise)
      services.recipes.collection.mockResolvedValue([householdSaved()])
      services.recipes.get.mockResolvedValue(recipe({ id: H1, author: BEN, saved: true }))
      const done = stores.recipes.setSaved(theirs(H1), true)

      const fetched = stores.recipes.fetch(H1)
      await flushPromises()
      expect(services.recipes.get).not.toHaveBeenCalled()

      saving.resolve()
      await done
      await expect(fetched).resolves.toMatchObject({ id: H1, saved: true })
    })

    it('changes nothing when it fails', async () => {
      const { stores, services } = await synced(household())
      services.recipes.save.mockRejectedValue(apiError('TOO_MANY_RECIPE_SAVES', 409))

      await expect(stores.recipes.setSaved(theirs(H1), true)).rejects.toMatchObject({
        code: 'TOO_MANY_RECIPE_SAVES',
      })
      await flushPromises()

      expect(stores.recipes.collection).toEqual([household()])
      expect(services.recipes.collection).toHaveBeenCalledTimes(1)
    })

    it('syncs when the recipe is gone, so it leaves the collection', async () => {
      const { stores, services } = await synced(household())
      services.recipes.save.mockRejectedValue(apiError('RECIPE_NOT_FOUND', 404))
      services.recipes.collection.mockResolvedValueOnce([])

      await expect(stores.recipes.setSaved(theirs(H1), true)).rejects.toMatchObject({
        code: 'RECIPE_NOT_FOUND',
      })
      await flushPromises()

      expect(stores.recipes.collection).toEqual([])
    })

    it('asks again at the next chance when the answer got lost: it may have arrived', async () => {
      const { stores, services } = await synced(household())
      services.recipes.save.mockRejectedValue(offline())
      services.recipes.collection.mockResolvedValueOnce([householdSaved()])

      await expect(stores.recipes.setSaved(theirs(H1), true)).rejects.toMatchObject({
        code: ERROR_CODE_NETWORK,
      })
      // Within the minute, where it would not ask otherwise.
      await stores.recipes.syncIfStale()

      expect(stores.recipes.collection).toEqual([householdSaved()])
    })

    it('asks once more when the answer got lost while a sync ran', async () => {
      const { stores, services } = await synced(household())
      const running = deferred<RecipeSummary[]>()
      services.recipes.save.mockRejectedValue(offline())
      services.recipes.collection
        .mockReturnValueOnce(running.promise)
        .mockResolvedValueOnce([householdSaved()])
      const syncing = stores.recipes.sync()

      await expect(stores.recipes.setSaved(theirs(H1), true)).rejects.toMatchObject({
        code: ERROR_CODE_NETWORK,
      })
      expect(services.recipes.collection).toHaveBeenCalledTimes(2)

      // Asked before the bookmark arrived.
      running.resolve([household()])
      await syncing
      await flushPromises()

      expect(services.recipes.collection).toHaveBeenCalledTimes(3)
      expect(stores.recipes.collection).toEqual([householdSaved()])
    })

    it.each(['resolves', 'rejects'] as const)(
      'leaves the next user alone when the request %s late',
      async (how) => {
        const user = ref<string | null>(ME)
        const { stores, services } = setup(() => user.value)
        services.recipes.collection.mockResolvedValue([household()])
        await stores.recipes.sync()
        const saving = deferred<void>()
        services.recipes.save.mockReturnValueOnce(saving.promise)
        const first = stores.recipes.setSaved(theirs(H1), true)
        const queued = stores.recipes.setSaved(theirs(H1), false)
        await flushPromises()

        user.value = 'u3'
        await flushPromises()
        await stores.recipes.sync()
        if (how === 'resolves') saving.resolve()
        else saving.reject(apiError('UNAUTHORIZED', 401))

        await expect(first).resolves.toBe(false)
        await expect(queued).resolves.toBe(false)
        await flushPromises()
        // Not sent in the name of the next user.
        expect(services.recipes.unsave).not.toHaveBeenCalled()
        expect(stores.recipes.collection).toEqual([household()])
        expect(services.recipes.collection).toHaveBeenCalledTimes(2)
      },
    )
  })

  describe('loadLocal', () => {
    it('reads the stored recipes and drafts without the network', async () => {
      const { stores, services, storage } = setup()
      const draftOnly = storedDraft({ id: R2, baseSeq: null })
      storage.readRecipes.mockResolvedValueOnce([recipe()])
      storage.readRecipeDrafts.mockResolvedValueOnce([draftOnly])

      await stores.recipes.loadLocal()

      expect(stores.recipes.mine.map((entry) => entry.id).sort()).toEqual([R1, R2].sort())
      expect(stores.recipes.draft(R2)).toEqual(draftOnly)
      // Not a sync: nothing asked, and the state is not ready.
      expect(services.recipes.collection).not.toHaveBeenCalled()
      expect(services.recipes.get).not.toHaveBeenCalled()
      expect(stores.recipes.status).toBe('idle')
    })

    it('reads only once per user, also when sync, fetch or startEdit follow', async () => {
      const { stores, services, storage } = setup()
      services.recipes.collection.mockRejectedValue(offline())

      await Promise.all([stores.recipes.loadLocal(), stores.recipes.loadLocal()])
      await stores.recipes.sync()
      await stores.recipes.startEdit(R1)

      expect(storage.readRecipes).toHaveBeenCalledTimes(1)
      expect(storage.readRecipeDrafts).toHaveBeenCalledTimes(2) // once more by startEdit
    })
  })

  describe('mine', () => {
    it('lists recipes and drafts once per ID, newest change first', async () => {
      const { stores, services, storage } = setup()
      const older = recipe({ id: R1, updatedAt: '2026-01-01T10:00:00Z' })
      const newer = recipe({ id: R2, updatedAt: '2026-01-03T10:00:00Z' })
      const draftOnly = storedDraft({ id: 'd1', baseSeq: null, updatedAt: '2026-01-02T10:00:00Z' })
      const draftOfOlder = storedDraft({ id: R1, updatedAt: '2026-01-04T10:00:00Z' })
      storage.readRecipes.mockResolvedValueOnce([older, newer])
      storage.readRecipeDrafts.mockResolvedValueOnce([draftOnly, draftOfOlder])
      services.recipes.collection.mockRejectedValueOnce(offline())

      await stores.recipes.sync()

      expect(stores.recipes.mine).toEqual([
        { id: R1, recipe: older, draft: draftOfOlder },
        { id: R2, recipe: newer, draft: null },
        { id: 'd1', recipe: null, draft: draftOnly },
      ])
    })
  })

  describe('user change', () => {
    it('drops everything and writes nothing for the next user', async () => {
      const userId = ref<string | null>(ME)
      const { stores, storage } = setup(() => userId.value)
      const { id } = stores.recipes.startNew()
      stores.recipes.updateDraft(id, content('Secret'))

      userId.value = 'u2'
      await flushPromises()

      expect(stores.recipes.mine).toEqual([])
      expect(stores.recipes.status).toBe('idle')
      // Written for the previous user only, while it was theirs.
      expect(storage.writeRecipeDraft.mock.calls.map(([user]) => user)).not.toContain('u2')
    })

    it('drops writes not done yet on reset', async () => {
      const { stores, storage } = setup()
      const { id } = stores.recipes.startNew()

      stores.recipes.updateDraft(id, content('Secret'))
      stores.recipes.reset()
      await flushPromises()

      expect(storage.writeRecipeDraft).not.toHaveBeenCalled()
    })

    it('drops a late save answer', async () => {
      const userId = ref<string | null>(ME)
      const { stores, services, storage } = setup(() => userId.value)
      const { id } = stores.recipes.startNew()
      const answer = deferred<Recipe>()
      services.recipes.create.mockReturnValueOnce(answer.promise)
      const saving = stores.recipes.saveDraft(id)
      await flushPromises()

      userId.value = 'u2'
      await flushPromises()
      answer.resolve(stored(id, emptyRecipeContent(), 1))
      await saving
      await flushPromises()

      expect(stores.recipes.mine).toEqual([])
      expect(storage.writeRecipes).not.toHaveBeenCalled()
    })

    it('drops a late sync answer', async () => {
      const userId = ref<string | null>(ME)
      const { stores, services } = setup(() => userId.value)
      const collection = deferred<RecipeSummary[]>()
      services.recipes.collection.mockReturnValueOnce(collection.promise)
      services.recipes.getMany.mockResolvedValue([recipe()])
      const syncing = stores.recipes.sync()

      userId.value = 'u2'
      await flushPromises()
      collection.resolve([summary(recipe())])
      await syncing

      expect(stores.recipes.mine).toEqual([])
      expect(stores.recipes.status).toBe('idle')
    })

    it('empties the collection', async () => {
      const userId = ref<string | null>(ME)
      const { stores, services } = setup(() => userId.value)
      const household = summary(recipe({ id: 'h1' }), ['household'])
      services.recipes.collection.mockResolvedValueOnce([household])
      await stores.recipes.sync()

      userId.value = 'u2'
      await flushPromises()

      expect(stores.recipes.collection).toEqual([])
      expect(stores.recipes.collectionStatus).toBe('idle')
    })

    it('does not fill the collection of the next user with a late answer', async () => {
      const userId = ref<string | null>(ME)
      const { stores, services } = setup(() => userId.value)
      const late = deferred<RecipeSummary[]>()
      services.recipes.collection.mockReturnValueOnce(late.promise)
      const syncing = stores.recipes.sync()

      userId.value = 'u2'
      await flushPromises()
      late.resolve([summary(recipe({ id: 'h1' }), ['household'])])
      await syncing

      expect(stores.recipes.collection).toEqual([])
      expect(stores.recipes.collectionStatus).toBe('idle')
    })

    it('lets the next user sync at once, without waiting a minute', async () => {
      const userId = ref<string | null>(ME)
      const { stores, services } = setup(() => userId.value)
      services.recipes.collection.mockResolvedValue([])
      await stores.recipes.sync()

      userId.value = 'u2'
      await flushPromises()
      await stores.recipes.syncIfStale()

      expect(services.recipes.collection).toHaveBeenCalledTimes(2)
    })

    it('does not sync for the next user after an event of the previous one', async () => {
      const userId = ref<string | null>(ME)
      const { stores, services, events } = setup(() => userId.value)
      services.recipes.collection.mockResolvedValueOnce([])
      await stores.recipes.sync()
      const running = deferred<RecipeSummary[]>()
      services.recipes.collection.mockReturnValueOnce(running.promise)
      const syncing = stores.recipes.sync()
      events.emit({ type: 'groupChanged', payload: { groupId: 'g1', actorId: 'u3' } })

      userId.value = 'u2'
      await flushPromises()
      running.resolve([])
      await syncing
      await flushPromises()

      expect(services.recipes.collection).toHaveBeenCalledTimes(2)
    })

    it('lets a late end of the previous sync not start a second one for the next user', async () => {
      const userId = ref<string | null>(ME)
      const { stores, services } = setup(() => userId.value)
      const previous = deferred<RecipeSummary[]>()
      const next = deferred<RecipeSummary[]>()
      services.recipes.collection
        .mockReturnValueOnce(previous.promise)
        .mockReturnValueOnce(next.promise)
      const syncingPrevious = stores.recipes.sync()
      userId.value = 'u2'
      await flushPromises()
      const syncingNext = stores.recipes.sync()

      previous.resolve([])
      await syncingPrevious
      const joined = stores.recipes.sync()
      next.resolve([])
      await Promise.all([syncingNext, joined])

      expect(services.recipes.collection).toHaveBeenCalledTimes(2)
    })
  })
})

// The store on the real localData (fake-indexeddb): what a reload brings
// back, and how saving goes on from there.
describe('recipes store: after a reload', () => {
  // A small server: create answers an existing recipe unchanged (200),
  // replace checks baseSeq. loseNextAnswer() applies the next request but
  // loses its answer, like a connection that drops.
  function fakeServer() {
    const held = new Map<string, Recipe>()
    let lose = false
    const answer = (r: Recipe): Promise<Recipe> => {
      if (!lose) return Promise.resolve(structuredClone(r))
      lose = false
      return Promise.reject(offline())
    }
    const notFound = () => Promise.reject(apiError('RECIPE_NOT_FOUND', 404))
    const service: RecipesService = {
      create: vi.fn(({ id, recipe: c }) => {
        const existing = held.get(id!)
        if (existing) return answer(existing)
        held.set(id!, stored(id!, c, 1))
        return answer(held.get(id!)!)
      }),
      get: vi.fn((id: string) => (held.has(id) ? answer(held.get(id)!) : notFound())),
      replace: vi.fn((id: string, baseSeq: number, c: RecipeContent) => {
        const existing = held.get(id)
        if (!existing) return notFound()
        if (existing.serverSeq !== baseSeq) {
          return Promise.reject(apiError('RECIPE_OUTDATED', 409))
        }
        held.set(id, {
          ...stored(id, c, existing.serverSeq + 1),
          updatedAt: '2026-01-03T10:00:00Z',
        })
        return answer(held.get(id)!)
      }),
      getMany: vi.fn(() => Promise.resolve([])),
      collection: vi.fn(() => Promise.resolve([])),
      remove: vi.fn(() => Promise.resolve()),
      save: vi.fn(() => Promise.resolve()),
      unsave: vi.fn(() => Promise.resolve()),
      putImage: vi.fn(() => notFound()),
      setImageCrop: vi.fn(() => notFound()),
      removeImage: vi.fn(() => notFound()),
    }
    return {
      service,
      held,
      loseNextAnswer: () => {
        lose = true
      },
    }
  }

  // One run of the app: a new connection to the same IndexedDB and a new
  // store, as after a reload.
  const opened: { $dispose(): void }[] = []
  function openApp(service: RecipesService) {
    const data = createLocalData()
    const store = defineRecipesStore(service, () => ME, data)(createPinia())
    opened.push(store)
    return { store, data }
  }

  // Waits until the writes the store scheduled are done: a read on the same
  // connection runs after them.
  async function written(data: LocalData) {
    await flushPromises()
    await data.readRecipeDrafts(ME)
  }

  // The content of every object store, read past LocalData.
  async function readAllStores(): Promise<Record<string, unknown[]>> {
    const database = await new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(LOCAL_DATA_DB_NAME)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error)
    })
    const names = [...database.objectStoreNames]
    const tx = database.transaction(names, 'readonly')
    const entries = await Promise.all(
      names.map(
        (name) =>
          new Promise<[string, unknown[]]>((resolve, reject) => {
            const req = tx.objectStore(name).getAll()
            req.onsuccess = () => resolve([name, req.result])
            req.onerror = () => reject(req.error)
          }),
      ),
    )
    database.close()
    return Object.fromEntries(entries)
  }

  beforeEach(async () => {
    vi.stubGlobal('indexedDB', new IDBFactory())
    await createLocalData().claim(makeUser({ id: ME }))
  })

  afterEach(() => {
    for (const store of opened.splice(0)) store.$dispose()
    vi.unstubAllGlobals()
  })

  it('keeps a copy as it was started, and its original after a lost answer', async () => {
    const server = fakeServer()
    const first = openApp(server.service)
    const { id } = first.store.startCopy(recipe({ id: R2, title: 'Lasagne' }))
    await written(first.data)

    const second = openApp(server.service)
    const draft = await second.store.startEdit(id)
    expect(draft).toMatchObject({
      baseSeq: null,
      copiedFromId: R2,
      content: { title: 'Lasagne', visibility: 'private' },
    })
    server.loseNextAnswer()
    await expect(second.store.saveDraft(id)).resolves.toEqual({ kind: 'offline' })
    await written(second.data)

    const third = openApp(server.service)
    await third.store.startEdit(id)
    await expect(third.store.saveDraft(id)).resolves.toMatchObject({ kind: 'saved' })
    await written(third.data)

    const sent = vi.mocked(server.service.create).mock.calls.map(([req]) => req.copiedFromId)
    expect(sent).toEqual([R2, R2])
    expect(server.held.size).toBe(1)
    await expect(third.data.readRecipeDrafts(ME)).resolves.toEqual([])
  })

  it('keeps an image taken from the collection on the device', async () => {
    const server = fakeServer()
    const image = makeRecipeImage({ id: 'b' })
    const first = openApp(server.service)
    vi.mocked(server.service.get).mockResolvedValueOnce(recipe())
    await first.store.fetch(R1)
    vi.mocked(server.service.collection).mockResolvedValueOnce([
      summary(recipe({ image, imageSeq: 8 })),
    ])
    await first.store.sync()
    await written(first.data)

    const second = openApp(server.service)
    await second.store.loadLocal()

    expect(second.store.get(R1)).toEqual(recipe({ image, imageSeq: 8 }))
  })

  it('keeps the collection in memory only: just the names of it reach IndexedDB', async () => {
    const server = fakeServer()
    const own = recipe({ id: R1, title: 'Linsensuppe' })
    server.held.set(R1, own)
    vi.mocked(server.service.getMany).mockResolvedValueOnce([own])
    const household = summary(
      recipe({
        id: R2,
        title: 'Kürbiscurry',
        author: { id: 'u2', displayName: 'Ben', avatarUrl: null },
      }),
      ['household'],
    )
    vi.mocked(server.service.collection).mockResolvedValueOnce([summary(own), household])
    const first = openApp(server.service)
    await first.store.sync()
    await written(first.data)
    expect(first.store.collection).toEqual([summary(own), household])

    // Every store of the database, not only the one for recipes: the own
    // recipe is there, of the household one its ID and name (#527).
    const { recipeTitles, ...others } = await readAllStores()
    expect(recipeTitles).toEqual([[{ id: R2, title: 'Kürbiscurry' }]])
    const everything = JSON.stringify(others)
    expect(everything).toContain(R1)
    expect(everything).not.toContain(R2)
    expect(everything).not.toContain('Kürbiscurry')

    const second = openApp(server.service)
    await second.store.loadLocal()
    expect(second.store.collectionStatus).toBe('idle')
    expect(second.store.mine.map((e) => e.id)).toEqual([R1])
  })

  it('throws away an unchanged draft of a recipe deleted elsewhere, also on the device', async () => {
    const server = fakeServer()
    const own = stored(R1, content('Pfannkuchen'), 4)
    server.held.set(R1, own)
    const first = openApp(server.service)
    await first.store.fetch(R1)
    await first.store.startEdit(R1)
    // As the editor stores it on a change of screen: the same content.
    first.store.updateDraft(R1, contentOf(own), { v: 1, screen: 'steps', active: 0, line: '' })
    await written(first.data)
    expect(await first.data.readRecipeDrafts(ME)).toHaveLength(1)

    // Deleted on another device; this one syncs after a reload.
    server.held.delete(R1)
    const second = openApp(server.service)
    await second.store.sync()
    await written(second.data)

    expect(second.store.mine).toEqual([])
    expect(await second.data.readRecipeDrafts(ME)).toEqual([])
    expect(await second.data.readRecipes(ME)).toEqual([])
  })

  it('keeps a change another tab stored after this one read the drafts', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const server = fakeServer()
    const own = stored(R1, content('Pfannkuchen'), 4)
    server.held.set(R1, own)
    // Left on the device unchanged, e.g. the app closed without leave guard.
    vi.setSystemTime('2026-01-02T10:00:00Z')
    const first = openApp(server.service)
    await first.store.fetch(R1)
    await first.store.startEdit(R1)
    first.store.updateDraft(R1, contentOf(own), { v: 1, screen: 'steps', active: 0, line: '' })
    await written(first.data)

    // Tab B shows the list with the unchanged draft in memory.
    const tabB = openApp(server.service)
    await tabB.store.loadLocal()
    expect(tabB.store.draft(R1)).not.toBeNull()
    // Tab A edits the recipe; the change is on the device.
    vi.setSystemTime('2026-01-02T10:05:00Z')
    const tabA = openApp(server.service)
    await tabA.store.startEdit(R1)
    tabA.store.updateDraft(R1, content('Crêpes'))
    await written(tabA.data)

    // Deleted on another device; tab B syncs.
    server.held.delete(R1)
    await tabB.store.sync()
    await written(tabB.data)

    expect(tabB.store.get(R1)).toBeNull()
    const drafts = await tabB.data.readRecipeDrafts(ME)
    expect(drafts?.map((d) => d.content.title)).toEqual(['Crêpes'])
  })

  it('brings back a new recipe whose create answer got lost, and saving it counts', async () => {
    const server = fakeServer()
    const first = openApp(server.service)
    const { id } = first.store.startNew()
    first.store.updateDraft(id, content('Pfannkuchen'))
    server.loseNextAnswer()
    await expect(first.store.saveDraft(id)).resolves.toEqual({ kind: 'offline' })
    await written(first.data)

    const second = openApp(server.service)
    const draft = await second.store.startEdit(id)
    expect(draft).toMatchObject({ id, baseSeq: null, content: content('Pfannkuchen') })
    const result = await second.store.saveDraft(id)
    await written(second.data)

    expect(result).toEqual({ kind: 'saved', recipe: server.held.get(id) })
    expect(server.service.replace).not.toHaveBeenCalled()
    expect(second.store.draft(id)).toBeNull()
    expect(await second.data.readRecipeDrafts(ME)).toEqual([])
    expect(await second.data.readRecipes(ME)).toEqual([server.held.get(id)])
  })

  it('replaces a lost create with what was written after it, after a reload', async () => {
    const server = fakeServer()
    const first = openApp(server.service)
    const { id } = first.store.startNew()
    first.store.updateDraft(id, content('Pfannkuchen'))
    server.loseNextAnswer()
    await first.store.saveDraft(id)
    first.store.updateDraft(id, content('Pfannkuchen mit Zucker'))
    await written(first.data)

    const second = openApp(server.service)
    await second.store.startEdit(id)
    const result = await second.store.saveDraft(id)
    await written(second.data)

    expect(result).toMatchObject({ kind: 'saved', recipe: { title: 'Pfannkuchen mit Zucker' } })
    expect(server.held.get(id)?.title).toBe('Pfannkuchen mit Zucker')
    expect(await second.data.readRecipeDrafts(ME)).toEqual([])
  })

  it('brings back a change whose replace answer got lost, and saving it counts', async () => {
    const server = fakeServer()
    server.held.set(R1, stored(R1, content('Pfannkuchen'), 4))
    const first = openApp(server.service)
    await first.store.fetch(R1)
    await first.store.startEdit(R1)
    first.store.updateDraft(R1, content('Crêpes'))
    server.loseNextAnswer()
    await expect(first.store.saveDraft(R1)).resolves.toEqual({ kind: 'offline' })
    await written(first.data)

    const second = openApp(server.service)
    const draft = await second.store.startEdit(R1)
    expect(draft).toMatchObject({ baseSeq: 4, content: content('Crêpes') })
    // The replace arrived: baseSeq 4 is outdated, the newest version says the same.
    const result = await second.store.saveDraft(R1)
    await written(second.data)

    expect(result).toMatchObject({ kind: 'saved', recipe: { serverSeq: 5, title: 'Crêpes' } })
    expect(second.store.get(R1)).toMatchObject({ serverSeq: 5 })
    expect(await second.data.readRecipeDrafts(ME)).toEqual([])
    expect(await second.data.readRecipes(ME)).toEqual([server.held.get(R1)])
  })
})
