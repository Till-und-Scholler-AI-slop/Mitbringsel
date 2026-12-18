import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'

import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import { contentOf, emptyRecipeContent, type RecipeDraft } from '@/services/recipeContent'
import { makeRecipe } from '@/test/fixtures'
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
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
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

        await expect(stores.recipes.saveDraft(R1, { overwrite: true })).resolves.toEqual({
          kind: 'saved',
          recipe: answer,
        })
        expect(services.recipes.replace).toHaveBeenLastCalledWith(R1, 9, content('Crêpes'))
        expect(stores.recipes.draft(R1)).toBeNull()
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

      it('saves the draft as a new recipe with a new ID, the same one on every try', async () => {
        const { stores, services } = await withRecipe()
        await stores.recipes.startEdit(R1)
        stores.recipes.updateDraft(R1, content('Crêpes'))
        services.recipes.replace.mockRejectedValueOnce(apiError('RECIPE_NOT_FOUND', 404))
        await stores.recipes.saveDraft(R1)
        services.recipes.create.mockRejectedValueOnce(offline())

        await expect(stores.recipes.saveDraft(R1, { asNew: true })).resolves.toEqual({
          kind: 'offline',
        })
        const newId = services.recipes.create.mock.calls[0]![0].id!
        expect(newId).toMatch(UUIDV7)
        expect(newId).not.toBe(R1)

        const answer = stored(newId, content('Crêpes'), 11)
        services.recipes.create.mockResolvedValueOnce(answer)
        await expect(stores.recipes.saveDraft(R1, { asNew: true })).resolves.toEqual({
          kind: 'saved',
          recipe: answer,
        })

        expect(services.recipes.create).toHaveBeenLastCalledWith({
          id: newId,
          recipe: content('Crêpes'),
        })
        expect(stores.recipes.get(newId)).toEqual(answer)
        expect(stores.recipes.draft(R1)).toBeNull()
        expect(stores.recipes.mine.map((e) => e.id)).toEqual([newId])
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

    it('refuses to save a draft that does not exist', async () => {
      const { stores } = setup()

      await expect(stores.recipes.saveDraft(R1)).rejects.toThrow(R1)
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

    it('removes the local copy of a recipe that is gone, not its draft', async () => {
      const { stores, services } = setup()
      services.recipes.get.mockResolvedValueOnce(recipe())
      await stores.recipes.fetch(R1)
      await stores.recipes.startEdit(R1)
      services.recipes.get.mockRejectedValueOnce(apiError('RECIPE_NOT_FOUND', 404))

      await expect(stores.recipes.fetch(R1)).resolves.toBeNull()

      expect(stores.recipes.get(R1)).toBeNull()
      expect(stores.recipes.draft(R1)).not.toBeNull()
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

    it('never touches drafts', async () => {
      const { stores, services, storage } = setup()
      storage.readRecipeDrafts.mockResolvedValue([storedDraft()])
      services.recipes.collection.mockResolvedValueOnce([])

      await stores.recipes.sync()

      expect(stores.recipes.draft(R1)).toEqual(storedDraft())
      expect(storage.removeRecipeDraft).not.toHaveBeenCalled()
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
      await stores.recipes.fetch(R1)
      read.resolve([recipe({ serverSeq: 3 })])
      await syncing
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
  })
})
