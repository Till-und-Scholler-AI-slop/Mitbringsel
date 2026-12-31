import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { h } from 'vue'
import { RouterView, type Router } from 'vue-router'

import { recipesViewProps } from '@/components/recipes/recipeAreas'
import { RECIPE_SORTS_STORAGE_KEY, SEARCH_ADDRESS_DELAY_MS } from '@/composables/useRecipeArea'
import { createAppI18n } from '@/i18n'
import { asCopy } from '@/services/savedRecipes'
import { makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeIngredient, RecipeSummary } from '@/types/api'

import RecipesView from '../RecipesView.vue'

// Search and sort of the recipes area (#285, area PR 6): the search row,
// the highlight, no hits with the other areas, `?q=` in the address, the
// live region and the sort per area on this device.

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

// The own recipes of the board "rezepte-bereich3-suche", newest first.
const OWN = [
  recipe({ id: 'r1', title: 'Linsencurry', createdAt: '2026-01-05T10:00:00Z' }),
  recipe({
    id: 'r2',
    title: 'Kürbissuppe',
    durationMinutes: 40,
    ingredients: ingredients('Kürbis', 'Rote Linsen'),
    createdAt: '2026-01-04T10:00:00Z',
  }),
  recipe({
    id: 'r3',
    title: 'Lasagne, vegetarisch',
    durationMinutes: 75,
    ingredients: ingredients('Nudelplatten', 'Linsen'),
    createdAt: '2026-01-03T10:00:00Z',
  }),
  recipe({
    id: 'r4',
    title: 'Pfannkuchen',
    durationMinutes: 20,
    createdAt: '2026-01-02T10:00:00Z',
  }),
]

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
  collection()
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

// From the start page into the area, so the way back is known.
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
  return wrapper
}

// The address is written by timers; the rest of the page needs none.
function fakeTimers() {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
}

const field = (w: VueWrapper) => w.get<HTMLInputElement>('input[type="search"]')
const titles = (w: VueWrapper) => w.findAll('.grid > li').map((li) => li.get('h2').text())
const marks = (w: VueWrapper) => w.findAll('.grid mark').map((m) => m.text())
const live = (w: VueWrapper) => w.get('p.sr-only[role="status"]')
const address = () => router.currentRoute.value.fullPath

async function type(w: VueWrapper, text: string) {
  await field(w).setValue(text)
  await flushPromises()
}

