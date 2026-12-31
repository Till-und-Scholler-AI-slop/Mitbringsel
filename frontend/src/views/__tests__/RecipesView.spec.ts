import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { h } from 'vue'
import { RouterView, type Router } from 'vue-router'

import { recipesViewProps } from '@/components/recipes/recipeAreas'
import { createAppI18n } from '@/i18n'
import { contentOf, emptyRecipeContent, type RecipeDraft } from '@/services/recipeContent'
import { asCopy, type SavedCopy } from '@/services/savedRecipes'
import { makeGroup, makeRecipe, makeUser } from '@/test/fixtures'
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
    image: r.image,
    imageSeq: r.imageSeq,
  }
}

// A recipe of someone else, e.g. from a household.
function othersRecipe(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({
    id: 'r9',
    title: 'Bananenbrot',
    author: { id: 'u2', displayName: 'Sophie', avatarUrl: null },
    ...overrides,
  })
}

// A saved recipe as this device keeps it (#652).
function savedCopy(overrides: Partial<Recipe> = {}, savedAt = '2026-01-05T10:00:00Z'): SavedCopy {
  const full = othersRecipe(overrides)
  return { id: full.id, savedAt, recipe: asCopy(full) }
}

function savedSummary(copy: SavedCopy): RecipeSummary {
  return { ...summary(copy.recipe, ['saved']), saved: true, savedAt: copy.savedAt }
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

let router: Router

// The app's routes, the area page as in the app: behind a real RouterView,
// with the area as a prop from the route, so a new URL reaches the view.
const routes = [
  { path: '/recipes', name: 'recipes', component: RecipesView, props: recipesViewProps },
  ...createTestRouter().options.routes.filter((r) => r.name !== 'recipes'),
]

async function mountView(locale: 'de' | 'en' = 'en', path = '/recipes') {
  router = createTestRouter(routes)
  await router.push(path)
  wrapper = mount(() => h(RouterView), {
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
const status = (w: VueWrapper) => w.find('.content [role="status"]')
const headings = (w: VueWrapper) =>
  w
    .get('h1')
    .findAll('span')
    .map((s) => s.text())
const bar = (w: VueWrapper) => w.get('nav.area-bar')
const barLink = (w: VueWrapper, word: string) =>
  bar(w)
    .findAll('a')
    .find((a) => a.text().includes(word))!
const barCounts = (w: VueWrapper) =>
  bar(w)
    .findAll('a')
    .map((a) => a.find('.count [aria-hidden="true"]'))
    .map((c) => (c.exists() ? c.text() : null))

describe('RecipesView', () => {
  describe('head', () => {
    it('names the area and leads back to the start page and to a new recipe', async () => {
      const w = await mountView()

      // The area on the phone, the page on the desktop; CSS shows one.
      expect(headings(w)).toEqual(['My recipes', 'Recipes'])
      const back = w.get('a.back')
      expect(back.text()).toBe('Start')
      // Its name, also where CSS hides the word (very large font).
      expect(back.attributes('aria-label')).toBe('Start')
      expect(back.attributes('href')).toBe('/')
      const add = w.get('a.new')
      expect(add.attributes('href')).toBe('/recipes/new')
      // Phone and desktop words in one link; CSS shows one of them.
      expect(add.findAll('span').map((s) => s.text())).toEqual(['New', 'New recipe'])
    })

    it('speaks German', async () => {
      const w = await mountView('de')

      expect(headings(w)).toEqual(['Meine Rezepte', 'Rezepte'])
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

      expect(w.get('.total').text()).toBe('3 Rezepte')
      expect(tiles(w)).toHaveLength(3)
      expect(w.get('.note').text()).toBe(
        'Deine eigenen Rezepte liegen auch offline auf diesem Gerät.',
      )
    })

    it('counts one recipe in the singular', async () => {
      fake.storage.readRecipes.mockResolvedValueOnce([recipe({ id: 'r1' })])

      const w = await mountView()

      expect(w.get('.total').text()).toBe('1 recipe')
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
      expect(w.get('.total').text()).toBe('1 recipe')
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
      expect(w.find('.total').exists()).toBe(false)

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
      expect(w.find('.total').exists()).toBe(false)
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
      expect(empty.text()).toContain('wähle „Kopieren und anpassen“')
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

    it('drops an unchanged draft of a recipe saved elsewhere, and shows the new version', async () => {
      await signIn()
      const before = recipe({ id: 'r1', title: 'Linsencurry', steps: ['Kochen.'] })
      const after = { ...before, title: 'Linsencurry mit Reis', serverSeq: 2 }
      fake.storage.readRecipes.mockResolvedValueOnce([before])
      fake.storage.readRecipeDrafts.mockResolvedValueOnce([
        draft({ id: 'r1', baseSeq: before.serverSeq, content: contentOf(before) }),
      ])
      const collection = deferred<RecipeSummary[]>()
      fake.services.recipes.collection.mockReturnValueOnce(collection.promise)
      fake.services.recipes.getMany.mockResolvedValueOnce([after])

      const w = await mountView()

      expect(tileTexts(w)).toEqual([['Linsencurry', 'Private']])

      collection.resolve([summary(after)])
      await flushPromises()

      expect(tileTexts(w)).toEqual([['Linsencurry mit Reis', 'Private']])
      expect(tiles(w)[0]!.get('a').attributes('href')).toBe('/recipes/r1')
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

  describe('areas', () => {
    it('opens the area the address names, with its title, note and the authors', async () => {
      await signIn()
      fake.storage.readRecipes.mockResolvedValueOnce([recipe({ id: 'r1', title: 'Linsencurry' })])
      fake.services.recipes.collection.mockResolvedValueOnce([
        summary(recipe({ id: 'r1', title: 'Linsencurry' })),
        summary(
          othersRecipe({ id: 'r8', title: 'Apfelkuchen', createdAt: '2026-01-02T10:00:00Z' }),
          ['household'],
        ),
        summary(
          othersRecipe({ id: 'r9', title: 'Bananenbrot', createdAt: '2026-01-03T10:00:00Z' }),
          ['household'],
        ),
      ])

      const w = await mountView('de', '/recipes?area=households')

      expect(headings(w)).toEqual(['Aus deinen Haushalten', 'Rezepte'])
      // Newest first; someone else's recipe names its author, not who sees it.
      expect(titles(w)).toEqual(['Bananenbrot', 'Apfelkuchen'])
      expect(tiles(w).map((t) => t.get('.author-name').text())).toEqual(['Sophie', 'Sophie'])
      expect(w.findAll('.grid .mark')).toHaveLength(0)
      expect(w.get('.total').text()).toBe('2 Rezepte')
      expect(w.get('.note').text()).toBe(
        'Von allen, mit denen du gerade in einem Haushalt bist. Zum Behalten: kopieren.',
      )
    })

    it('shows the saved recipes, the last saved first, with the bookmark', async () => {
      await signIn()
      fake.services.recipes.collection.mockResolvedValueOnce([
        {
          ...summary(othersRecipe({ id: 'r8', title: 'Apfelkuchen' }), ['saved']),
          saved: true,
          savedAt: '2026-01-05T10:00:00Z',
        },
        {
          ...summary(othersRecipe({ id: 'r9', title: 'Bananenbrot' }), ['household', 'saved']),
          saved: true,
          savedAt: '2026-01-09T10:00:00Z',
        },
      ])

      const w = await mountView('en', '/recipes?area=saved')

      expect(headings(w)).toEqual(['Saved', 'Recipes'])
      expect(titles(w)).toEqual(['Bananenbrot', 'Apfelkuchen'])
      expect(tiles(w).map((t) => t.get('.bookmark').text())).toEqual(['saved', 'saved'])
      expect(w.get('.note').text()).toBe(
        'Saved recipes follow the original: when the author changes it, it changes here too. ' +
          'Without a connection, you see what was last loaded onto this device, without pictures.',
      )
    })

    it('shows the area of its prop, not of the current route (behind a desktop window)', async () => {
      await signIn()
      fake.services.recipes.collection.mockResolvedValueOnce([
        summary(othersRecipe({ id: 'r9', title: 'Bananenbrot' }), ['household']),
      ])
      router = createTestRouter()
      await router.push('/settings/general')

      wrapper = mount(RecipesView, {
        props: { area: 'households' },
        global: { plugins: [createAppI18n(['en'], null), router] },
        attachTo: document.body,
      })
      await flushPromises()

      expect(headings(wrapper)[0]).toBe('From your households')
      expect(titles(wrapper)).toEqual(['Bananenbrot'])
      expect(barLink(wrapper, 'Households').attributes('aria-current')).toBe('page')
    })

    it('opens "Mine" for an area it does not know', async () => {
      fake.storage.readRecipes.mockResolvedValueOnce([recipe({ id: 'r1', title: 'Linsencurry' })])

      const w = await mountView('en', '/recipes?area=discover')

      expect(headings(w)[0]).toBe('My recipes')
      expect(titles(w)).toEqual(['Linsencurry'])
      expect(barLink(w, 'Mine').attributes('aria-current')).toBe('page')
    })

    it('marks the open area in the bar and counts each area (desktop)', async () => {
      await signIn()
      const own = recipe({ id: 'r1' })
      fake.storage.readRecipes.mockResolvedValueOnce([own])
      fake.services.recipes.collection.mockResolvedValueOnce([
        summary(own),
        summary(othersRecipe({ id: 'r8' }), ['household']),
        summary(othersRecipe({ id: 'r9' }), ['household', 'saved']),
      ])

      const w = await mountView('en', '/recipes?area=households')

      expect(bar(w).attributes('aria-label')).toBe('Recipe areas')
      expect(barLink(w, 'Households').attributes('aria-current')).toBe('page')
      expect(barLink(w, 'Mine').attributes('aria-current')).toBeUndefined()
      expect(barCounts(w)).toEqual(['1', '2', '1'])
    })

    it('counts no area of the collection before it is known', async () => {
      await signIn()
      fake.storage.readRecipes.mockResolvedValueOnce([recipe({ id: 'r1' })])
      fake.services.recipes.collection.mockReturnValueOnce(deferred<RecipeSummary[]>().promise)

      const w = await mountView()

      expect(barCounts(w)).toEqual(['1', null, null])
    })

    it('switches areas over the bar, in place of the history entry', async () => {
      await signIn()
      fake.services.recipes.collection.mockResolvedValueOnce([
        summary(othersRecipe({ id: 'r9', title: 'Bananenbrot' }), ['household']),
      ])
      const w = await mountView()
      const replace = vi.spyOn(router, 'replace')

      await barLink(w, 'Households').trigger('click')
      await flushPromises()

      expect(replace).toHaveBeenCalled()
      expect(router.currentRoute.value.fullPath).toBe('/recipes?area=households')
      expect(titles(w)).toEqual(['Bananenbrot'])
      expect(barLink(w, 'Households').attributes('aria-current')).toBe('page')
    })

    it('asks the server again when an area opens after a failed sync', async () => {
      await signIn()
      fake.services.recipes.collection.mockRejectedValueOnce(new Error('boom'))
      const w = await mountView()
      expect(fake.services.recipes.collection).toHaveBeenCalledTimes(1)

      fake.services.recipes.collection.mockResolvedValueOnce([
        summary(othersRecipe({ id: 'r9', title: 'Bananenbrot' }), ['household']),
      ])
      await barLink(w, 'Households').trigger('click')
      await flushPromises()

      expect(fake.services.recipes.collection).toHaveBeenCalledTimes(2)
      expect(titles(w)).toEqual(['Bananenbrot'])
    })

    it('does not ask again within a minute when the area changes', async () => {
      await signIn()
      const w = await mountView()

      await barLink(w, 'Saved').trigger('click')
      await flushPromises()

      expect(fake.services.recipes.collection).toHaveBeenCalledTimes(1)
    })
  })

  describe('states of households and saved', () => {
    it('says the own recipes are there while the households load', async () => {
      await signIn()
      fake.storage.readRecipes.mockResolvedValueOnce([recipe({ id: 'r1' })])
      const collection = deferred<RecipeSummary[]>()
      fake.services.recipes.collection.mockReturnValueOnce(collection.promise)

      const w = await mountView('de', '/recipes?area=households')

      expect(status(w).text()).toContain('Eigene da · Haushalte laden …')
      expect(w.get('.skeleton').attributes('aria-hidden')).toBe('true')

      collection.resolve([summary(othersRecipe({ title: 'Bananenbrot' }), ['household'])])
      await flushPromises()

      expect(status(w).exists()).toBe(false)
      expect(titles(w)).toEqual(['Bananenbrot'])
    })

    it('says only "Loading recipes" while nothing is known', async () => {
      await signIn()
      fake.services.recipes.collection.mockReturnValueOnce(deferred<RecipeSummary[]>().promise)

      const w = await mountView('en', '/recipes?area=saved')

      expect(status(w).text()).toContain('Loading recipes')
    })

    it('names the saved ones that load in "Saved"', async () => {
      await signIn()
      fake.storage.readRecipes.mockResolvedValueOnce([recipe({ id: 'r1' })])
      fake.services.recipes.collection.mockReturnValueOnce(deferred<RecipeSummary[]>().promise)

      const w = await mountView('en', '/recipes?area=saved')

      expect(status(w).text()).toContain('Yours are here · loading saved …')
    })

    it('says "nothing saved yet" and how to save a recipe', async () => {
      await signIn()
      const w = await mountView('de', '/recipes?area=saved')

      const empty = w.get('.empty-state')
      expect(empty.get('h2').text()).toBe('Noch nichts gemerkt')
      expect(empty.text()).toContain(
        'Öffne ein Rezept aus deinen Haushalten und tippe auf das Lesezeichen. ' +
          'Dann hast du es in der Regel auch ohne Netz da.',
      )
      expect(empty.find('a').exists()).toBe(false)
      expect(w.find('.total').exists()).toBe(false)
    })

    it('leads to the start page when the user is in no household', async () => {
      await signIn()
      await fake.stores.groups.load()

      const w = await mountView('de', '/recipes?area=households')

      const empty = w.get('.empty-state')
      expect(empty.get('h2').text()).toBe('Du bist noch in keinem Haushalt')
      expect(empty.get('a').text()).toBe('Zur Startseite')
      expect(empty.get('a').attributes('href')).toBe('/')
    })

    it('says when the households share no recipe yet', async () => {
      await signIn()
      fake.services.groups.list.mockResolvedValue([makeGroup()])
      await fake.stores.groups.load()

      const w = await mountView('en', '/recipes?area=households')

      const empty = w.get('.empty-state')
      expect(empty.get('h2').text()).toBe('No recipes from your households yet')
      expect(empty.text()).toContain('When someone in your households shares a recipe')
    })

    it('shows the error with "Retry" when nothing was loaded, and loads again', async () => {
      await signIn()
      fake.services.recipes.collection.mockRejectedValueOnce(new Error('boom'))

      const w = await mountView('de', '/recipes?area=households')

      const alert = w.get('[role="alert"]')
      expect(alert.text()).toContain(
        'Die Rezepte aus deinen Haushalten konnten nicht geladen werden.',
      )
      expect(tiles(w)).toHaveLength(0)
      expect(w.find('.empty-state').exists()).toBe(false)

      fake.services.recipes.collection.mockResolvedValueOnce([
        summary(othersRecipe({ title: 'Bananenbrot' }), ['household']),
      ])
      await alert.get('button').trigger('click')
      await flushPromises()

      expect(w.find('[role="alert"]').exists()).toBe(false)
      expect(titles(w)).toEqual(['Bananenbrot'])
    })

    it('keeps the last collection known under the error', async () => {
      await signIn()
      fake.services.recipes.collection.mockResolvedValueOnce([
        { ...summary(othersRecipe({ title: 'Bananenbrot' }), ['saved']), saved: true },
      ])
      await fake.stores.recipes.sync()
      // Opening the area asks again, and fails again.
      fake.services.recipes.collection.mockRejectedValue(new Error('boom'))
      await fake.stores.recipes.sync()

      const w = await mountView('en', '/recipes?area=saved')

      expect(fake.services.recipes.collection).toHaveBeenCalledTimes(3)
      expect(w.get('[role="alert"]').text()).toContain('The saved recipes could not be loaded.')
      expect(titles(w)).toEqual(['Bananenbrot'])
    })
  })

  // Until the collection is known, the copies on this device stand in (#652).
  describe('copies of saved recipes, online', () => {
    const bread = savedCopy({ id: 'r8', title: 'Bananenbrot' }, '2026-01-09T10:00:00Z')
    const cake = savedCopy({ id: 'r9', title: 'Apfelkuchen' }, '2026-01-05T10:00:00Z')

    beforeEach(async () => {
      fake.storage.readSavedRecipes.mockResolvedValue([cake, bread])
      await signIn()
    })

    it('shows them at once and then what the collection names', async () => {
      const collection = deferred<RecipeSummary[]>()
      fake.services.recipes.collection.mockReturnValueOnce(collection.promise)

      const w = await mountView('en', '/recipes?area=saved')

      expect(titles(w)).toEqual(['Bananenbrot', 'Apfelkuchen'])
      expect(status(w).exists()).toBe(false)
      expect(w.get('.total').text()).toBe('2 recipes')
      expect(barCounts(w)).toEqual(['0', null, '2'])

      // One was taken back, another one saved on another device.
      const soup = savedCopy({ id: 'r7', title: 'Suppe' }, '2026-01-10T10:00:00Z')
      collection.resolve([savedSummary(bread), savedSummary(soup)])
      await flushPromises()

      expect(titles(w)).toEqual(['Suppe', 'Bananenbrot'])
      expect(barCounts(w)).toEqual(['0', '0', '2'])
    })

    it('shows them below the error when the collection does not load', async () => {
      fake.services.recipes.collection.mockRejectedValue(new Error('boom'))

      const w = await mountView('en', '/recipes?area=saved')

      expect(w.get('[role="alert"]').text()).toContain('The saved recipes could not be loaded.')
      expect(titles(w)).toEqual(['Bananenbrot', 'Apfelkuchen'])
      expect(w.find('.unreachable').exists()).toBe(false)
    })

    it('says that nothing is saved once the collection says so', async () => {
      fake.services.recipes.collection.mockResolvedValue([])

      const w = await mountView('en', '/recipes?area=saved')

      expect(tiles(w)).toHaveLength(0)
      expect(w.get('.empty-state h2').text()).toBe('Nothing saved yet')
      expect(barCounts(w)).toEqual(['0', '0', '0'])
    })
  })

  describe('offline', () => {
    beforeEach(() => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    })

    it('shows the own recipes without a notice, the other areas dimmed in the bar', async () => {
      fake.storage.readRecipes.mockResolvedValueOnce([recipe({ id: 'r1', title: 'Linsencurry' })])

      const w = await mountView('de')

      expect(titles(w)).toEqual(['Linsencurry'])
      expect(w.find('.content [role="status"]').exists()).toBe(false)
      expect(w.get('.note').text()).toBe(
        'Deine eigenen Rezepte liegen auch offline auf diesem Gerät.',
      )
      // Dimmed but still links, described as offline; only "Meine" counts:
      // no saved recipe is on this device.
      expect(barLink(w, 'Haushalte').classes()).toContain('entry--offline')
      expect(barLink(w, 'Gemerkt').classes()).toContain('entry--offline')
      expect(barLink(w, 'Meine').classes()).not.toContain('entry--offline')
      expect(barCounts(w)).toEqual(['1', null, null])
    })

    it('says no own recipe, not "no recipes", on an empty device', async () => {
      const w = await mountView('de')

      // Offline the collection is not loaded: households may have recipes.
      expect(w.get('.empty-state h2').text()).toBe('Noch kein eigenes Rezept')
      expect(w.get('a.new').attributes('href')).toBe('/recipes/new')
      // Nor that one could copy a recipe: "Haushalte" does not open now.
      expect(w.get('.empty-state').text()).not.toContain('kopieren')
    })

    it.each([
      [
        'households',
        'Haushalts-Rezepte brauchen Netz',
        'Ohne Verbindung siehst du deine eigenen Rezepte und die gemerkten, die auf diesem Gerät liegen.',
      ],
      ['saved', 'Gemerktes braucht Netz', 'Auf diesem Gerät liegt kein gemerktes Rezept.'],
    ])('says %s need a connection and leads to the own recipes', async (area, title, text) => {
      const w = await mountView('de', `/recipes?area=${area}`)

      const card = w.get('.unreachable')
      expect(card.attributes('role')).toBe('status')
      expect(card.text()).toContain('Offline')
      expect(card.get('.unreachable-title').text()).toBe(title)
      expect(card.get('.unreachable-text').text()).toContain(text)
      const link = card.get('a')
      expect(link.text()).toBe('Zu meinen Rezepten')
      expect(link.attributes('href')).toBe('/recipes')
      await link.trigger('click')
      await flushPromises()
      expect(router.currentRoute.value.fullPath).toBe('/recipes')
    })

    it('shows no tiles of households held in memory: they do not open offline', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
      await signIn()
      fake.services.recipes.collection.mockResolvedValueOnce([
        summary(othersRecipe(), ['household']),
      ])
      await fake.stores.recipes.sync()
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

      const w = await mountView('en', '/recipes?area=households')

      expect(tiles(w)).toHaveLength(0)
      expect(w.get('.unreachable-title').text()).toBe('Household recipes need a connection')
    })

    it('shows the saved recipes on this device, counted, last saved first', async () => {
      fake.storage.readSavedRecipes.mockResolvedValue([
        savedCopy({ id: 'r9', title: 'Apfelkuchen' }, '2026-01-05T10:00:00Z'),
        savedCopy({ id: 'r8', title: 'Bananenbrot' }, '2026-01-09T10:00:00Z'),
      ])

      const w = await mountView('de', '/recipes?area=saved')

      expect(titles(w)).toEqual(['Bananenbrot', 'Apfelkuchen'])
      expect(tiles(w).map((t) => t.get('.author-name').text())).toEqual(['Sophie', 'Sophie'])
      expect(tiles(w).map((t) => t.get('.bookmark').text())).toEqual(['gemerkt', 'gemerkt'])
      expect(w.find('.unreachable').exists()).toBe(false)
      expect(w.find('[role="alert"]').exists()).toBe(false)
      expect(w.get('.total').text()).toBe('2 Rezepte')
      expect(w.get('.note').text()).toContain(
        'Ohne Netz siehst du, was zuletzt auf dieses Gerät geladen wurde, ohne Bilder.',
      )
      // Not dimmed: it opens, as "Meine" does.
      expect(barLink(w, 'Gemerkt').classes()).not.toContain('entry--offline')
      expect(barLink(w, 'Gemerkt').attributes('aria-describedby')).toBeUndefined()
      expect(barLink(w, 'Haushalte').classes()).toContain('entry--offline')
      expect(barCounts(w)).toEqual(['0', null, '2'])
    })

    it('loads, without "needs a connection", until this device was read', async () => {
      const read = deferred<SavedCopy[] | null>()
      fake.storage.readSavedRecipes.mockReturnValueOnce(read.promise)

      const w = await mountView('de', '/recipes?area=saved')

      expect(status(w).text()).toContain('Rezepte laden …')
      expect(w.find('.unreachable').exists()).toBe(false)
      expect(barLink(w, 'Gemerkt').attributes('aria-describedby')).toBeUndefined()

      read.resolve([savedCopy({ title: 'Bananenbrot' })])
      await flushPromises()

      expect(titles(w)).toEqual(['Bananenbrot'])
    })

    it('shows of a collection in memory only what is on this device, and all of it back online', async () => {
      const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
      await signIn()
      const here = savedCopy({ id: 'r8', title: 'Bananenbrot' })
      const missing = savedCopy({ id: 'r9', title: 'Apfelkuchen' })
      fake.services.recipes.collection.mockResolvedValue([
        savedSummary(here),
        savedSummary(missing),
      ])
      // The text of the other one does not load.
      fake.storage.readSavedRecipes.mockResolvedValue([here])
      fake.services.recipes.getMany.mockRejectedValue(new Error('boom'))
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const w = await mountView('en', '/recipes?area=saved')
      expect(titles(w)).toEqual(['Apfelkuchen', 'Bananenbrot'])

      onLine.mockReturnValue(false)
      window.dispatchEvent(new Event('offline'))
      await flushPromises()

      expect(titles(w)).toEqual(['Bananenbrot'])
      expect(barCounts(w)).toEqual(['0', null, '1'])

      onLine.mockReturnValue(true)
      window.dispatchEvent(new Event('online'))
      await flushPromises()

      expect(titles(w)).toEqual(['Apfelkuchen', 'Bananenbrot'])
    })

    it('does not say "no recipes" in "Mine" when a saved one has no copy here', async () => {
      const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
      await signIn()
      fake.services.recipes.collection.mockResolvedValue([savedSummary(savedCopy())])
      fake.services.recipes.getMany.mockRejectedValue(new Error('boom'))
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      await fake.stores.recipes.sync()
      onLine.mockReturnValue(false)

      const w = await mountView('de')

      expect(w.get('.empty-state h2').text()).toBe('Noch kein eigenes Rezept')
    })
  })
})
