import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { contentOf, emptyRecipeContent, type RecipeDraft } from '@/services/recipeContent'
import { makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter, deferred } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeContent, RecipeSummary } from '@/types/api'

import RecipesView from '../RecipesView.vue'

const ME = 'u1'

function recipe(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({ author: { id: ME, displayName: 'Lena', avatarUrl: null }, ...overrides })
}

function draft(overrides: Partial<RecipeDraft> = {}): RecipeDraft {
  return {
    id: 'd1',
    baseSeq: null,
    content: emptyRecipeContent(),
    editor: null,
    createdAt: '2026-01-02T10:00:00Z',
    updatedAt: '2026-01-02T10:00:00Z',
    ...overrides,
  }
}

// A recipe as the collection names it; by default an own one.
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
  }
}

function content(overrides: Partial<RecipeContent>): RecipeContent {
  return { ...emptyRecipeContent(), ...overrides }
}

let fake: FakeStoresContext

beforeEach(() => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([])
  fake.services.recipes.collection.mockResolvedValue([])
  fake.services.recipes.getMany.mockResolvedValue([])
})

// Signs the user in, as the router guard does before the list opens.
async function signIn(recipes = true) {
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes } }))
  await fake.stores.auth.load()
}

let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.useRealTimers()
  vi.restoreAllMocks()
})