describe('RecipesView search', () => {
  it('finds in titles and ingredients at once and highlights where', async () => {
    const w = await mountView()
    expect(field(w).attributes('aria-label')).toBe('In „Meine“ suchen, in Titel und Zutaten')

    await type(w, 'lins')

    expect(titles(w)).toEqual(['Linsencurry', 'Kürbissuppe', 'Lasagne, vegetarisch'])
    expect(w.get('.total').text()).toBe('3 Treffer in „Meine“')
    // In the title; else the first matching ingredient under "Zutat:".
    expect(marks(w)).toEqual(['Lins', 'Lins', 'Lins'])
    expect(w.findAll('.ingredient').map((p) => p.text())).toEqual([
      'Zutat: Rote Linsen',
      'Zutat: Linsen',
    ])
    // The note under the grid is for the whole area, not for hits.
    expect(w.find('.note').exists()).toBe(false)
  })

  it('folds case and accents and searches anywhere in a word', async () => {
    const w = await mountView()

    await type(w, '  KURBIS ')

    expect(titles(w)).toEqual(['Kürbissuppe'])
    expect(marks(w)).toEqual(['Kürbis'])

    await type(w, 'curry')

    expect(titles(w)).toEqual(['Linsencurry'])
    expect(marks(w)).toEqual(['curry'])
  })

  it('puts the search into the address 300 ms after the last keystroke, without a history entry', async () => {
    fakeTimers()
    const w = await mountView()

    await type(w, 'lin')
    vi.advanceTimersByTime(SEARCH_ADDRESS_DELAY_MS - 1)
    await type(w, 'lins')
    vi.advanceTimersByTime(SEARCH_ADDRESS_DELAY_MS - 1)
    await flushPromises()
    expect(address()).toBe('/recipes')

    vi.advanceTimersByTime(1)
    await flushPromises()
    expect(address()).toBe('/recipes?q=lins')

    router.back()
    await flushPromises()
    expect(address()).toBe('/')
  })

  it('puts the search into the address at once when the field lets go of it', async () => {
    fakeTimers()
    const w = await mountView()

    await type(w, 'kürbis ')
    await field(w).trigger('blur')
    await flushPromises()

    // Trimmed in the address.
    expect(address()).toBe('/recipes?q=k%C3%BCrbis')

    await type(w, 'linsen')
    await field(w).trigger('keydown', { key: 'Enter' })
    await flushPromises()

    expect(address()).toBe('/recipes?q=linsen')
  })

  it('keeps the area and finds again from the address (reload, back from a recipe)', async () => {
    const w = await mountView('/recipes?q=Lasagne')

    expect(field(w).element.value).toBe('Lasagne')
    expect(titles(w)).toEqual(['Lasagne, vegetarisch'])

    await router.push('/recipes?q=Pfann')
    await flushPromises()

    expect(field(w).element.value).toBe('Pfann')
    expect(titles(w)).toEqual(['Pfannkuchen'])
  })

  it('loses nothing typed while its own address lands', async () => {
    fakeTimers()
    const w = await mountView()
    let land = () => {}
    // The write is held up until the user typed on.
    router.beforeEach(() => new Promise<void>((resolve) => (land = resolve)))

    await type(w, 'lin')
    vi.advanceTimersByTime(SEARCH_ADDRESS_DELAY_MS)
    await type(w, 'linsen')
    land()
    await flushPromises()

    expect(address()).toBe('/recipes?q=lin')
    expect(field(w).element.value).toBe('linsen')
    expect(titles(w)).toEqual(['Linsencurry', 'Kürbissuppe', 'Lasagne, vegetarisch'])
  })

  it('clears the search with the button, in the address too, and gives the field the focus', async () => {
    const w = await mountView('/recipes?q=lins')

    await w.get('button[aria-label="Suche leeren"]').trigger('click')
    await flushPromises()

    expect(field(w).element.value).toBe('')
    expect(address()).toBe('/recipes')
    expect(titles(w)).toHaveLength(4)
    expect(w.get('.total').text()).toBe('4 Rezepte')
    expect(document.activeElement).toBe(field(w).element)
    expect(w.find('button[aria-label="Suche leeren"]').exists()).toBe(false)
  })

  it('clears the search when the bar switches the area', async () => {
    const w = await mountView('/recipes?q=lins')

    await w
      .findAll('nav.area-bar a')
      .find((a) => a.text().includes('Haushalte'))!
      .trigger('click')
    await flushPromises()

    expect(address()).toBe('/recipes?area=households')
    expect(field(w).element.value).toBe('')
  })

  const barEntry = (w: VueWrapper, label: string) =>
    w.findAll('nav.area-bar a').find((a) => a.text().includes(label))!

  it('clears a search the bar switches away from before it reached the address', async () => {
    fakeTimers()
    const w = await mountView()

    // A tap on a link does not always blur the field (iPad with a keyboard).
    await type(w, 'lins')
    await barEntry(w, 'Haushalte').trigger('click')
    await flushPromises()
    vi.advanceTimersByTime(SEARCH_ADDRESS_DELAY_MS)
    await flushPromises()

    expect(address()).toBe('/recipes?area=households')
    expect(field(w).element.value).toBe('')
  })

  describe('a tap that overtakes the search on its way into the address', () => {
    // Holds the write of the search until land() runs; other navigations pass.
    let land: () => void
    function holdSearchWrite() {
      land = () => {}
      router.beforeEach((to) =>
        typeof to.query.q === 'string'
          ? new Promise<void>((resolve) => (land = resolve))
          : undefined,
      )
    }

    it('on another area: the search goes, as with the bar', async () => {
      const w = await mountView()
      holdSearchWrite()

      await type(w, 'lins')
      await field(w).trigger('blur')
      await barEntry(w, 'Haushalte').trigger('click')
      land()
      await flushPromises()

      expect(address()).toBe('/recipes?area=households')
      expect(field(w).element.value).toBe('')
    })

    it('on the same area: field and address agree', async () => {
      const w = await mountView()
      holdSearchWrite()

      await type(w, 'lins')
      await field(w).trigger('blur')
      await barEntry(w, 'Meine').trigger('click')
      land()
      await flushPromises()

      expect(address()).toBe('/recipes')
      expect(field(w).element.value).toBe('')
      expect(titles(w)).toHaveLength(4)
    })
  })

  it('writes nothing once the page is on its way out', async () => {
    fakeTimers()
    const w = await mountView()
    await type(w, 'lins')

    // The field lets go of the search after the route moved on to the
    // recipe, before the page is gone.
    const input = field(w).element
    router.afterEach(() => void input.dispatchEvent(new Event('blur')))
    await router.push('/recipes/r1')
    vi.advanceTimersByTime(SEARCH_ADDRESS_DELAY_MS)
    await flushPromises()

    expect(address()).toBe('/recipes/r1')
  })

  describe('no hits', () => {
    beforeEach(() => {
      collection(
        summary({ id: 'h1', title: 'Käsespätzle' }, ['household']),
        summary({ id: 's1', title: 'Spätzle mit Linsen' }, ['saved'], '2026-01-06T10:00:00Z'),
      )
    })

    it('says so and leads to the other areas with hits, keeping the search', async () => {
      const w = await mountView()
      await flushPromises()

      await type(w, 'spätzle')

      expect(w.get('.total').text()).toBe('0 Treffer in „Meine“')
      expect(w.find('.grid').exists()).toBe(false)
      expect(w.get('.no-results h2').text()).toBe('Nichts gefunden für „spätzle“')
      expect(w.get('.no-results .hint').text()).toBe(
        'Gesucht wird in Titel und Zutaten, nur in „Meine“.',
      )
      expect(w.get('.others h3').text()).toBe('Gefunden in einem anderen Bereich')
      const others = w.findAll('.others a')
      expect(others.map((a) => a.text())).toEqual([
        'In „Haushalte“: 1 Treffer',
        'In „Gemerkt“: 1 Treffer',
      ])

      await others[0]!.trigger('click')
      await flushPromises()

      // Another area, the same search, no history entry.
      expect(address()).toBe('/recipes?q=sp%C3%A4tzle&area=households')
      expect(field(w).element.value).toBe('spätzle')
      expect(titles(w)).toEqual(['Käsespätzle'])
      router.back()
      await flushPromises()
      expect(address()).toBe('/')
    })

    it('offers no other area that has no hit', async () => {
      const w = await mountView('/recipes?q=tofu')
      await flushPromises()

      expect(w.get('.no-results h2').text()).toBe('Nichts gefunden für „tofu“')
      expect(w.find('.others').exists()).toBe(false)
    })

    it('offline counts only the areas one can open', async () => {
      const w = await mountView()
      await flushPromises()
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      window.dispatchEvent(new Event('offline'))

      await type(w, 'spätzle')

      expect(w.find('.no-results').exists()).toBe(true)
      expect(w.find('.others').exists()).toBe(false)
    })

    it('offline leads to the saved recipes on this device, and searches them', async () => {
      const copy = recipe({
        id: 's1',
        title: 'Spätzle mit Linsen',
        ingredients: ingredients('Mehl', 'Berglinsen'),
      })
      fake.storage.readSavedRecipes.mockResolvedValue([
        { id: 's1', savedAt: '2026-01-06T10:00:00Z', recipe: asCopy(copy) },
        {
          id: 's2',
          savedAt: '2026-01-07T10:00:00Z',
          recipe: asCopy(recipe({ id: 's2', title: 'Bananenbrot' })),
        },
      ])
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      const w = await mountView('/recipes?q=spätzle')

      const others = w.findAll('.others a')
      expect(others.map((a) => a.text())).toEqual(['In „Gemerkt“: 1 Treffer'])
      await others[0]!.trigger('click')
      await flushPromises()

      expect(titles(w)).toEqual(['Spätzle mit Linsen'])
      expect(w.get('.total').text()).toBe('1 Treffer in „Gemerkt“')
      await type(w, 'berglinsen')
      expect(titles(w)).toEqual(['Spätzle mit Linsen'])
      expect(marks(w)).toEqual(['Berglinsen'])
    })

    it('speaks English', async () => {
      const w = await mountView('/recipes?q=sp%C3%A4tzle', 'en')
      await flushPromises()

      expect(field(w).attributes('aria-label')).toBe('Search “Mine”, in titles and ingredients')
      expect(w.get('.total').text()).toBe('0 hits in “Mine”')
      expect(w.get('.no-results h2').text()).toBe('Nothing found for “spätzle”')
      expect(w.get('.no-results .hint').text()).toBe(
        'Searched in titles and ingredients, only in “Mine”.',
      )
      expect(w.findAll('.others a').map((a) => a.text())).toEqual([
        'In “Households”: 1 hit',
        'In “Saved”: 1 hit',
      ])
    })
  })

  describe('in an empty area', () => {
    beforeEach(() => {
      collection(summary({ id: 'h1', title: 'Käsespätzle' }, ['household']))
    })

    it('leads to the other areas with hits below the empty state', async () => {
      fakeTimers()
      const w = await mountView('/recipes?area=saved')
      await flushPromises()

      await type(w, 'spätzle')

      expect(w.get('.empty-state .title').text()).toBe('Noch nichts gemerkt')
      // The empty state says why; no "nothing found" on top.
      expect(w.find('.no-results h2').exists()).toBe(false)
      const others = w.findAll('.others a')
      expect(others.map((a) => a.text())).toEqual(['In „Haushalte“: 1 Treffer'])
      vi.advanceTimersByTime(1000)
      await flushPromises()
      expect(live(w).text()).toBe('0 Treffer in „Gemerkt“')

      await others[0]!.trigger('click')
      await flushPromises()

      expect(address()).toBe('/recipes?q=sp%C3%A4tzle&area=households')
      expect(titles(w)).toEqual(['Käsespätzle'])
    })

    it('shows only the empty state without hits elsewhere', async () => {
      const w = await mountView('/recipes?area=saved&q=tofu')
      await flushPromises()

      expect(w.get('.empty-state .title').text()).toBe('Noch nichts gemerkt')
      expect(w.find('.no-results').exists()).toBe(false)
    })

    it('offline counts only the areas one can open', async () => {
      fake.services.recipes.getMany.mockResolvedValue([])
      fake.storage.readRecipes.mockResolvedValue([])
      fake.services.recipes.collection.mockResolvedValue([
        summary({ id: 'h1', title: 'Käsespätzle' }, ['household']),
      ])
      const w = await mountView('/recipes?q=spätzle')
      await flushPromises()
      expect(w.get('.empty-state .title').text()).toBe('Noch kein eigenes Rezept')
      expect(w.findAll('.others a').map((a) => a.text())).toEqual(['In „Haushalte“: 1 Treffer'])

      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      window.dispatchEvent(new Event('offline'))
      await flushPromises()

      expect(w.find('.no-results').exists()).toBe(false)
    })
  })

  it('reads the number of hits out 1 s after the last change, not while typing', async () => {
    fakeTimers()
    const w = await mountView()
    expect(live(w).text()).toBe('')

    // "k": 2 hits, then "lins": 3; only the last is read out.
    await type(w, 'k')
    vi.advanceTimersByTime(900)
    await type(w, 'lins')
    vi.advanceTimersByTime(999)
    await flushPromises()
    expect(live(w).text()).toBe('')

    vi.advanceTimersByTime(1)
    await flushPromises()
    expect(live(w).text()).toBe('3 Treffer in „Meine“')

    // Without a search the region is empty at once.
    await type(w, '')
    expect(live(w).text()).toBe('')
  })
})

