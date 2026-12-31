import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'

import { createAppI18n, type Locale } from '@/i18n'
import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import { asCopy } from '@/services/savedRecipes'
import { makeGroup, makeItem, makeList, makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter, deferred, stubMatchMedia } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeSummary } from '@/types/api'

import RecipeReadView from '../RecipeReadView.vue'

// Someone else's recipe on the recipe view (#652): the copy of a saved one on
// this device, and a recipe that is taken back while it is open. When a copy
// goes is in stores/__tests__/savedRecipes.spec.ts, the way back from copying
// it in RecipeCopy.spec.ts.

const ME = 'u1'
const HINT = 'Nicht mehr mit dir geteilt Das Rezept bleibt hier stehen, bis du die Seite verlässt.'

const offline = () => new ApiError(ERROR_CODE_NETWORK)
const notFound = () => new ApiError('RECIPE_NOT_FOUND', 404)
const groupChanged = {
  type: 'groupChanged',
  payload: { groupId: 'g1', actorId: 'u2' },
} as const
const groupRemoved = {
  type: 'groupRemoved',
  payload: { groupId: 'g1', actorId: 'u2', reason: 'removed' },
} as const

function curry(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({
    id: 'r1',
    author: { id: 'u2', displayName: 'Tom', avatarUrl: null },
    title: 'Linsencurry',
    visibility: 'households',
    servings: 4,
    saved: true,
    steps: ['Köcheln lassen.'],
    ingredients: [
      {
        name: 'Linsen',
        quantity: 200,
        unit: 'g',
        note: null,
        optional: false,
        section: null,
        step: 1,
      },
    ],
    ...overrides,
  })
}

const summaryOf = (recipe: Recipe): RecipeSummary => ({
  ...recipe,
  savedAt: recipe.saved ? '2026-02-01T10:00:00Z' : null,
  ingredientNames: ['Linsen'],
  relations: recipe.saved ? ['household', 'saved'] : ['household'],
})

let fake: FakeStoresContext

beforeEach(async () => {
  localStorage.clear()
  setNavigatorOnline(true)
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([makeGroup({ id: 'g1', name: 'WG' })])
  fake.services.recipes.getMany.mockResolvedValue([])
  serve(curry())
  await fake.stores.auth.load()
})

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

function setNavigatorOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
}

async function setOnline(online: boolean) {
  setNavigatorOnline(online)
  window.dispatchEvent(new Event(online ? 'online' : 'offline'))
  await flushPromises()
}

/** What the server has: this recipe, or null if the user may not read it. */
function serve(recipe: Recipe | null) {
  const { get, collection, getMany } = fake.services.recipes
  if (recipe) get.mockResolvedValue(recipe)
  else get.mockRejectedValue(notFound())
  collection.mockResolvedValue(recipe ? [summaryOf(recipe)] : [])
  getMany.mockResolvedValue(recipe ? [recipe] : [])
}

function serverUnreachable() {
  const { get, collection, getMany } = fake.services.recipes
  for (const request of [get, collection, getMany]) request.mockRejectedValue(offline())
}

/** The device holds the copy of this saved recipe. */
function onDevice(recipe: Recipe) {
  fake.storage.readSavedRecipes.mockResolvedValue([
    { id: recipe.id, savedAt: '2026-02-01T10:00:00Z', asOf: 1, recipe: asCopy(recipe) },
  ])
}

