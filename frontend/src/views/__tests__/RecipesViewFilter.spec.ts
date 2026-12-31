import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { h } from 'vue'
import { RouterView, type Router } from 'vue-router'

import { recipesViewProps } from '@/components/recipes/recipeAreas'
import { SEARCH_ADDRESS_DELAY_MS } from '@/composables/useRecipeArea'
import { createAppI18n } from '@/i18n'
import { asCopy } from '@/services/savedRecipes'
import { makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeIngredient, RecipeSummary } from '@/types/api'

import RecipesView from '../RecipesView.vue'

// The filter of the recipes area (#285, area PR 7a): the filter from the
// address, the chips, the filtered count, the filter kept through search
// and bar, and no hits with filters, with suggestions and other areas.

const ME = 'u1'

function ingredients(...names: string[]): RecipeIngredient[] {
  return names.map((name) => ({
    name,
    quantity: null,
    unit: null,
    note: null,
    optional: false,
    section: null,
    step: null,
  }))
}

function recipe(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({ author: { id: ME, displayName: 'Lena', avatarUrl: null }, ...overrides })
}

// A recipe as the collection names it; by default someone else's.
function summary(
  r: Partial<Recipe> & { id: string },
  relations: RecipeSummary['relations'],
  savedAt: string | null = null,
): RecipeSummary {
  const full = makeRecipe({ author: { id: 'u2', displayName: 'Sophie', avatarUrl: null }, ...r })
  return {
    id: full.id,
    serverSeq: full.serverSeq,
    relations,
    author: full.author,
    visibility: full.visibility,
    title: full.title,
    servings: full.servings,
    durationMinutes: full.durationMinutes,
    course: full.course,
    diets: full.diets,
    difficulty: full.difficulty,
    seasons: full.seasons,
    cuisine: full.cuisine,
    ingredientNames: full.ingredients.map((i) => i.name),
    saved: savedAt !== null,
    savedAt,
    createdAt: full.createdAt,
    updatedAt: full.updatedAt,
    image: full.image,
    imageSeq: full.imageSeq,
  }
}

// The own recipes, newest first.
const OWN = [
  recipe({
    id: 'r1',
    title: 'Linsencurry',
    diets: ['vegetarian', 'vegan'],
    course: 'main',
    durationMinutes: 35,
    ingredients: ingredients('Rote Linsen', 'Kokosmilch', 'Reis'),
    createdAt: '2026-01-05T10:00:00Z',
  }),
  recipe({
    id: 'r2',
    title: 'Kürbissuppe',
    diets: ['vegetarian', 'vegan'],
    course: 'soup',
    durationMinutes: 40,
    ingredients: ingredients('Hokkaido', 'Rote Linsen'),
    createdAt: '2026-01-04T10:00:00Z',
  }),
  recipe({
    id: 'r3',
    title: 'Shakshuka',
    diets: ['vegetarian'],
    course: 'breakfast',
    durationMinutes: 25,
    ingredients: ingredients('Eier', 'Tomaten'),
    createdAt: '2026-01-03T10:00:00Z',
  }),
  recipe({
    id: 'r4',
    title: 'Pfannkuchen',
    diets: ['vegetarian'],
    course: 'main',
    durationMinutes: 20,
    ingredients: ingredients('Mehl', 'Milch', 'Bio-Eier'),
    createdAt: '2026-01-02T10:00:00Z',
  }),
  recipe({
    id: 'r5',
    title: 'Lasagne',
    course: 'main',
    durationMinutes: 75,
    ingredients: ingredients('Hackfleisch', 'Lasagneplatten'),
    createdAt: '2026-01-01T10:00:00Z',
  }),
]

const MENEMEN = summary(
  {
    id: 'h1',
    title: 'Menemen',
    diets: ['vegetarian'],
    course: 'breakfast',
    durationMinutes: 20,
    ingredients: ingredients('Eier', 'Tomaten'),
  },
  ['household'],
)
const PORRIDGE = summary(
  {
    id: 'h2',
    title: 'Porridge',
    diets: ['vegetarian', 'vegan'],
    course: 'breakfast',
    durationMinutes: 10,
    ingredients: ingredients('Haferflocken'),
  },
  ['household'],
)

// The collection as the server answers: the own recipes (so a sync keeps
// them on the device) and `others`.
function collection(...others: RecipeSummary[]) {
  fake.services.recipes.collection.mockResolvedValue([
    ...OWN.map((r) => summary(r, ['mine'])),
    ...others,
  ])
}

