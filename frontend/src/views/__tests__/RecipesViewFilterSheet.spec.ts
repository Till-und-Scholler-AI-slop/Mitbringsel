import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { h } from 'vue'
import { RouterView, type Router } from 'vue-router'

import { recipesViewProps } from '@/components/recipes/recipeAreas'
import { createAppI18n } from '@/i18n'
import { makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter, stubMatchMedia } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeIngredient, RecipeSummary } from '@/types/api'

import RecipesView from '../RecipesView.vue'

// The filter button and sheet of the recipes area (#285, area PR 7b): the
// button with the number of active filters, the sheet on a copy that only
// its button applies, the groups, the time as one choice and the
// ingredient terms.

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

const field = (w: VueWrapper) => w.get<HTMLInputElement>('input[type="search"]')
const filterButton = (w: VueWrapper) => w.get('.search-row button.filter')
const titles = (w: VueWrapper) => w.findAll('.grid > li').map((li) => li.get('h2').text())
const chips = (w: VueWrapper) => w.findAll('.filter-chips .chip')
const chipTexts = (w: VueWrapper) => chips(w).map((c) => c.text())
const address = () => router.currentRoute.value.fullPath

const sheet = (w: VueWrapper) => w.get<HTMLDialogElement>('dialog.filter-sheet')
const isOpen = (w: VueWrapper) => sheet(w).element.hasAttribute('open')
const groups = (w: VueWrapper) => w.findAll('.filter-sheet fieldset')
// Each legend: its title and its rule (empty where the board names none).
const legends = (w: VueWrapper) =>
  groups(w).map((g) => {
    const hint = g.find('.hint')
    return [g.get('.legend-title').text(), hint.exists() ? hint.text() : '']
  })
const option = (w: VueWrapper, text: string) =>
  w.findAll('.filter-sheet .option').find((b) => b.text() === text)!
const pressed = (w: VueWrapper) =>
  w.findAll('.filter-sheet .option[aria-pressed="true"]').map((b) => b.text())
const applyButton = (w: VueWrapper) => w.get('.filter-sheet .apply')
const term = (w: VueWrapper) => w.get<HTMLInputElement>('.filter-sheet .ingredients input')
const terms = (w: VueWrapper) => w.findAll('.filter-sheet .term')
const addButton = (w: VueWrapper, list: 'include' | 'exclude') =>
  w.get(`.filter-sheet .add--${list}`)
const countStatus = (w: VueWrapper) => w.get('.filter-sheet p.count-status[role="status"]')
const termStatus = (w: VueWrapper) => w.get('.filter-sheet .ingredients p[role="status"]')

async function openSheet(w: VueWrapper) {
  await filterButton(w).trigger('click')
  await flushPromises()
}

async function addTerm(w: VueWrapper, text: string, list: 'include' | 'exclude') {
  await term(w).setValue(text)
  await addButton(w, list).trigger('click')
}

describe('RecipesView filter button', () => {
  it('names the number of active filters and opens a dialog', async () => {
    const w = await mountView()
    expect(filterButton(w).attributes()).toMatchObject({
      'aria-label': 'Filter',
      'aria-haspopup': 'dialog',
      'aria-expanded': 'false',
    })
    expect(filterButton(w).find('.count').exists()).toBe(false)

    await router.push('/recipes?diet=vegan&time=45&excl=Eier')
    await flushPromises()

    expect(filterButton(w).attributes('aria-label')).toBe('Filter, 3 aktiv')
    expect(filterButton(w).classes()).toContain('filter--active')
    expect(filterButton(w).get('.count').text()).toBe('3')
    expect(filterButton(w).get('.count').attributes('aria-hidden')).toBe('true')

    await openSheet(w)

    expect(isOpen(w)).toBe(true)
    expect(filterButton(w).attributes('aria-expanded')).toBe('true')
  })

  it('ends the sort menu at the filter button on the phone, at its own on the desktop', async () => {
    const w = await mountView()
    const menu = w.findComponent({ name: 'RecipeSortMenu' })
    expect(menu.props('alignTo')).toBe(filterButton(w).element)

    wrapper?.unmount()
    const media = stubMatchMedia(true)
    const wide = await mountView()
    expect(wide.findComponent({ name: 'RecipeSortMenu' }).props('alignTo')).toBeNull()
    expect(media.matchMedia).toHaveBeenCalledWith('(min-width: 48rem)')
    vi.unstubAllGlobals()
  })
})