async function mountView(locale: 'de' | 'en' = 'en') {
  const router = createTestRouter()
  await router.push('/recipes')
  wrapper = mount(RecipesView, {
    global: { plugins: [createAppI18n([locale], null), router] },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

const tiles = (w: VueWrapper) => w.findAll('.grid > li')
const titles = (w: VueWrapper) => tiles(w).map((t) => t.get('a').text())
const tileTexts = (w: VueWrapper) =>
  tiles(w).map((t) => [
    t.get('a').text(),
    t
      .findAll('.mark')
      .map((m) => m.text())
      .join(),
  ])
const status = (w: VueWrapper) => w.find('[role="status"]')

describe('RecipesView', () => {
  describe('head', () => {
    it('names the area and leads back to the start page and to a new recipe', async () => {
      const w = await mountView()

      expect(w.get('h1').text()).toBe('My recipes')
      const back = w.get('a.back')
      expect(back.text()).toBe('Start')
      expect(back.attributes('href')).toBe('/')
      const add = w.get('a.new')
      expect(add.attributes('href')).toBe('/recipes/new')
      // Phone and desktop words in one link; CSS shows one of them.
      expect(add.findAll('span').map((s) => s.text())).toEqual(['New', 'New recipe'])
    })

    it('speaks German', async () => {
      const w = await mountView('de')

      expect(w.get('h1').text()).toBe('Meine Rezepte')
      expect(w.get('a.back').text()).toBe('Start')
      expect(
        w
          .get('a.new')
          .findAll('span')
          .map((s) => s.text()),
      ).toEqual(['Neu', 'Neues Rezept'])
    })
  })

  describe('tiles', () => {
    it('shows the own recipes and drafts as tiles, counted, with the note below', async () => {
      fake.storage.readRecipes.mockResolvedValueOnce([
        recipe({ id: 'r1', title: 'Linsencurry', visibility: 'households' }),
        recipe({ id: 'r2', title: 'Pfannkuchen', visibility: 'private' }),
      ])
      fake.storage.readRecipeDrafts.mockResolvedValueOnce([
        draft({ id: 'd1', content: content({ title: 'Shakshuka' }) }),
      ])

      const w = await mountView('de')

      expect(w.get('.count').text()).toBe('3 Rezepte')
      expect(tiles(w)).toHaveLength(3)
      expect(w.get('.note').text()).toBe(
        'Deine eigenen Rezepte liegen auch offline auf diesem Gerät.',
      )
    })

    it('counts one recipe in the singular', async () => {
      fake.storage.readRecipes.mockResolvedValueOnce([recipe({ id: 'r1' })])

      const w = await mountView()

      expect(w.get('.count').text()).toBe('1 recipe')
    })

    it('puts drafts never saved on top, then the newest recipe first', async () => {
      fake.storage.readRecipes.mockResolvedValueOnce([
        recipe({ id: 'r1', title: 'Alt', createdAt: '2026-01-01T10:00:00Z' }),
        // Changed last, but created in between: the creation counts.
        recipe({
          id: 'r2',
          title: 'Mitte',
          createdAt: '2026-01-02T10:00:00Z',
          updatedAt: '2026-01-09T10:00:00Z',
        }),
        recipe({ id: 'r3', title: 'Neu', createdAt: '2026-01-03T10:00:00Z' }),
      ])
      fake.storage.readRecipeDrafts.mockResolvedValueOnce([
        draft({
          id: 'd1',
          content: content({ title: 'Entwurf' }),
          createdAt: '2025-12-01T10:00:00Z',
        }),
      ])

      const w = await mountView()

      expect(titles(w)).toEqual(['Entwurf', 'Neu', 'Mitte', 'Alt'])
    })

    it('shows a draft of a recipe with the draft title and the mark "Draft"', async () => {
      fake.storage.readRecipes.mockResolvedValueOnce([
        recipe({ id: 'r1', title: 'Linsencurry', visibility: 'households' }),
      ])
      fake.storage.readRecipeDrafts.mockResolvedValueOnce([
        draft({ id: 'r1', baseSeq: 1, content: content({ title: 'Linsencurry mit Spinat' }) }),
      ])

      const w = await mountView()

      expect(tileTexts(w)).toEqual([['Linsencurry mit Spinat', 'Draft']])
      // Saved before: its read page, which offers to go on with the draft.
      expect(tiles(w)[0]!.get('a').attributes('href')).toBe('/recipes/r1')
    })

    it('names a change without a title after the recipe it changes', async () => {
      fake.storage.readRecipes.mockResolvedValueOnce([recipe({ id: 'r1', title: 'Linsencurry' })])
      fake.storage.readRecipeDrafts.mockResolvedValueOnce([
        draft({ id: 'r1', baseSeq: 1, content: content({ title: '' }) }),
      ])

      const w = await mountView()

      expect(tileTexts(w)).toEqual([['Linsencurry', 'Draft']])
    })

    it('marks no draft that says what the recipe says', async () => {
      // Opened and left without its leave guard, e.g. the app was closed.
      const saved = recipe({ id: 'r1', title: 'Linsencurry', steps: ['Kochen.'] })
      fake.storage.readRecipes.mockResolvedValueOnce([saved])
      fake.storage.readRecipeDrafts.mockResolvedValueOnce([
        draft({
          id: 'r1',
          baseSeq: saved.serverSeq,
          content: contentOf(saved),
          editor: { v: 1, screen: 'steps', active: 0, line: '' },
        }),
      ])

      const w = await mountView()

      expect(tileTexts(w)).toEqual([['Linsencurry', 'Private']])
    })

    it('opens a draft never saved in the editor, a saved recipe on the read page', async () => {
      fake.storage.readRecipes.mockResolvedValueOnce([
        recipe({ id: 'r1', createdAt: '2026-01-03T10:00:00Z' }),
        recipe({ id: 'r2', createdAt: '2026-01-02T10:00:00Z' }),
      ])
      fake.storage.readRecipeDrafts.mockResolvedValueOnce([
        draft({ id: 'd1', content: content({ title: 'Neu' }) }),
        draft({ id: 'r2', baseSeq: 1, content: content({ title: 'Geändert' }) }),
      ])

      const w = await mountView()

      expect(tiles(w).map((t) => t.get('a').attributes('href'))).toEqual([
        '/recipes/d1/edit',
        '/recipes/r1',
        '/recipes/r2',
      ])
    })

    it('shows only own recipes, not those of households or saved ones', async () => {
      await signIn()
      const own = recipe({ id: 'r1', title: 'Linsencurry' })
      const other = recipe({
        id: 'r9',
        title: 'Bananenbrot',
        author: { id: 'u2', displayName: 'Sophie', avatarUrl: null },
      })
      fake.storage.readRecipes.mockResolvedValueOnce([own])
      fake.services.recipes.collection.mockResolvedValueOnce([
        summary(own),
        summary(other, ['household', 'saved']),
      ])

      const w = await mountView()

      expect(titles(w)).toEqual(['Linsencurry'])
      expect(w.get('.count').text()).toBe('1 recipe')
    })
  })

  describe('loading and empty', () => {
    it('shows skeleton tiles under "Loading recipes" while the stored state is read', async () => {
      const read = deferred<Recipe[] | null>()
      fake.storage.readRecipes.mockReturnValueOnce(read.promise)

      const w = await mountView()

      expect(status(w).text()).toContain('Loading recipes')
      expect(w.get('.skeleton').attributes('aria-hidden')).toBe('true')
      expect(w.find('.empty-state').exists()).toBe(false)
      expect(w.find('.count').exists()).toBe(false)

      read.resolve([recipe({ id: 'r1', title: 'Linsencurry' })])
      await flushPromises()

      expect(status(w).exists()).toBe(false)
      expect(titles(w)).toEqual(['Linsencurry'])
    })

    it('offers a first recipe when there is no recipe at all', async () => {
      await signIn()
      const w = await mountView('de')

      const empty = w.get('.empty-state')
      expect(empty.get('h2').text()).toBe('Noch keine Rezepte')
      const action = empty.get('a')
      expect(action.text()).toBe('Erstes Rezept anlegen')
      expect(action.attributes('href')).toBe('/recipes/new')
      expect(w.find('.count').exists()).toBe(false)
      expect(w.find('.note').exists()).toBe(false)
    })

    it('says there is no own recipe yet when other areas have some', async () => {
      await signIn()
      const other = recipe({
        id: 'r9',
        author: { id: 'u2', displayName: 'Sophie', avatarUrl: null },
      })
      fake.services.recipes.collection.mockResolvedValueOnce([summary(other, ['household'])])

      const w = await mountView('de')

      const empty = w.get('.empty-state')
      expect(empty.get('h2').text()).toBe('Noch kein eigenes Rezept')
      expect(empty.get('a').text()).toBe('Rezept anlegen')
    })

    it('says in English what is empty', async () => {
      await signIn()
      const w = await mountView()

      expect(w.get('.empty-state h2').text()).toBe('No recipes yet')
      expect(w.get('.empty-state a').text()).toBe('Create your first recipe')
    })
  })

  describe('sync', () => {
    it('syncs once where the server serves recipes', async () => {
      await signIn()
      await mountView()

      expect(fake.services.recipes.collection).toHaveBeenCalledTimes(1)
    })

    it('syncs nothing where the server does not serve recipes', async () => {
      await signIn(false)
      await mountView()

      expect(fake.services.recipes.collection).not.toHaveBeenCalled()
    })

    it('syncs nothing offline', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      await signIn()
      await mountView()

      expect(fake.services.recipes.collection).not.toHaveBeenCalled()
    })

    it('syncs again on opening only after a minute', async () => {
      vi.useFakeTimers({ toFake: ['Date'] })
      vi.setSystemTime(new Date('2026-01-10T10:00:00Z'))
      await signIn()
      await fake.stores.recipes.sync()

      await mountView()
      wrapper!.unmount()
      expect(fake.services.recipes.collection).toHaveBeenCalledTimes(1)

      vi.setSystemTime(new Date('2026-01-10T10:01:01Z'))
      await mountView()

      expect(fake.services.recipes.collection).toHaveBeenCalledTimes(2)
    })

    it('joins a sync that runs already, e.g. after ready: one request', async () => {
      await signIn()
      const collection = deferred<RecipeSummary[]>()
      fake.services.recipes.collection.mockReturnValueOnce(collection.promise)
      const running = fake.stores.recipes.sync()

      await mountView()
      collection.resolve([])
      await running

      expect(fake.services.recipes.collection).toHaveBeenCalledTimes(1)
    })

    it('shows the stored recipes at once and adds those the sync brings', async () => {
      await signIn()
      const here = recipe({ id: 'r1', title: 'Linsencurry', createdAt: '2026-01-01T10:00:00Z' })
      const elsewhere = recipe({ id: 'r2', title: 'Brot', createdAt: '2026-01-05T10:00:00Z' })
      fake.storage.readRecipes.mockResolvedValueOnce([here])
      const collection = deferred<RecipeSummary[]>()
      fake.services.recipes.collection.mockReturnValueOnce(collection.promise)
      fake.services.recipes.getMany.mockResolvedValueOnce([elsewhere])

      const w = await mountView()

      expect(titles(w)).toEqual(['Linsencurry'])
      expect(status(w).exists()).toBe(false)

      collection.resolve([summary(elsewhere), summary(here)])
      await flushPromises()

      expect(fake.services.recipes.getMany).toHaveBeenCalledWith(['r2'])
      expect(titles(w)).toEqual(['Brot', 'Linsencurry'])
      // Written on another device, opened on its read page.
      expect(tiles(w)[0]!.get('a').attributes('href')).toBe('/recipes/r2')
    })

    it('shows the skeleton, not "no recipes", while an empty device syncs', async () => {
      await signIn()
      const elsewhere = recipe({ id: 'r2', title: 'Brot' })
      const collection = deferred<RecipeSummary[]>()
      fake.services.recipes.collection.mockReturnValueOnce(collection.promise)
      fake.services.recipes.getMany.mockResolvedValueOnce([elsewhere])

      const w = await mountView()

      expect(status(w).text()).toContain('Loading recipes')
      expect(w.find('.empty-state').exists()).toBe(false)

      collection.resolve([summary(elsewhere)])
      await flushPromises()

      expect(status(w).exists()).toBe(false)
      expect(titles(w)).toEqual(['Brot'])
    })

    it('says no own recipe, no error, when the sync fails on an empty device', async () => {
      await signIn()
      fake.services.recipes.collection.mockRejectedValueOnce(new Error('boom'))

      const w = await mountView()

      // Households may have recipes; without the collection it is not known.
      expect(w.get('.empty-state h2').text()).toBe('No recipe of your own yet')
      expect(w.find('[role="alert"]').exists()).toBe(false)
    })

    it('drops an unchanged draft of a recipe deleted elsewhere', async () => {
      await signIn()
      const gone = recipe({ id: 'r1', title: 'Linsencurry', steps: ['Kochen.'] })
      fake.storage.readRecipes.mockResolvedValueOnce([gone])
      fake.storage.readRecipeDrafts.mockResolvedValueOnce([
        draft({ id: 'r1', baseSeq: gone.serverSeq, content: contentOf(gone) }),
      ])
      const collection = deferred<RecipeSummary[]>()
      fake.services.recipes.collection.mockReturnValueOnce(collection.promise)

      const w = await mountView()

      expect(titles(w)).toEqual(['Linsencurry'])

      collection.resolve([])
      await flushPromises()

      expect(tiles(w)).toHaveLength(0)
    })

    it('drops a recipe deleted elsewhere, but keeps a changed draft of it', async () => {
      await signIn()
      const kept = recipe({ id: 'r1', title: 'Linsencurry', createdAt: '2026-01-01T10:00:00Z' })
      const gone = recipe({ id: 'r2', title: 'Brot' })
      const goneWithDraft = recipe({ id: 'r3', title: 'Suppe', createdAt: '2026-01-02T10:00:00Z' })
      fake.storage.readRecipes.mockResolvedValueOnce([kept, gone, goneWithDraft])
      fake.storage.readRecipeDrafts.mockResolvedValueOnce([
        draft({
          id: 'r3',
          baseSeq: goneWithDraft.serverSeq,
          content: content({ title: 'Suppe mit Brot' }),
        }),
      ])
      fake.services.recipes.collection.mockResolvedValueOnce([summary(kept)])

      const w = await mountView()

      expect(tileTexts(w)).toEqual([
        ['Suppe mit Brot', 'Draft'],
        ['Linsencurry', 'Private'],
      ])
      // Saving it again finds it gone and offers to keep it as a new recipe.
      expect(tiles(w)[0]!.get('a').attributes('href')).toBe('/recipes/r3/edit')
    })
  })

  describe('offline', () => {
    it('says that writing works and saving needs a connection, and offers a new recipe', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

      const w = await mountView('de')

      expect(w.get('.offline').text()).toContain(
        'Neue Rezepte schreiben geht, speichern erst mit Verbindung.',
      )
      expect(w.get('a.new').attributes('href')).toBe('/recipes/new')
      // Offline the collection is not loaded: households may have recipes.
      expect(w.get('.empty-state h2').text()).toBe('Noch kein eigenes Rezept')
    })
  })
})