let fake: FakeStoresContext

beforeEach(() => {
  localStorage.clear()
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([])
  fake.services.recipes.getMany.mockResolvedValue(OWN)
  fake.storage.readRecipes.mockResolvedValue(OWN)
  collection(MENEMEN, PORRIDGE)
})

let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.useRealTimers()
  vi.restoreAllMocks()
})

let router: Router

const routes = [
  { path: '/recipes', name: 'recipes', component: RecipesView, props: recipesViewProps },
  ...createTestRouter().options.routes.filter((r) => r.name !== 'recipes'),
]

// From the start page into the area, so the way back is known; then the
// collection has answered.
async function mountView(path = '/recipes', locale: 'de' | 'en' = 'de') {
  await fake.stores.auth.load()
  router = createTestRouter(routes)
  await router.push('/')
  await router.push(path)
  wrapper = mount(() => h(RouterView), {
    global: { plugins: [createAppI18n([locale], null), router] },
    attachTo: document.body,
  })
  await flushPromises()
  await flushPromises()
  return wrapper
}

function fakeTimers() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
}

const field = (w: VueWrapper) => w.get<HTMLInputElement>('input[type="search"]')
const filterButton = (w: VueWrapper) => w.get('.search-row button.filter')
const titles = (w: VueWrapper) => w.findAll('.grid > li').map((li) => li.get('h2').text())
const chips = (w: VueWrapper) => w.findAll('.filter-chips .chip')
const chipTexts = (w: VueWrapper) => chips(w).map((c) => c.text())
const clearAll = (w: VueWrapper) => w.find('.filter-chips .clear-all')
const live = (w: VueWrapper) => w.get('p.sr-only[role="status"]')
const address = () => router.currentRoute.value.fullPath
const barEntry = (w: VueWrapper, label: string) =>
  w.findAll('nav.area-bar a').find((a) => a.text().includes(label))!

async function type(w: VueWrapper, text: string) {
  await field(w).setValue(text)
  await flushPromises()
}

