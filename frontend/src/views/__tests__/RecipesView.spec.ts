import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { contentOf, emptyRecipeContent, type RecipeDraft } from '@/services/recipeContent'
import { makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter, deferred } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeContent, RecipeIngredient, RecipeSummary } from '@/types/api'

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

// An own recipe as the collection names it.
function summary(r: Recipe): RecipeSummary {
  return {
    id: r.id,
    serverSeq: r.serverSeq,
    relations: ['mine'],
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

function ingredient(name: string): RecipeIngredient {
  return {
    name,
    quantity: null,
    unit: null,
    note: null,
    optional: false,
    section: null,
    step: null,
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

afterEach(() => {
  vi.restoreAllMocks()
})

async function mountView(locale: 'de' | 'en' = 'en') {
  const router = createTestRouter()
  await router.push('/recipes')
  const wrapper = mount(RecipesView, {
    global: { plugins: [createAppI18n([locale], null), router] },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

type Mounted = Awaited<ReturnType<typeof mountView>>
const rows = (w: Mounted) => w.findAll('.rows a')
const rowTexts = (w: Mounted) =>
  rows(w).map((r) => [
    r.get('.row-title').text(),
    r.find('.badge').exists() ? r.get('.badge').text() : null,
    r.get('.row-details').text(),
  ])

describe('RecipesView', () => {
  it('shows an empty state and the hint when there are no recipes', async () => {
    await signIn()
    const wrapper = await mountView()

    expect(wrapper.get('h1').text()).toBe('Recipes')
    expect(wrapper.get('.empty-state').text()).toContain('No recipes yet')
    expect(wrapper.get('.hint').text()).toBe(
      'Your own recipes. Those of your households and saved ones come later.',
    )
    expect(wrapper.find('.rows').exists()).toBe(false)
  })

  it('says in German which recipes it lists', async () => {
    await signIn()
    const wrapper = await mountView('de')

    expect(wrapper.get('.hint').text()).toBe(
      'Deine eigenen Rezepte. Die deiner Haushalte und gemerkte kommen später.',
    )
  })

  describe('sync', () => {
    it('syncs the own recipes once where the server serves them', async () => {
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

    it('joins a sync that runs already, e.g. after ready: one request', async () => {
      await signIn()
      const collection = deferred<RecipeSummary[]>()
      fake.services.recipes.collection.mockReturnValueOnce(collection.promise)
      const running = fake.stores.recipes.sync()
      const sync = vi.spyOn(fake.stores.recipes, 'sync')

      await mountView()
      collection.resolve([])
      await running

      // The view asked for a sync and joined the running one.
      expect(sync).toHaveBeenCalledTimes(1)
      expect(fake.services.recipes.collection).toHaveBeenCalledTimes(1)
    })

    it('shows the stored recipes at once and adds those the sync brings', async () => {
      await signIn()
      const here = recipe({ id: 'r1', title: 'Linsencurry', updatedAt: '2026-01-01T10:00:00Z' })
      const elsewhere = recipe({ id: 'r2', title: 'Brot', updatedAt: '2026-01-05T10:00:00Z' })
      fake.storage.readRecipes.mockResolvedValueOnce([here])
      const collection = deferred<RecipeSummary[]>()
      fake.services.recipes.collection.mockReturnValueOnce(collection.promise)
      fake.services.recipes.getMany.mockResolvedValueOnce([elsewhere])

      const wrapper = await mountView()

      expect(rowTexts(wrapper).map(([title]) => title)).toEqual(['Linsencurry'])
      expect(wrapper.find('[role="status"]').exists()).toBe(false)

      collection.resolve([summary(elsewhere), summary(here)])
      await flushPromises()

      expect(fake.services.recipes.getMany).toHaveBeenCalledWith(['r2'])
      expect(rowTexts(wrapper).map(([title]) => title)).toEqual(['Brot', 'Linsencurry'])
      // Written on another device, opened on its read page.
      expect(rows(wrapper)[0]!.attributes('href')).toBe('/recipes/r2')
    })

    it('shows the loading line, not "no recipes", while an empty device syncs', async () => {
      await signIn()
      const elsewhere = recipe({ id: 'r2', title: 'Brot' })
      const collection = deferred<RecipeSummary[]>()
      fake.services.recipes.collection.mockReturnValueOnce(collection.promise)
      fake.services.recipes.getMany.mockResolvedValueOnce([elsewhere])

      const wrapper = await mountView()

      expect(wrapper.find('[role="status"]').text()).toContain('Loading recipes')
      expect(wrapper.find('.empty-state').exists()).toBe(false)

      collection.resolve([summary(elsewhere)])
      await flushPromises()

      expect(wrapper.find('[role="status"]').exists()).toBe(false)
      expect(rowTexts(wrapper).map(([title]) => title)).toEqual(['Brot'])
    })

    it('shows the empty state when the sync fails on an empty device', async () => {
      await signIn()
      fake.services.recipes.collection.mockRejectedValueOnce(new Error('boom'))

      const wrapper = await mountView()

      expect(wrapper.get('.empty-state').text()).toContain('No recipes yet')
    })

    it('drops a recipe deleted elsewhere, but keeps a changed draft of it', async () => {
      await signIn()
      const kept = recipe({ id: 'r1', title: 'Linsencurry' })
      const gone = recipe({ id: 'r2', title: 'Brot' })
      const goneWithDraft = recipe({ id: 'r3', title: 'Suppe' })
      fake.storage.readRecipes.mockResolvedValueOnce([kept, gone, goneWithDraft])
      fake.storage.readRecipeDrafts.mockResolvedValueOnce([
        draft({
          id: 'r3',
          baseSeq: goneWithDraft.serverSeq,
          content: content({ title: 'Suppe mit Brot' }),
          updatedAt: '2026-01-06T10:00:00Z',
        }),
      ])
      fake.services.recipes.collection.mockResolvedValueOnce([summary(kept)])

      const wrapper = await mountView()

      expect(rowTexts(wrapper).map(([title, badge]) => [title, badge])).toEqual([
        ['Suppe mit Brot', 'Draft'],
        ['Linsencurry', null],
      ])
      // Saving it again finds it gone and offers to keep it as a new recipe.
      expect(rows(wrapper)[0]!.attributes('href')).toBe('/recipes/r3/edit')
    })
  })

  it('shows the loading line while the stored state is read', async () => {
    const read = deferred<Recipe[] | null>()
    fake.storage.readRecipes.mockReturnValueOnce(read.promise)

    const wrapper = await mountView()

    expect(wrapper.find('[role="status"]').text()).toContain('Loading recipes')
    expect(wrapper.find('.empty-state').exists()).toBe(false)

    read.resolve([recipe({ id: 'r1', title: 'Linsencurry' })])
    await flushPromises()

    expect(wrapper.find('[role="status"]').exists()).toBe(false)
    expect(rowTexts(wrapper).map(([title]) => title)).toEqual(['Linsencurry'])
  })

  it('lists recipes and drafts newest first, the draft name before the recipe name', async () => {
    fake.storage.readRecipes.mockResolvedValueOnce([
      recipe({
        id: 'r1',
        title: 'Linsencurry',
        servings: 4,
        ingredients: Array.from({ length: 12 }, (_, i) => ingredient(`Zutat ${i}`)),
        updatedAt: '2026-01-01T10:00:00Z',
      }),
      recipe({ id: 'r2', title: 'Brot', servings: 1, updatedAt: '2026-01-05T10:00:00Z' }),
    ])
    fake.storage.readRecipeDrafts.mockResolvedValueOnce([
      // A change of r1, newer than r2.
      draft({
        id: 'r1',
        baseSeq: 1,
        content: content({ title: 'Linsencurry mit Spinat', servings: 2 }),
        updatedAt: '2026-01-06T10:00:00Z',
      }),
      // A new recipe without a name yet, the oldest entry.
      draft({ id: 'd1', updatedAt: '2025-12-31T10:00:00Z' }),
    ])

    const wrapper = await mountView()

    expect(rowTexts(wrapper)).toEqual([
      ['Linsencurry mit Spinat', 'Draft', 'serves 2 · no ingredients'],
      ['Brot', null, 'serves 1 · no ingredients'],
      ['Untitled', 'Draft', 'serves 4 · no ingredients'],
    ])
  })

  it('names a draft of only spaces "Untitled"', async () => {
    fake.storage.readRecipeDrafts.mockResolvedValueOnce([
      draft({ id: 'd1', content: content({ title: '   ' }) }),
    ])

    const wrapper = await mountView()

    expect(rowTexts(wrapper).map(([title]) => title)).toEqual(['Untitled'])
  })

  it('names a change without a name after the recipe it changes', async () => {
    fake.storage.readRecipes.mockResolvedValueOnce([recipe({ id: 'r1', title: 'Linsencurry' })])
    fake.storage.readRecipeDrafts.mockResolvedValueOnce([
      draft({ id: 'r1', baseSeq: 1, content: content({ title: '' }) }),
    ])

    const wrapper = await mountView()

    expect(rowTexts(wrapper).map(([title, badge]) => [title, badge])).toEqual([
      ['Linsencurry', 'Draft'],
    ])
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

    const wrapper = await mountView()

    expect(rowTexts(wrapper).map(([title, badge]) => [title, badge])).toEqual([
      ['Linsencurry', null],
    ])
  })

  it('counts the ingredients of the recipe without a draft', async () => {
    fake.storage.readRecipes.mockResolvedValueOnce([
      recipe({
        id: 'r1',
        title: 'Linsencurry',
        ingredients: [ingredient('Linsen')],
      }),
    ])

    const wrapper = await mountView('de')

    expect(rowTexts(wrapper)).toEqual([['Linsencurry', null, 'für 4 Portionen · 1 Zutat']])
  })

  it('opens a draft never saved in the editor, a saved recipe on the read page', async () => {
    fake.storage.readRecipes.mockResolvedValueOnce([
      recipe({ id: 'r1', updatedAt: '2026-01-03T10:00:00Z' }),
      recipe({ id: 'r2', updatedAt: '2026-01-02T10:00:00Z' }),
    ])
    fake.storage.readRecipeDrafts.mockResolvedValueOnce([
      draft({ id: 'd1', updatedAt: '2026-01-04T10:00:00Z' }),
      draft({ id: 'r2', baseSeq: 1, updatedAt: '2026-01-01T10:00:00Z' }),
      // Of a recipe this device no longer holds (deleted elsewhere).
      draft({ id: 'r3', baseSeq: 2, updatedAt: '2025-12-31T10:00:00Z' }),
    ])

    const wrapper = await mountView()

    expect(rows(wrapper).map((r) => r.attributes('href'))).toEqual([
      '/recipes/d1/edit',
      '/recipes/r1',
      '/recipes/r2',
      '/recipes/r3/edit',
    ])
  })

  // Until "New recipe" comes (PR 3), the notice promises nothing about writing.
  it('offers a new recipe, also when the list is empty and offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

    const wrapper = await mountView()

    const link = wrapper.get('a.new')
    expect(link.text()).toBe('New recipe')
    expect(link.attributes('href')).toBe('/recipes/new')
  })

  it('says offline that writing works and saving needs a connection', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

    const wrapper = await mountView('de')

    expect(wrapper.get('.offline').text()).toContain(
      'Neue Rezepte schreiben geht, speichern erst mit Verbindung.',
    )
    expect(wrapper.get('.empty-state').text()).toContain('Noch keine Rezepte')
  })
})
