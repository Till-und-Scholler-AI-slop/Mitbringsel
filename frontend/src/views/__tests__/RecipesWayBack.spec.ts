import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createWebHistory, RouterView, type Router, type RouterHistory } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { installRecipesReturn } from '@/router/recipesReturn'
import { ApiError } from '@/services/api/client'
import { emptyRecipeContent } from '@/services/recipeContent'
import { makeGroup, makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeContent } from '@/types/api'

import RecipeEditorView from '../RecipeEditorView.vue'
import RecipeReadView from '../RecipeReadView.vue'

// Every way from a recipe or its editor to the recipes leads to the area one
// came from, with its search and filters (#463), and the browser's back from
// there to no page that was left. The back button of a recipe has its own
// spec (RecipeBackButton). Through a RouterView on the web history of jsdom,
// as only that knows the entries before the current one.

const ME = 'u1'
const STUB = { template: '<p />' }
const SEARCH = '/recipes?q=linsen'
const SAVED = '/recipes?area=saved&q=linsen&diet=vegan'

function curry(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({
    id: 'r1',
    author: { id: ME, displayName: 'Lena', avatarUrl: null },
    title: 'Linsencurry',
    steps: ['Zwiebel schneiden.'],
    ...overrides,
  })
}

const lasagne = () =>
  makeRecipe({
    id: 'r2',
    author: { id: 'u2', displayName: 'Sophie', avatarUrl: null },
    title: 'Lasagne',
    steps: ['Schichten.'],
  })

let fake: FakeStoresContext
let widthRem = 24
const histories: RouterHistory[] = []

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  widthRem = 24
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => {
      const min = /min-width:\s*([\d.]+)rem/.exec(query)
      return {
        matches: min ? widthRem >= Number(min[1]) : false,
        addEventListener: () => {},
        removeEventListener: () => {},
      }
    }),
  )
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  startApp()
})