describe('RecipesView filter sheet', () => {
  it('shows the groups in the order of the board, each with its rule', async () => {
    const w = await mountView()
    await openSheet(w)

    expect(sheet(w).get('h2').text()).toBe('Filter')
    expect(sheet(w).find('button[aria-label="Filter schließen ohne Übernehmen"]').exists()).toBe(
      true,
    )
    expect(legends(w)).toEqual([
      ['Ernährung', 'Alle gewählten müssen passen'],
      ['Menüart', 'Eins davon reicht'],
      ['Zubereitungszeit', 'Gesamtzeit laut Rezept'],
      ['Schwierigkeit', ''],
      ['Saison', 'Rezepte ohne Saison passen immer'],
      ['Küche', ''],
      ['Zutaten', 'Sucht am Wortanfang in den Zutaten'],
    ])
    expect(
      groups(w)[2]!
        .findAll('.option')
        .map((b) => b.text()),
    ).toEqual(['Bis 20\u00a0Min.', 'Bis 30\u00a0Min.', 'Bis 45\u00a0Min.', 'Bis 60\u00a0Min.'])
    expect(pressed(w)).toEqual([])
    expect(applyButton(w).text()).toBe('5 Rezepte anzeigen')
  })

  // The browser focuses the first [autofocus] in a dialog on showModal();
  // without one it would be "Zurücksetzen", which comes before the ×.
  it('puts the first focus on the ×, not on "Zurücksetzen" (owner decision)', async () => {
    const w = await mountView()
    await openSheet(w)

    const focusable = sheet(w).findAll('[autofocus]')
    expect(focusable).toHaveLength(1)
    expect(focusable[0]!.attributes('aria-label')).toBe('Filter schließen ohne Übernehmen')
    expect(sheet(w).get('.reset').attributes('autofocus')).toBeUndefined()
  })

  it('starts from the filter in force and counts the copy as one taps, without applying it', async () => {
    const w = await mountView('/recipes?diet=vegetarian')
    await openSheet(w)
    expect(pressed(w)).toEqual(['Vegetarisch'])
    expect(applyButton(w).text()).toBe('4 Rezepte anzeigen')

    await option(w, 'Vegan').trigger('click')

    expect(option(w, 'Vegan').attributes('aria-pressed')).toBe('true')
    expect(applyButton(w).text()).toBe('2 Rezepte anzeigen')
    // Nothing changed outside the sheet yet.
    expect(address()).toBe('/recipes?diet=vegetarian')
    expect(chipTexts(w)).toEqual(['Vegetarisch'])

    await option(w, 'Frühstück').trigger('click')
    expect(applyButton(w).text()).toBe('Anwenden · keine Treffer')

    await option(w, 'Frühstück').trigger('click')
    await option(w, 'Suppe').trigger('click')
    expect(applyButton(w).text()).toBe('1 Rezept anzeigen')
  })

  it('reads the button out 1 s after the last change in the sheet', async () => {
    const w = await mountView('/recipes?diet=vegetarian')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    await openSheet(w)
    // Opening says nothing; the dialog itself is announced.
    vi.advanceTimersByTime(1000)
    await flushPromises()
    expect(countStatus(w).text()).toBe('')

    await option(w, 'Vegan').trigger('click')
    vi.advanceTimersByTime(600)
    await option(w, 'Frühstück').trigger('click')
    vi.advanceTimersByTime(999)
    await flushPromises()
    expect(countStatus(w).text()).toBe('')
    vi.advanceTimersByTime(1)
    await flushPromises()
    expect(countStatus(w).text()).toBe('Anwenden · keine Treffer')

    // The same text after another change is said again: emptied first.
    await option(w, 'Glutenfrei').trigger('click')
    expect(countStatus(w).text()).toBe('')
    vi.advanceTimersByTime(1000)
    await flushPromises()
    expect(countStatus(w).text()).toBe('Anwenden · keine Treffer')

    await sheet(w).get('.reset').trigger('click')
    vi.advanceTimersByTime(1000)
    await flushPromises()
    expect(countStatus(w).text()).toBe('5 Rezepte anzeigen')

    // Closing drops what is pending.
    await option(w, 'Vegan').trigger('click')
    await sheet(w).get('button[aria-label="Filter schließen ohne Übernehmen"]').trigger('click')
    await flushPromises()
    await openSheet(w)
    vi.advanceTimersByTime(1000)
    await flushPromises()
    expect(countStatus(w).text()).toBe('')
  })

  it('counts within the search', async () => {
    const w = await mountView('/recipes?q=lins')
    await openSheet(w)
    expect(applyButton(w).text()).toBe('2 Rezepte anzeigen')

    await option(w, 'Suppe').trigger('click')
    expect(applyButton(w).text()).toBe('1 Rezept anzeigen')
  })

  it('applies the copy with its button, without a history entry', async () => {
    const w = await mountView('/recipes?q=e')
    await openSheet(w)

    await option(w, 'Vegan').trigger('click')
    await option(w, 'Bis 45\u00a0Min.').trigger('click')
    await applyButton(w).trigger('click')
    await flushPromises()

    expect(isOpen(w)).toBe(false)
    expect(address()).toBe('/recipes?q=e&diet=vegan&time=45')
    expect(chipTexts(w)).toEqual(['Vegan', 'Bis 45\u00a0Min.'])
    expect(titles(w)).toEqual(['Linsencurry', 'Kürbissuppe'])
    expect(field(w).element.value).toBe('e')

    router.back()
    await flushPromises()
    expect(address()).toBe('/')
  })

  it.each([
    ['×', (w: VueWrapper) => sheet(w).get('.close').trigger('click')],
    // The browser closes the dialog on Escape and fires "close".
    ['Escape', (w: VueWrapper) => sheet(w).element.close()],
    [
      'a tap beside it',
      async (w: VueWrapper) => {
        await sheet(w).trigger('pointerdown')
        await sheet(w).trigger('click')
      },
    ],
  ])('drops the copy on %s', async (_, close) => {
    const w = await mountView('/recipes?diet=vegan')
    await openSheet(w)
    await option(w, 'Suppe').trigger('click')

    await close(w)
    await flushPromises()

    expect(isOpen(w)).toBe(false)
    expect(address()).toBe('/recipes?diet=vegan')
    expect(chipTexts(w)).toEqual(['Vegan'])

    // Opened again, it starts from the filter in force.
    await openSheet(w)
    expect(pressed(w)).toEqual(['Vegan'])
  })

  it('empties the copy with "Zurücksetzen"', async () => {
    const w = await mountView('/recipes?diet=vegan&time=30')
    await openSheet(w)
    const reset = sheet(w).get('.reset')
    expect(reset.text()).toBe('Zurücksetzen')
    expect(reset.classes()).not.toContain('reset--idle')

    await reset.trigger('click')

    expect(pressed(w)).toEqual([])
    expect(reset.classes()).toContain('reset--idle')
    expect(address()).toBe('/recipes?diet=vegan&time=30')

    await applyButton(w).trigger('click')
    await flushPromises()
    expect(address()).toBe('/recipes')
  })

  it('chooses one time; the same again takes it back', async () => {
    const w = await mountView()
    await openSheet(w)

    await option(w, 'Bis 30\u00a0Min.').trigger('click')
    await option(w, 'Bis 45\u00a0Min.').trigger('click')
    expect(pressed(w)).toEqual(['Bis 45\u00a0Min.'])

    await option(w, 'Bis 45\u00a0Min.').trigger('click')
    expect(pressed(w)).toEqual([])
  })

  describe('ingredients', () => {
    it('adds terms to "Muss rein" and "Darf nicht rein"; a term lives in one list', async () => {
      const w = await mountView()
      await openSheet(w)
      expect(term(w).attributes()).toMatchObject({
        'aria-label': 'Zutat',
        placeholder: 'z. B. Pilze',
        maxlength: '50',
      })

      await addTerm(w, ' Eier ', 'exclude')
      expect(term(w).element.value).toBe('')
      await term(w).setValue('Linsen')
      await term(w).trigger('keydown', { key: 'Enter' })

      expect(terms(w).map((t) => t.text())).toEqual(['Mit Linsen', 'Ohne Eier'])
      expect(terms(w)[1]!.attributes('aria-label')).toBe('Ohne Eier entfernen')
      expect(applyButton(w).text()).toBe('2 Rezepte anzeigen')

      // Into the other list: it moves.
      await addTerm(w, 'eier', 'include')
      expect(terms(w).map((t) => t.text())).toEqual(['Mit Linsen', 'Mit eier'])

      // A blank term adds nothing.
      await addTerm(w, '   ', 'exclude')
      expect(terms(w)).toHaveLength(2)

      // One the list has already: it is in, so the field empties.
      await addTerm(w, 'LINSEN', 'include')
      expect(terms(w)).toHaveLength(2)
      expect(term(w).element.value).toBe('')

      await applyButton(w).trigger('click')
      await flushPromises()
      expect(address()).toBe('/recipes?incl=Linsen&incl=eier')
      expect(chipTexts(w)).toEqual(['Mit Linsen', 'Mit eier'])
    })

    it('puts the focus on the next term after removing one, else into the field', async () => {
      const w = await mountView('/recipes?incl=Linsen&excl=Eier')
      await openSheet(w)

      await terms(w)[0]!.trigger('click')
      await flushPromises()
      expect(terms(w).map((t) => t.text())).toEqual(['Ohne Eier'])
      expect(document.activeElement).toBe(terms(w)[0]!.element)

      await terms(w)[0]!.trigger('click')
      await flushPromises()
      expect(terms(w)).toHaveLength(0)
      expect(document.activeElement).toBe(term(w).element)
    })

    it('takes at most 10 terms and keeps what is typed beyond them', async () => {
      const ten = Array.from({ length: 10 }, (_, i) => `incl=t${i}`).join('&')
      const w = await mountView(`/recipes?${ten}`)
      await openSheet(w)
      expect(terms(w)).toHaveLength(10)
      const limit = sheet(w).get('.limit')
      expect(limit.text()).toBe(
        'Höchstens 10 Zutaten. Nimm eine heraus, um eine neue hinzuzufügen.',
      )
      expect(term(w).attributes('aria-describedby')).toBe(limit.attributes('id'))

      // The buttons name the limit too, and a refused add says it.
      for (const list of ['include', 'exclude'] as const) {
        expect(addButton(w, list).attributes('aria-describedby')).toBe(limit.attributes('id'))
      }
      expect(termStatus(w).text()).toBe('')

      await addTerm(w, 'Pilze', 'include')
      await flushPromises()

      expect(terms(w)).toHaveLength(10)
      expect(term(w).element.value).toBe('Pilze')
      expect(termStatus(w).text()).toBe(limit.text())

      // Again: emptied first, so it is said once more.
      const said: string[] = []
      const status = termStatus(w).element
      new MutationObserver(() => said.push(status.textContent ?? '')).observe(status, {
        childList: true,
        characterData: true,
        subtree: true,
      })
      await addButton(w, 'exclude').trigger('click')
      await flushPromises()
      expect(said).toEqual(['', limit.text()])

      // A term that moves to the other list is no refusal.
      await addTerm(w, 't1', 'exclude')
      await flushPromises()
      expect(termStatus(w).text()).toBe('')
      expect(terms(w).at(-1)!.text()).toBe('Ohne t1')
    })

    it('leaves Enter to an IME that is still composing', async () => {
      const w = await mountView()
      await openSheet(w)

      await term(w).setValue('きのこ')
      await term(w).trigger('keydown', { key: 'Enter', isComposing: true })
      expect(terms(w)).toHaveLength(0)
      expect(term(w).element.value).toBe('きのこ')

      await term(w).trigger('keydown', { key: 'Enter' })
      expect(terms(w).map((t) => t.text())).toEqual(['Mit きのこ'])
    })
  })

  it('speaks English', async () => {
    const w = await mountView('/recipes?diet=vegan', 'en')
    expect(filterButton(w).attributes('aria-label')).toBe('Filter, 1 active')

    await openSheet(w)

    expect(sheet(w).find('button[aria-label="Close filter without applying"]').exists()).toBe(true)
    expect(sheet(w).get('.reset').text()).toBe('Reset')
    expect(legends(w)).toEqual([
      ['Diet', 'All chosen must match'],
      ['Course', 'One of them is enough'],
      ['Time', 'Total time of the recipe'],
      ['Difficulty', ''],
      ['Season', 'Recipes without a season always match'],
      ['Cuisine', ''],
      ['Ingredients', 'Looks at the start of words in the ingredients'],
    ])
    expect(applyButton(w).text()).toBe('Show 2 recipes')
    await addTerm(w, 'Eggs', 'exclude')
    expect(terms(w)[0]!.attributes('aria-label')).toBe('Remove Without Eggs')
    await option(w, 'Breakfast').trigger('click')
    expect(applyButton(w).text()).toBe('Apply · no hits')
  })
})