async function mountView({ locale = 'de' as Locale, id = 'r1' } = {}) {
  const router = createTestRouter()
  await router.push({ name: 'recipe', params: { id } })
  const wrapper = mount(RecipeReadView, {
    props: { id },
    global: { plugins: [createAppI18n([locale], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

/** The event of a household, after which the store asks for the collection. */
async function emit(event: typeof groupChanged | typeof groupRemoved) {
  fake.events.emit(event)
  await flushPromises()
}

const textOf = (w: VueWrapper, selector: string) =>
  w.get(selector).element.textContent?.replace(/\s+/g, ' ').trim()
const title = (w: VueWrapper) => w.get('h1').text()
const hint = (w: VueWrapper) => w.find('.intro > .hint')
const bookmark = (w: VueWrapper) => w.find<HTMLButtonElement>('button[aria-pressed]')
const buttonNamed = (w: VueWrapper, name: string) =>
  w.findAll<HTMLButtonElement>('button').find((b) => b.text() === name)
const more = (w: VueWrapper) => w.get('[aria-label="Eine Portion mehr"]').trigger('click')

describe('the copy of a saved recipe', () => {
  it('is there without a connection, with everything that works offline', async () => {
    onDevice(curry())
    serverUnreachable()
    setNavigatorOnline(false)

    const w = await mountView()

    expect(title(w)).toBe('Linsencurry')
    expect(w.find('.missing').exists()).toBe(false)
    expect(hint(w).exists()).toBe(false)
    expect(w.get('.author').text()).toContain('Tom')
    expect(bookmark(w).attributes()).toMatchObject({
      'aria-pressed': 'true',
      'aria-disabled': 'true',
    })
    expect(buttonNamed(w, 'Auf die Liste')).toBeDefined()
    expect(w.find('[aria-haspopup="menu"]').exists()).toBe(true)
    await more(w)
    expect(w.get('.slip .quantity').text()).toBe('250 g')
  })

  it('goes on a list without a connection', async () => {
    vi.spyOn(performance, 'now').mockReturnValue(10_000)
    const list = makeList({ id: 'l1', groupId: 'g1', name: 'Supermarkt' })
    fake.services.lists.list.mockResolvedValue([list])
    fake.services.items.list.mockResolvedValue([makeItem({ id: 'i1', listId: 'l1' })])
    await fake.stores.groups.load()
    await fake.stores.lists.load('g1')
    await fake.stores.items.load('l1')
    onDevice(curry())
    serverUnreachable()
    setNavigatorOnline(false)
    const w = await mountView()

    await buttonNamed(w, 'Auf die Liste')!.trigger('click')
    await flushPromises()
    vi.spyOn(performance, 'now').mockReturnValue(20_000)
    document.querySelector<HTMLButtonElement>('dialog.add-to-list[open] .submit')!.click()
    await flushPromises()

    const batches = fake.outbox.changes().flatMap((c) => (c.kind === 'addBatch' ? [c.batch] : []))
    expect(batches).toHaveLength(1)
    expect(batches[0]).toMatchObject({ recipeId: 'r1' })
  })

  it('stands there before the answer, which then takes its place', async () => {
    onDevice(curry({ title: 'Alt' }))
    const answer = deferred<Recipe>()
    fake.services.recipes.get.mockReturnValue(answer.promise)

    const w = await mountView()
    expect(title(w)).toBe('Alt')
    expect(w.text()).not.toContain('Rezept wird geladen')
    await more(w)

    answer.resolve(curry({ serverSeq: 2 }))
    await flushPromises()
    expect(title(w)).toBe('Linsencurry')
    // The chosen servings stay.
    expect(w.get('.servings').text()).toBe('für 5 statt 4 Portionen')
  })

  it('is in the first render once the store knows it', async () => {
    onDevice(curry())
    fake.services.recipes.get.mockReturnValue(deferred<Recipe>().promise)
    await fake.stores.recipes.loadLocal()

    const w = mount(RecipeReadView, {
      props: { id: 'r1' },
      global: { plugins: [createAppI18n(['de'], null), createTestRouter(), fake.pinia] },
    })

    expect(title(w)).toBe('Linsencurry')
    w.unmount()
  })

  it('stays without a word when the server fails', async () => {
    onDevice(curry())
    fake.services.recipes.get.mockRejectedValue(new ApiError('INTERNAL', 500))

    const w = await mountView()

    expect(title(w)).toBe('Linsencurry')
    expect(hint(w).exists()).toBe(false)
    expect(w.find('main [role="alert"]').exists()).toBe(false)
  })

  it('is renewed once the connection is back', async () => {
    onDevice(curry({ title: 'Alt' }))
    serverUnreachable()
    setNavigatorOnline(false)
    const w = await mountView()
    serve(curry({ serverSeq: 2 }))

    await setOnline(true)

    expect(title(w)).toBe('Linsencurry')
  })

  it('is not there for a recipe that was never loaded', async () => {
    onDevice(curry())
    serverUnreachable()
    setNavigatorOnline(false)

    const w = await mountView({ id: 'r2' })

    expect(w.get('.missing p').text()).toBe(
      'Dieses Rezept ist nicht auf diesem Gerät. Mit Verbindung lädt es.',
    )
    expect(w.text()).not.toContain('Linsencurry')
  })

  it('does not stand in for another recipe in the same page', async () => {
    onDevice(curry())
    const w = await mountView()
    serverUnreachable()

    await w.setProps({ id: 'r2' })
    await flushPromises()

    expect(w.find('.missing').exists()).toBe(true)
    expect(w.text()).not.toContain('Linsencurry')
  })
})

describe('a recipe taken back while it is open', () => {
  it.each([
    ['de', HINT, 'Auf die Liste'],
    [
      'en',
      'No longer shared with you The recipe stays here until you leave this page.',
      'Add to list',
    ],
  ] as const)('stays with a hint, without the bookmark (%s)', async (locale, text, toList) => {
    onDevice(curry())
    const answer = deferred<Recipe>()
    fake.services.recipes.get.mockReturnValue(answer.promise)
    const w = await mountView({ locale })
    // Known to a screen reader before it says something.
    const region = w.get('.intro > [role="status"]')
    expect(region.text()).toBe('')

    serve(null)
    answer.reject(notFound())
    await flushPromises()

    expect(fake.stores.recipes.savedRecipe('r1')).toBeNull()
    expect(title(w)).toBe('Linsencurry')
    expect(textOf(w, '.intro > .hint')).toBe(text)
    expect(hint(w).element).toBe(region.element)
    expect(bookmark(w).exists()).toBe(false)
    expect(buttonNamed(w, toList)).toBeDefined()
    expect(w.find('[aria-haspopup="menu"]').exists()).toBe(true)
  })

  it('keeps the chosen servings', async () => {
    onDevice(curry())
    serverUnreachable()
    setNavigatorOnline(false)
    const w = await mountView()
    await more(w)
    serve(null)

    await setOnline(true)

    expect(hint(w).exists()).toBe(true)
    expect(w.get('.servings').text()).toBe('für 5 statt 4 Portionen')
  })

  it.each([
    ['a saved one', true],
    ['one that was not saved', false],
  ])('is noticed by a sync as well: %s', async (_, saved) => {
    serve(curry({ saved }))
    const w = await mountView()
    await fake.stores.recipes.sync()
    expect(hint(w).exists()).toBe(false)
    serve(null)

    await emit(groupChanged)

    expect(title(w)).toBe('Linsencurry')
    expect(hint(w).exists()).toBe(true)
  })

  it('stays when the user left the household', async () => {
    onDevice(curry())
    const w = await mountView()
    await fake.stores.recipes.sync()
    serve(null)

    await emit(groupRemoved)

    expect(title(w)).toBe('Linsencurry')
    expect(hint(w).exists()).toBe(true)
  })

  it('says nothing if the user may still read it after leaving a household', async () => {
    onDevice(curry())
    const w = await mountView()
    await fake.stores.recipes.sync()

    await emit(groupRemoved)

    expect(title(w)).toBe('Linsencurry')
    expect(hint(w).exists()).toBe(false)
    expect(bookmark(w).attributes('aria-pressed')).toBe('true')
  })

  it('says nothing as long as only the collection says so', async () => {
    const w = await mountView()
    await fake.stores.recipes.sync()
    serve(null)
    fake.services.recipes.get.mockRejectedValue(offline())

    await emit(groupChanged)

    expect(title(w)).toBe('Linsencurry')
    expect(hint(w).exists()).toBe(false)
  })

  it('is no longer marked once it is shared again', async () => {
    const w = await mountView()
    await fake.stores.recipes.sync()
    serve(null)
    await emit(groupChanged)
    expect(hint(w).exists()).toBe(true)
    serve(curry({ title: 'Linsencurry 2', serverSeq: 2 }))

    await emit(groupChanged)

    expect(hint(w).exists()).toBe(false)
    expect(title(w)).toBe('Linsencurry 2')
    expect(bookmark(w).exists()).toBe(true)
  })

  it('is gone when the page is opened again', async () => {
    onDevice(curry())
    serve(null)
    const first = await mountView()
    expect(hint(first).exists()).toBe(true)
    first.unmount()

    const w = await mountView()

    expect(w.get('.missing p').text()).toBe('Dieses Rezept gibt es nicht mehr')
    expect(w.text()).not.toContain('Linsencurry')
  })

  it.each([
    ['phone', false],
    ['desktop', true],
  ])('takes the focus from the bookmark that goes away (%s)', async (_, desktop) => {
    stubMatchMedia(desktop)
    const w = await mountView()
    await fake.stores.recipes.sync()
    bookmark(w).element.focus()
    serve(null)

    await emit(groupChanged)

    expect(document.activeElement).toBe(hint(w).element)
  })

  it('leaves the focus where it is otherwise', async () => {
    const w = await mountView()
    await fake.stores.recipes.sync()
    const button = buttonNamed(w, 'Auf die Liste')!
    button.element.focus()
    serve(null)

    await emit(groupChanged)

    expect(hint(w).exists()).toBe(true)
    expect(document.activeElement).toBe(button.element)
  })
})

describe('a bookmark taken away on another device', () => {
  it('only changes the button: the recipe is still shared', async () => {
    onDevice(curry())
    const w = await mountView()
    await fake.stores.recipes.sync()
    fake.services.recipes.get.mockClear()
    serve(curry({ saved: false }))

    await emit(groupChanged)

    expect(fake.stores.recipes.savedRecipe('r1')).toBeNull()
    expect(title(w)).toBe('Linsencurry')
    expect(hint(w).exists()).toBe(false)
    expect(bookmark(w).attributes('aria-pressed')).toBe('false')
    // The collection says it already.
    expect(fake.services.recipes.get).not.toHaveBeenCalled()
  })

  it('says nothing when the copy is opened and the server names it as not saved', async () => {
    onDevice(curry())
    serverUnreachable()
    setNavigatorOnline(false)
    const w = await mountView()
    serve(curry({ saved: false }))

    await setOnline(true)

    expect(fake.stores.recipes.savedRecipe('r1')).toBeNull()
    expect(title(w)).toBe('Linsencurry')
    expect(hint(w).exists()).toBe(false)
    expect(bookmark(w).attributes('aria-pressed')).toBe('false')
  })
})

it('takes the bookmark away here from a page that shows the copy', async () => {
  onDevice(curry())
  fake.services.recipes.get.mockRejectedValue(new ApiError('INTERNAL', 500))
  fake.services.recipes.unsave.mockResolvedValue(undefined)
  const w = await mountView()

  await bookmark(w).trigger('click')
  await flushPromises()

  expect(title(w)).toBe('Linsencurry')
  expect(bookmark(w).attributes('aria-pressed')).toBe('false')
  expect(hint(w).exists()).toBe(false)
})