describe('RecipesView sort', () => {
  const sortButton = (w: VueWrapper) => w.get('button[aria-haspopup="menu"]')

  async function openMenu(w: VueWrapper) {
    await sortButton(w).trigger('click')
    await flushPromises()
  }

  const options = (w: VueWrapper) =>
    w.findAll('[role="menuitemradio"]').map((o) => o.get('.label').text())

  async function choose(w: VueWrapper, label: string) {
    await openMenu(w)
    await w
      .findAll('[role="menuitemradio"]')
      .find((o) => o.get('.label').text() === label)!
      .trigger('click')
    await flushPromises()
  }

  it('sorts newest first, and as chosen, remembered per area on this device', async () => {
    const w = await mountView()
    expect(sortButton(w).attributes('aria-label')).toBe('Sortieren: Neueste zuerst')
    expect(titles(w)).toEqual(['Linsencurry', 'Kürbissuppe', 'Lasagne, vegetarisch', 'Pfannkuchen'])

    await openMenu(w)
    expect(options(w)).toEqual(['Neueste zuerst', 'A–Z', 'Schnellste zuerst'])
    // Phones dim the page behind the menu.
    expect(w.find('.dim').exists()).toBe(true)

    await w.findAll('[role="menuitemradio"]')[2]!.trigger('click')
    await flushPromises()

    expect(w.find('.dim').exists()).toBe(false)
    expect(sortButton(w).attributes('aria-label')).toBe('Sortieren: Schnellste zuerst')
    // Without a duration at the end, then by title.
    expect(titles(w)).toEqual(['Pfannkuchen', 'Kürbissuppe', 'Lasagne, vegetarisch', 'Linsencurry'])
    expect(JSON.parse(localStorage.getItem(RECIPE_SORTS_STORAGE_KEY)!)).toEqual({
      mine: 'fastest',
    })
    // Not in the address.
    expect(address()).toBe('/recipes')

    // Another area has its own sort.
    await router.replace('/recipes?area=households')
    await flushPromises()
    expect(sortButton(w).attributes('aria-label')).toBe('Sortieren: Neueste zuerst')

    await router.replace('/recipes')
    await flushPromises()
    expect(sortButton(w).attributes('aria-label')).toBe('Sortieren: Schnellste zuerst')
  })

  it('keeps the sort after a reload', async () => {
    localStorage.setItem(RECIPE_SORTS_STORAGE_KEY, JSON.stringify({ mine: 'title' }))

    const w = await mountView()

    expect(sortButton(w).attributes('aria-label')).toBe('Sortieren: A–Z')
    expect(titles(w)).toEqual(['Kürbissuppe', 'Lasagne, vegetarisch', 'Linsencurry', 'Pfannkuchen'])
  })

  it('sorts the hits of a search the same way', async () => {
    const w = await mountView('/recipes?q=lins')

    await choose(w, 'A–Z')

    expect(titles(w)).toEqual(['Kürbissuppe', 'Lasagne, vegetarisch', 'Linsencurry'])
  })

  it('offers "Recently saved" first in "Saved"', async () => {
    collection(
      summary({ id: 's1', title: 'Apfelkuchen' }, ['saved'], '2026-01-01T10:00:00Z'),
      summary({ id: 's2', title: 'Shakshuka' }, ['saved'], '2026-01-07T10:00:00Z'),
    )
    const w = await mountView('/recipes?area=saved')
    await flushPromises()

    expect(sortButton(w).attributes('aria-label')).toBe('Sortieren: Zuletzt gemerkt')
    expect(titles(w)).toEqual(['Shakshuka', 'Apfelkuchen'])
    await openMenu(w)
    expect(options(w)).toEqual(['Zuletzt gemerkt', 'A–Z', 'Schnellste zuerst'])
  })

  it.each([
    { stored: '{"mine":"lastSaved"}', why: 'a sort the area does not offer' },
    { stored: '{"mine":"oldest"}', why: 'an unknown sort' },
    { stored: 'not json', why: 'a broken entry' },
  ])('starts with the first sort for $why', async ({ stored }) => {
    localStorage.setItem(RECIPE_SORTS_STORAGE_KEY, stored)

    const w = await mountView()

    expect(sortButton(w).attributes('aria-label')).toBe('Sortieren: Neueste zuerst')
    expect(titles(w)[0]).toBe('Linsencurry')
  })

  it('sorts the saved recipes on this device offline', async () => {
    const copy = (id: string, title: string, durationMinutes: number, savedAt: string) => ({
      id,
      savedAt,
      recipe: asCopy(recipe({ id, title, durationMinutes })),
    })
    fake.storage.readSavedRecipes.mockResolvedValue([
      copy('s1', 'Zimtschnecken', 90, '2026-01-06T10:00:00Z'),
      copy('s2', 'Bananenbrot', 60, '2026-01-07T10:00:00Z'),
      copy('s3', 'Rührei', 10, '2026-01-05T10:00:00Z'),
    ])
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const w = await mountView('/recipes?area=saved')
    expect(titles(w)).toEqual(['Bananenbrot', 'Zimtschnecken', 'Rührei'])

    await choose(w, 'Schnellste zuerst')

    expect(titles(w)).toEqual(['Rührei', 'Bananenbrot', 'Zimtschnecken'])
  })

  it('sorts without localStorage, for this visit only', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    const w = await mountView()

    await choose(w, 'A–Z')

    expect(sortButton(w).attributes('aria-label')).toBe('Sortieren: A–Z')
  })
})