afterEach(() => {
  while (histories.length > 0) histories.pop()?.destroy()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

function startApp() {
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([makeGroup({ id: 'g1', name: 'WG Kaiserstraße' })])
  fake.storage.readRecipes.mockResolvedValue([curry()])
  fake.services.recipes.get.mockImplementation((id) =>
    id === 'r1' || id === 'r2'
      ? Promise.resolve(id === 'r1' ? curry() : lasagne())
      : Promise.reject(new ApiError('RECIPE_NOT_FOUND', 404)),
  )
  fake.services.recipes.remove.mockResolvedValue(undefined)
}

/** Opens `paths` one after the other, then mounts the app's RouterView. */
async function open(...paths: string[]): Promise<Router> {
  const history = createWebHistory()
  histories.push(history)
  const router = createTestRouter(
    [
      { path: '/', name: 'home', component: STUB },
      { path: '/groups/:groupId', name: 'group', component: STUB },
      { path: '/groups/:groupId/lists/:listId', name: 'list', component: STUB },
      { path: '/recipes', name: 'recipes', component: STUB },
      { path: '/recipes/:id', name: 'recipe', component: RecipeReadView, props: true },
      { path: '/recipes/:id/edit', name: 'recipe-edit', component: RecipeEditorView, props: true },
    ],
    history,
  )
  installRecipesReturn(router)
  for (const path of paths) await router.push(path)
  mount(defineComponent({ setup: () => () => h(RouterView) }), {
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return router
}

/** A new app on the same entry of the tab's history, its memory gone. */
async function reload(path: string): Promise<Router> {
  document.body.innerHTML = ''
  histories.pop()?.destroy()
  startApp()
  return open(path)
}

/** A draft of a new recipe on this device; without content as just begun. */
function newDraft(content: Partial<RecipeContent> = {}): string {
  const { id } = fake.stores.recipes.startNew()
  if (Object.keys(content).length > 0) {
    fake.stores.recipes.updateDraft(id, { ...emptyRecipeContent(), ...content })
  }
  return id
}

const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim()
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const position = () => window.history.state.position as number
const drafts = () => Object.keys(fake.stores.recipes.drafts)
const crumb = () => document.querySelector<HTMLAnchorElement>('nav .crumb-link')!
const wayOut = () => document.querySelector<HTMLAnchorElement>('.missing a')!

async function click(target: string | HTMLElement) {
  const el =
    typeof target === 'string'
      ? [...document.querySelectorAll<HTMLElement>('button, [role="menuitem"]')].find(
          (b) => textOf(b) === target || b.getAttribute('aria-label') === target,
        )!
      : target
  el.click()
  await flushPromises()
}

/** Answers the question of the editor being left, once it is there. */
async function answer(text: string) {
  await vi.waitFor(() => expect(dialog()).not.toBeNull())
  await click(text)
}

/** Waits until `path` is shown and returns its position in the history. */
async function arrivesAt(router: Router, path: string): Promise<number> {
  await vi.waitFor(() => {
    expect(router.currentRoute.value.fullPath).toBe(path)
    expect(window.history.state.current).toBe(path)
  })
  await flushPromises()
  expect(router.currentRoute.value.fullPath).toBe(path)
  return position()
}

async function confirmDelete() {
  await click(dialog()!.querySelector<HTMLButtonElement>('.confirm')!)
}

async function deleteOnPage() {
  await click(document.querySelector<HTMLElement>('[aria-haspopup="menu"]')!)
  await click('Rezept löschen')
  await confirmDelete()
}

async function goOffline() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  window.dispatchEvent(new Event('offline'))
  await flushPromises()
}

describe('after deleting a recipe', () => {
  it('goes back to the area from its page, without a new entry', async () => {
    const router = await open('/', SEARCH, '/recipes/r1')
    const at = position()
    const entries = window.history.length

    await deleteOnPage()

    expect(await arrivesAt(router, SEARCH)).toBe(at - 1)
    expect(window.history.length).toBe(entries)
  })

  it.each([
    ['opened by its address', []],
    ['from the start page', ['/']],
    ['from a shopping list', ['/groups/g1/lists/l1']],
  ])('puts "Meine" in place of its page: %s', async (_, before) => {
    const router = await open(...before, '/recipes/r1')
    const at = position()

    await deleteOnPage()

    expect(await arrivesAt(router, '/recipes')).toBe(at)
    expect(window.history.state.back).toBe(before.at(-1) ?? null)
  })

  it.each([
    ['the phone', 24],
    ['the desktop', 90],
  ])('goes back past its page from the editor on %s', async (_, rem) => {
    widthRem = rem
    const router = await open('/', SEARCH, '/recipes/r1', '/recipes/r1/edit')
    const at = position()
    const entries = window.history.length

    await click('Rezept löschen')
    await confirmDelete()

    expect(await arrivesAt(router, SEARCH)).toBe(at - 2)
    expect(window.history.length).toBe(entries)
    // Back leaves the recipes, and forward opens no page of the recipe.
    const visited: string[] = []
    router.afterEach((to) => void visited.push(to.fullPath))
    router.forward()
    await vi.waitFor(() => expect(visited).toEqual(['/recipes/r1', SEARCH]))
    expect(await arrivesAt(router, SEARCH)).toBe(at - 2)
    router.back()
    expect(await arrivesAt(router, '/')).toBe(at - 3)
  })

  it('still knows the area after a reload of the editor', async () => {
    await open(SEARCH, '/recipes/r1', '/recipes/r1/edit')
    const at = position()
    const router = await reload('/recipes/r1/edit')

    await click('Rezept löschen')
    await confirmDelete()

    expect(await arrivesAt(router, SEARCH)).toBe(at - 2)
  })

  it('puts "Meine" in place of an editor without the area before it', async () => {
    const router = await open('/recipes/r1', '/recipes/r1/edit')
    const at = position()

    await click('Rezept löschen')
    await confirmDelete()

    expect(await arrivesAt(router, '/recipes')).toBe(at)
  })
})

describe('closing the editor of a new recipe', () => {
  it('goes back to the area when nothing was written', async () => {
    const id = newDraft()
    const router = await open('/', SAVED, `/recipes/${id}/edit`)
    const at = position()
    const entries = window.history.length

    await click('Schließen')

    expect(await arrivesAt(router, SAVED)).toBe(at - 1)
    expect(window.history.length).toBe(entries)
    expect(drafts()).toEqual([])
  })

  it('goes back only once for two quick taps', async () => {
    const id = newDraft()
    const router = await open('/', SAVED, `/recipes/${id}/edit`)
    const at = position()
    const x = document.querySelector<HTMLElement>('header.bar .action')!

    x.click()
    x.click()

    expect(await arrivesAt(router, SAVED)).toBe(at - 1)
    // A second step back would arrive a moment later.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(position()).toBe(at - 1)
  })

  it('goes back to the area when the draft is thrown away', async () => {
    const id = newDraft({ title: 'Lasagne' })
    const router = await open('/', SAVED, `/recipes/${id}/edit`)
    const at = position()

    await click('Schließen')
    await answer('Entwurf verwerfen')

    expect(await arrivesAt(router, SAVED)).toBe(at - 1)
    expect(drafts()).toEqual([])
  })

  it.each([
    ['a search it matches', '/recipes?q=linsen'],
    ['a filter it matches', '/recipes?diet=vegan'],
    ['"Meine" itself', '/recipes'],
  ])('goes back when the kept draft shows there: %s', async (_, area) => {
    const id = newDraft({ title: 'Linsencurry', diets: ['vegan'] })
    const router = await open('/', area, `/recipes/${id}/edit`)
    const at = position()

    await click('Schließen')
    await answer('Als Entwurf behalten')

    expect(await arrivesAt(router, area)).toBe(at - 1)
    expect(drafts()).toEqual([id])
  })

  it.each([
    ['another area', '/recipes?area=saved'],
    ['the households', '/recipes?area=households&q=linsen'],
    ['a search it does not match', '/recipes?q=lasagne'],
    ['a filter it does not match', '/recipes?q=linsen&diet=vegetarian'],
  ])('opens "Meine" when the kept draft does not show there: %s', async (_, area) => {
    const id = newDraft({ title: 'Linsencurry' })
    const router = await open('/', area, `/recipes/${id}/edit`)
    const at = position()

    await click('Schließen')
    await answer('Als Entwurf behalten')

    // In place of the editor: back is the area one came from.
    expect(await arrivesAt(router, '/recipes')).toBe(at)
    expect(drafts()).toEqual([id])
    router.back()
    expect(await arrivesAt(router, area)).toBe(at - 1)
  })

  it("leaves the browser's back a step back, also with a draft that does not show", async () => {
    const id = newDraft({ title: 'Linsencurry' })
    const router = await open('/', SAVED, `/recipes/${id}/edit`)
    const at = position()

    // "Weiterschreiben" after X must not change what back means.
    await click('Schließen')
    await answer('Weiterschreiben')
    router.back()
    await answer('Als Entwurf behalten')

    expect(await arrivesAt(router, SAVED)).toBe(at - 1)
  })

  it('opens "Meine" in place of an editor opened by its address', async () => {
    const id = newDraft({ title: 'Linsencurry' })
    const router = await open(`/recipes/${id}/edit`)
    const at = position()

    await click('Schließen')
    await answer('Als Entwurf behalten')

    expect(await arrivesAt(router, '/recipes')).toBe(at)
    expect(window.history.state.back).toBeNull()
  })

  it('goes back to the area when a reload finds no draft', async () => {
    await open('/', SAVED, `/recipes/${newDraft()}/edit`)
    const at = position()

    // An empty draft is not stored.
    const router = await reload(window.location.pathname)

    expect(await arrivesAt(router, SAVED)).toBe(at - 1)
  })
})

describe('"Rezepte" in the breadcrumbs of the desktop', () => {
  beforeEach(() => {
    widthRem = 90
  })

  it('goes back to the area, without a new entry', async () => {
    const router = await open('/', SAVED, `/recipes/${newDraft()}/edit`)
    const at = position()
    const entries = window.history.length
    expect(crumb().getAttribute('href')).toBe(SAVED)

    await click(crumb())

    expect(await arrivesAt(router, SAVED)).toBe(at - 1)
    expect(window.history.length).toBe(entries)
  })

  it('goes back past the page of the recipe', async () => {
    const router = await open('/', SEARCH, '/recipes/r1', '/recipes/r1/edit')
    const at = position()
    expect(crumb().getAttribute('href')).toBe(SEARCH)

    await click(crumb())

    expect(await arrivesAt(router, SEARCH)).toBe(at - 2)
  })

  it('opens "Meine" for a kept draft that does not show in the area', async () => {
    const id = newDraft({ title: 'Linsencurry' })
    const router = await open('/', SAVED, `/recipes/${id}/edit`)
    const at = position()

    await click(crumb())
    await answer('Als Entwurf behalten')

    expect(await arrivesAt(router, '/recipes')).toBe(at)
  })

  it('leaves a click with Ctrl to the browser', async () => {
    const router = await open(SAVED, `/recipes/${newDraft()}/edit`)
    let prevented: boolean | null = null
    // Last in line: jsdom cannot open links.
    window.addEventListener(
      'click',
      (e) => {
        prevented = e.defaultPrevented
        e.preventDefault()
      },
      { once: true },
    )

    crumb().dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true, ctrlKey: true }),
    )
    await flushPromises()

    expect(prevented).toBe(false)
    expect(router.currentRoute.value.name).toBe('recipe-edit')
  })
})