describe('RecipesView filter', () => {
  it('filters by the address and shows the active filters as chips', async () => {
    const w = await mountView('/recipes?diet=vegan')

    expect(titles(w)).toEqual(['Linsencurry', 'Kürbissuppe'])
    expect(w.get('.total').text()).toBe('2 Treffer in „Meine“, gefiltert')
    expect(w.get('.filter-chips ul').attributes('aria-label')).toBe('Aktive Filter')
    expect(chipTexts(w)).toEqual(['Vegan'])
    expect(chips(w)[0]!.attributes('aria-label')).toBe('Filter Vegan entfernen')
    // "Alle löschen" only from two filters on.
    expect(clearAll(w).exists()).toBe(false)
    // The note is about the area; with filters alone it stays (board "filter-aktiv").
    expect(w.find('.note').exists()).toBe(true)
  })

  it('lists the chips in the order of the sheet, whatever the order in the address', async () => {
    const w = await mountView('/recipes?excl=Eier&time=30&diet=vegetarian&incl=Mehl')

    expect(chipTexts(w)).toEqual(['Vegetarisch', 'Bis 30\u00a0Min.', 'Mit Mehl', 'Ohne Eier'])
    expect(chips(w).map((c) => c.classes())).toEqual([
      expect.arrayContaining(['chip--classification']),
      expect.arrayContaining(['chip--time']),
      expect.arrayContaining(['chip--include']),
      expect.arrayContaining(['chip--exclude']),
    ])
    expect(clearAll(w).text()).toBe('Alle löschen')
  })

  it('drops unknown values of the address silently', async () => {
    const w = await mountView('/recipes?diet=meat&time=25&course=nope&season=')

    expect(w.find('.filter-chips').exists()).toBe(false)
    expect(titles(w)).toHaveLength(5)
    expect(w.get('.total').text()).toBe('5 Rezepte')
  })

  it('matches ingredient terms at the start of a word', async () => {
    // "Ei" leaves out "Eier" and "Bio-Eier", not "Reis".
    const w = await mountView('/recipes?excl=Ei')
    expect(titles(w)).toEqual(['Linsencurry', 'Kürbissuppe', 'Lasagne'])

    await router.push('/recipes?incl=linsen')
    await flushPromises()
    expect(titles(w)).toEqual(['Linsencurry', 'Kürbissuppe'])
  })

  describe('removing a chip', () => {
    it('takes the filter out of the address, without a history entry, and focuses the next chip', async () => {
      const w = await mountView('/recipes?diet=vegetarian&time=30')
      expect(titles(w)).toEqual(['Shakshuka', 'Pfannkuchen'])

      await chips(w)[0]!.trigger('click')
      await flushPromises()

      expect(address()).toBe('/recipes?time=30')
      expect(chipTexts(w)).toEqual(['Bis 30\u00a0Min.'])
      expect(titles(w)).toEqual(['Shakshuka', 'Pfannkuchen'])
      expect(document.activeElement).toBe(chips(w)[0]!.element)

      // The last one: the row goes, the focus to the filter button.
      await chips(w)[0]!.trigger('click')
      await flushPromises()

      expect(address()).toBe('/recipes')
      expect(w.find('.filter-chips').exists()).toBe(false)
      expect(w.get('.total').text()).toBe('5 Rezepte')
      expect(document.activeElement).toBe(filterButton(w).element)

      router.back()
      await flushPromises()
      expect(address()).toBe('/')
    })

    it('focuses the filter button when no chip takes the place of the one removed', async () => {
      const w = await mountView('/recipes?diet=vegetarian&time=30')

      await chips(w)[1]!.trigger('click')
      await flushPromises()

      expect(chipTexts(w)).toEqual(['Vegetarisch'])
      expect(document.activeElement).toBe(filterButton(w).element)
    })

    it('takes the filter back from the address when the write is aborted', async () => {
      const w = await mountView('/recipes?diet=vegan')
      // A guard refuses every way out of the filter.
      router.beforeEach((to) => typeof to.query.diet === 'string')

      await chips(w)[0]!.trigger('click')
      await flushPromises()

      expect(address()).toBe('/recipes?diet=vegan')
      expect(chipTexts(w)).toEqual(['Vegan'])
      expect(titles(w)).toEqual(['Linsencurry', 'Kürbissuppe'])
    })

    it('clears all filters with "Alle löschen"', async () => {
      const w = await mountView('/recipes?q=a&diet=vegetarian&time=30')

      await clearAll(w).trigger('click')
      await flushPromises()

      // The search stays.
      expect(address()).toBe('/recipes?q=a')
      expect(w.find('.filter-chips').exists()).toBe(false)
      expect(document.activeElement).toBe(filterButton(w).element)
    })
  })

  describe('in the address', () => {
    it('keeps the filter while the search is typed', async () => {
      fakeTimers()
      const w = await mountView('/recipes?diet=vegan')

      await type(w, 'curry')
      expect(titles(w)).toEqual(['Linsencurry'])
      expect(w.get('.total').text()).toBe('1 Treffer in „Meine“, gefiltert')
      // The note is about the whole area: not with a search.
      expect(w.find('.note').exists()).toBe(false)

      vi.advanceTimersByTime(SEARCH_ADDRESS_DELAY_MS)
      await flushPromises()
      expect(address()).toBe('/recipes?q=curry&diet=vegan')

      await w.get('button[aria-label="Suche leeren"]').trigger('click')
      await flushPromises()
      expect(address()).toBe('/recipes?diet=vegan')
      expect(chipTexts(w)).toEqual(['Vegan'])
    })

    it('writes a filter change at once, with the search still waiting', async () => {
      fakeTimers()
      const w = await mountView('/recipes?diet=vegan&time=60')

      await type(w, 'lins')
      await chips(w)[0]!.trigger('click')
      await flushPromises()

      expect(address()).toBe('/recipes?q=lins&time=60')
      vi.advanceTimersByTime(SEARCH_ADDRESS_DELAY_MS)
      await flushPromises()
      expect(address()).toBe('/recipes?q=lins&time=60')
      expect(field(w).element.value).toBe('lins')
    })

    it('loses nothing typed while its own filter change lands', async () => {
      fakeTimers()
      const w = await mountView('/recipes?diet=vegan')
      let land = () => {}
      router.beforeEach(() => new Promise<void>((resolve) => (land = resolve)))

      await chips(w)[0]!.trigger('click')
      await type(w, 'lin')
      land()
      await flushPromises()

      expect(address()).toBe('/recipes')
      expect(field(w).element.value).toBe('lin')
      expect(w.find('.filter-chips').exists()).toBe(false)
      expect(titles(w)).toEqual(['Linsencurry', 'Kürbissuppe'])
    })

    it('follows a filter that comes from elsewhere (back and forward)', async () => {
      const w = await mountView('/recipes?diet=vegan')

      await router.push('/recipes?time=20')
      await flushPromises()

      expect(chipTexts(w)).toEqual(['Bis 20\u00a0Min.'])
      expect(titles(w)).toEqual(['Pfannkuchen'])
    })

    it('keeps the filter when the bar switches the area, but not the search', async () => {
      const w = await mountView('/recipes?q=e&diet=vegetarian')

      await barEntry(w, 'Haushalte').trigger('click')
      await flushPromises()

      expect(address()).toBe('/recipes?diet=vegetarian&area=households')
      expect(field(w).element.value).toBe('')
      expect(chipTexts(w)).toEqual(['Vegetarisch'])
      expect(titles(w)).toEqual(['Menemen', 'Porridge'])
    })

    it('keeps the filter back from a recipe', async () => {
      const w = await mountView('/recipes?diet=vegan')

      await w.get('.grid a').trigger('click')
      await flushPromises()
      expect(address()).toBe('/recipes/r1')

      router.back()
      await flushPromises()

      expect(address()).toBe('/recipes?diet=vegan')
      const back = wrapper!
      expect(chipTexts(back)).toEqual(['Vegan'])
      expect(titles(back)).toEqual(['Linsencurry', 'Kürbissuppe'])
    })
  })

  describe('no hits with filters', () => {
    it('says which filters, suggests what to drop and leads to other areas', async () => {
      const w = await mountView('/recipes?diet=vegan&course=breakfast')

      expect(w.get('.total').text()).toBe('0 Treffer in „Meine“, gefiltert')
      expect(w.find('.grid').exists()).toBe(false)
      expect(w.find('.note').exists()).toBe(false)
      expect(w.get('.no-results h2').text()).toBe('Keine Rezepte mit diesen Filtern')
      expect(w.get('.no-results .hint').text()).toBe(
        'In „Meine“ passt kein Rezept zu beiden Filtern.',
      )
      expect(w.get('.others h3').text()).toBe('So gibt es Treffer')
      // Most hits first; then the other areas with the same filter.
      expect(w.findAll('.others li').map((li) => li.text())).toEqual([
        'Ohne Filter „Frühstück“: 2 Treffer',
        'Ohne Filter „Vegan“: 1 Treffer',
        'In „Haushalte“: 1 Treffer',
      ])
      expect(w.get('.no-results .reset').text()).toBe('Alle Filter zurücksetzen')
    })

    it('drops the suggested filter and puts the focus on the filter button', async () => {
      const w = await mountView('/recipes?diet=vegan&course=breakfast')

      await w.findAll('.others button')[0]!.trigger('click')
      await flushPromises()

      expect(address()).toBe('/recipes?diet=vegan')
      expect(titles(w)).toEqual(['Linsencurry', 'Kürbissuppe'])
      expect(document.activeElement).toBe(filterButton(w).element)
    })

    it('keeps the filter on the way to another area', async () => {
      const w = await mountView('/recipes?diet=vegan&course=breakfast')

      await w.get('.others a').trigger('click')
      await flushPromises()

      expect(address()).toBe('/recipes?diet=vegan&course=breakfast&area=households')
      expect(titles(w)).toEqual(['Porridge'])
      expect(chipTexts(w)).toEqual(['Vegan', 'Frühstück'])
    })

    it('resets all filters', async () => {
      const w = await mountView('/recipes?diet=vegan&course=breakfast')

      await w.get('.no-results .reset').trigger('click')
      await flushPromises()

      expect(address()).toBe('/recipes')
      expect(titles(w)).toHaveLength(5)
      expect(document.activeElement).toBe(filterButton(w).element)
    })

    it('counts other areas with the same search and filter', async () => {
      // "Menemen" is in "Haushalte", but not vegan.
      const w = await mountView('/recipes?q=menemen&diet=vegan')

      expect(w.get('.no-results h2').text()).toBe('Nichts gefunden für „menemen“')
      expect(w.get('.no-results .hint').text()).toBe(
        'In „Meine“ passt kein Rezept zu diesem Filter und der Suche.',
      )
      expect(w.find('.others').exists()).toBe(false)
    })

    it.each([
      { path: '/recipes?course=drink', hint: 'zu diesem Filter.' },
      { path: '/recipes?course=drink&diet=vegan', hint: 'zu beiden Filtern.' },
      { path: '/recipes?course=drink&diet=vegan&time=20', hint: 'zu allen 3 Filtern.' },
      { path: '/recipes?q=x&course=drink&diet=vegan', hint: 'zu beiden Filtern und der Suche.' },
      {
        path: '/recipes?q=x&course=drink&diet=vegan&time=20',
        hint: 'zu allen 3 Filtern und der Suche.',
      },
    ])('names the filters of $path', async ({ path, hint }) => {
      const w = await mountView(path)

      expect(w.get('.no-results .hint').text()).toBe(`In „Meine“ passt kein Rezept ${hint}`)
    })

    it('speaks English', async () => {
      const w = await mountView('/recipes?diet=vegan&course=breakfast', 'en')

      expect(chipTexts(w)).toEqual(['Vegan', 'Breakfast'])
      expect(chips(w)[0]!.attributes('aria-label')).toBe('Remove filter Vegan')
      expect(w.get('.filter-chips ul').attributes('aria-label')).toBe('Active filters')
      expect(clearAll(w).text()).toBe('Clear all')
      expect(w.get('.total').text()).toBe('0 hits in “Mine”, filtered')
      expect(w.get('.no-results h2').text()).toBe('No recipes with these filters')
      expect(w.get('.no-results .hint').text()).toBe('No recipe in “Mine” matches both filters.')
      expect(w.get('.others h3').text()).toBe('Ways to get hits')
      expect(w.findAll('.others li').map((li) => li.text())).toEqual([
        'Without filter “Breakfast”: 2 hits',
        'Without filter “Vegan”: 1 hit',
        'In “Households”: 1 hit',
      ])
      expect(w.get('.no-results .reset').text()).toBe('Reset all filters')
    })
  })

  describe('in an empty area', () => {
    beforeEach(() => collection(MENEMEN, PORRIDGE))

    it('leads to the other areas with hits for the filter below the empty state', async () => {
      const w = await mountView('/recipes?area=saved&diet=vegan')

      expect(w.get('.empty-state .title').text()).toBe('Noch nichts gemerkt')
      // The empty state says why; no "nothing passes", no suggestions.
      expect(w.find('.no-results h2').exists()).toBe(false)
      expect(w.find('.no-results .reset').exists()).toBe(false)
      expect(w.get('.others h3').text()).toBe('Gefunden in einem anderen Bereich')
      expect(w.findAll('.others a').map((a) => a.text())).toEqual([
        'In „Meine“: 2 Treffer',
        'In „Haushalte“: 1 Treffer',
      ])

      await w.get('.others a').trigger('click')
      await flushPromises()

      expect(address()).toBe('/recipes?diet=vegan')
      expect(titles(w)).toEqual(['Linsencurry', 'Kürbissuppe'])
    })
  })

  it('filters the saved recipes on this device offline', async () => {
    const copy = (r: Recipe) => ({ id: r.id, savedAt: '2026-01-06T10:00:00Z', recipe: asCopy(r) })
    fake.storage.readSavedRecipes.mockResolvedValue([
      copy(recipe({ id: 's1', title: 'Menemen', diets: ['vegetarian'] })),
      copy(recipe({ id: 's2', title: 'Porridge', diets: ['vegetarian', 'vegan'] })),
      copy(recipe({ id: 's3', title: 'Gulasch' })),
    ])
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)

    const w = await mountView('/recipes?area=saved&diet=vegan')

    expect(titles(w)).toEqual(['Porridge'])
    expect(w.get('.total').text()).toBe('1 Treffer in „Gemerkt“, gefiltert')
  })

  it('reads the number of filtered hits out 1 s after the last change', async () => {
    fakeTimers()
    const w = await mountView('/recipes?diet=vegan&course=main')

    await chips(w)[1]!.trigger('click')
    await flushPromises()
    vi.advanceTimersByTime(999)
    await flushPromises()
    expect(live(w).text()).not.toBe('2 Treffer in „Meine“, gefiltert')

    vi.advanceTimersByTime(1)
    await flushPromises()
    expect(live(w).text()).toBe('2 Treffer in „Meine“, gefiltert')

    // Without search and filter the region is empty at once.
    await chips(w)[0]!.trigger('click')
    await flushPromises()
    expect(live(w).text()).toBe('')
  })
})