describe('a recipe deleted elsewhere', () => {
  beforeEach(() => {
    fake.storage.readRecipes.mockResolvedValue([])
    fake.services.recipes.get.mockRejectedValue(new ApiError('RECIPE_NOT_FOUND', 404))
  })

  it('leads from its page back to the area, without a new entry', async () => {
    const router = await open('/', SAVED, '/recipes/r1')
    const at = position()
    const entries = window.history.length
    expect(textOf(wayOut())).toBe('Zu den Rezepten')
    expect(wayOut().getAttribute('href')).toBe(SAVED)

    await click(wayOut())

    expect(await arrivesAt(router, SAVED)).toBe(at - 1)
    expect(window.history.length).toBe(entries)
  })

  it('has "Meine" in place of its page when that was opened by its address', async () => {
    const router = await open('/recipes/r1')
    const at = position()

    await click(wayOut())

    expect(await arrivesAt(router, '/recipes')).toBe(at)
  })
})

describe('a recipe deleted elsewhere while its editor is open', () => {
  async function editing() {
    const router = await open('/', SEARCH, '/recipes/r1', '/recipes/r1/edit')
    fake.services.recipes.collection.mockResolvedValueOnce([])
    await fake.stores.recipes.sync()
    await flushPromises()
    return router
  }

  it('goes back past its page with X', async () => {
    const router = await editing()
    const at = position()

    await click('Schließen')

    expect(await arrivesAt(router, SEARCH)).toBe(at - 2)
  })

  it('goes back past its page with "Verwerfen"', async () => {
    const router = await open('/', SEARCH, '/recipes/r1', '/recipes/r1/edit')
    const input = document.querySelector<HTMLInputElement>('.duration input')!
    input.value = '35'
    input.dispatchEvent(new Event('input'))
    fake.services.recipes.collection.mockResolvedValueOnce([])
    await fake.stores.recipes.sync()
    await flushPromises()
    const at = position()

    await click('Verwerfen')

    expect(await arrivesAt(router, SEARCH)).toBe(at - 2)
  })
})

// Its original is neither saved nor among the recipes opened last, e.g. after
// a reload. With it, the copy closes to the original (RecipeCopy.spec.ts).
describe('closing a copy offline without its original', () => {
  async function copying(area: string) {
    await fake.stores.auth.load()
    const router = await open('/', area, '/recipes/r2')
    await goOffline()
    await click(document.querySelector<HTMLElement>('[aria-haspopup="menu"]')!)
    await click(document.querySelector<HTMLElement>('[role="menuitem"]')!)
    expect(router.currentRoute.value.name).toBe('recipe-edit')
    vi.spyOn(fake.stores.recipes, 'heldRecipe').mockReturnValue(null)
    return router
  }

  it('goes back past the original to the area when it is thrown away', async () => {
    const router = await copying('/recipes?area=households&q=las')
    const at = position()

    await click('Schließen')
    await answer('Entwurf verwerfen')

    expect(await arrivesAt(router, '/recipes?area=households&q=las')).toBe(at - 2)
  })

  it('opens "Meine" when it is kept', async () => {
    const router = await copying('/recipes?area=households&q=las')
    const at = position()

    await click('Schließen')
    await answer('Als Entwurf behalten')

    expect(await arrivesAt(router, '/recipes')).toBe(at)
  })
})
