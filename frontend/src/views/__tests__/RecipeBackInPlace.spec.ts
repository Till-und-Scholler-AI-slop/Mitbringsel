import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createRouter, createWebHistory, RouterView, type Router } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { scrollBehavior } from '@/router/scroll'
import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import { makeRecipe, makeUser } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeIngredient } from '@/types/api'

import RecipeReadView from '../RecipeReadView.vue'

// Back to a recipe finds it where it was left (#538): the scroll position and
// the chosen servings. On the web history of jsdom with the scrollBehavior of
// the app. jsdom has no layout: what counts is when the page is told to scroll.

const ME = 'u1'
const LIST = '/groups/g1/lists/l1'
const STUB = { template: '<p />' }
const FLOUR: RecipeIngredient = {
  name: 'Mehl',
  quantity: 200,
  unit: 'g',
  note: null,
  optional: false,
  section: null,
  step: null,
}

let fake: FakeStoresContext
let scrollTo: MockInstance
let app: { router: Router; wrapper: VueWrapper; end: () => void } | null = null
/** What the server has. */
let onServer: Record<string, Recipe>

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  // jsdom does not have it, and without it Vue Router notes no position.
  Object.defineProperty(window.history, 'scrollRestoration', {
    value: 'auto',
    writable: true,
    configurable: true,
  })
  scrollTo = vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  setNavigatorOnline(true)
  startSession()
})

afterEach(() => {
  app?.end()
  app = null
  scrolledTo(0)
  Reflect.deleteProperty(window.history, 'scrollRestoration')
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

function startSession() {
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([])
  fake.services.recipes.get.mockImplementation(async (id) => {
    const recipe = onServer[id]
    if (!recipe) throw new ApiError('RECIPE_NOT_FOUND', 404)
    return recipe
  })
}

const recipeBy = (author: string, id: string, overrides: Partial<Recipe> = {}) =>
  makeRecipe({
    id,
    author: { id: author, displayName: 'Tom', avatarUrl: null },
    servings: 4,
    ingredients: [FLOUR],
    ...overrides,
  })

function setNavigatorOnline(online: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
}

function scrolledTo(top: number) {
  Object.defineProperty(window, 'scrollY', { value: top, configurable: true })
}

/** Starts the app at the current address, as a new tab or a reload does. */
async function start() {
  const history = createWebHistory()
  const router = createRouter({
    history,
    scrollBehavior,
    routes: [
      { path: '/', name: 'home', component: STUB },
      { path: '/groups/:groupId/lists/:listId', name: 'list', component: STUB },
      { path: '/recipes', name: 'recipes', component: STUB },
      { path: '/recipes/:id', name: 'recipe', component: RecipeReadView, props: true },
      { path: '/recipes/:id/edit', name: 'recipe-edit', component: STUB },
    ],
  })
  const wrapper = mount(RouterView, {
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
    attachTo: document.body,
  })
  app = {
    router,
    wrapper,
    end: () => {
      wrapper.unmount()
      history.destroy()
    },
  }
  await router.isReady()
  await flushPromises()
}

async function reload() {
  window.dispatchEvent(new Event('beforeunload'))
  app?.end()
  startSession()
  scrollTo.mockClear()
  await start()
}

async function push(path: string) {
  await app!.router.push(path)
  await flushPromises()
  scrollTo.mockClear()
}

/** Like the buttons of the browser. */
async function go(delta: number, path: string) {
  scrollTo.mockClear()
  app!.router.go(delta)
  await vi.waitFor(() => expect(app!.router.currentRoute.value.path).toBe(path))
  await flushPromises()
}

async function more(times: number) {
  for (let i = 0; i < times; i++) {
    await app!.wrapper.get('[aria-label="Eine Portion mehr"]').trigger('click')
  }
}

const servings = () => app!.wrapper.get('.servings').text()
const at = (top: number) => expect.objectContaining({ top })

describe.each([
  ['an own recipe', ME],
  ["someone else's recipe", 'u2'],
])('back to %s', (_, author) => {
  beforeEach(async () => {
    onServer = { r1: recipeBy(author, 'r1'), r2: recipeBy(author, 'r2') }
    await start()
    await push('/recipes')
    await push('/recipes/r1')
    await more(2)
    scrolledTo(900)
  })

  it('has the position and the servings, again and again', async () => {
    await push(LIST)
    await go(-1, '/recipes/r1')
    expect(servings()).toBe('für 6 statt 4 Portionen')
    expect(scrollTo).toHaveBeenLastCalledWith(at(900))

    await more(1)
    scrolledTo(1200)
    await go(1, LIST)
    await go(-1, '/recipes/r1')
    expect(servings()).toBe('für 7 statt 4 Portionen')
    expect(scrollTo).toHaveBeenLastCalledWith(at(1200))
  })

  it('has them after a reload', async () => {
    await reload()

    expect(servings()).toBe('für 6 statt 4 Portionen')
    expect(scrollTo).toHaveBeenLastCalledWith(at(900))
  })

  it('starts at the top with its own servings when it is opened again', async () => {
    await push(LIST)
    await app!.router.push('/recipes/r1')
    await flushPromises()

    expect(servings()).toBe('für 4 Portionen')
    expect(scrollTo.mock.calls).toEqual([[{ top: 0 }]])
  })

  it('keeps two recipes apart', async () => {
    await push('/recipes')
    await push('/recipes/r2')
    expect(servings()).toBe('für 4 Portionen')
    await more(3)
    scrolledTo(300)

    // Straight from one to the other: the page stays, only its ID changes.
    await go(-2, '/recipes/r1')
    expect(servings()).toBe('für 6 statt 4 Portionen')
    expect(scrollTo).toHaveBeenLastCalledWith(at(900))

    await go(2, '/recipes/r2')
    expect(servings()).toBe('für 7 statt 4 Portionen')
    expect(scrollTo).toHaveBeenLastCalledWith(at(300))
  })

  it('takes the servings of the recipe if those changed meanwhile', async () => {
    await push(LIST)
    onServer.r1 = recipeBy(author, 'r1', { servings: 2, serverSeq: 99 })
    await go(-1, '/recipes/r1')

    expect(servings()).toBe('für 2 Portionen')
    expect(scrollTo).toHaveBeenLastCalledWith(at(900))
  })
})

it("has the position at once without a connection, also in someone else's recipe", async () => {
  onServer = { r1: recipeBy('u2', 'r1') }
  await start()
  await push('/recipes')
  await push('/recipes/r1')
  await more(2)
  scrolledTo(900)
  await push(LIST)
  fake.services.recipes.get.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK, 0))
  setNavigatorOnline(false)
  window.dispatchEvent(new Event('offline'))

  await go(-1, '/recipes/r1')

  expect(servings()).toBe('für 6 statt 4 Portionen')
  expect(scrollTo).toHaveBeenLastCalledWith(at(900))
})

describe('back to a recipe that has to load first', () => {
  beforeEach(async () => {
    onServer = { r1: recipeBy('u2', 'r1') }
    await start()
    await push('/recipes')
    await push('/recipes/r1')
    await more(2)
    scrolledTo(900)
    await push(LIST)
    // Not among the last ones opened any more (#453).
    fake.stores.recipes.reset()
  })

  function loading() {
    const answer = deferred<Recipe>()
    fake.services.recipes.get.mockReturnValueOnce(answer.promise)
    return answer
  }

  it('scrolls only once the recipe is there', async () => {
    const answer = loading()
    await go(-1, '/recipes/r1')
    expect(scrollTo).not.toHaveBeenCalled()

    let stepsAtScroll = false
    scrollTo.mockImplementation(() => {
      stepsAtScroll = document.querySelector('.slip') !== null
    })
    answer.resolve(onServer.r1!)
    await flushPromises()
    expect(scrollTo.mock.calls).toEqual([[at(900)]])
    expect(stepsAtScroll).toBe(true)
  })

  it('scrolls once the connection is back', async () => {
    fake.services.recipes.get.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK, 0))
    setNavigatorOnline(false)
    window.dispatchEvent(new Event('offline'))
    await go(-1, '/recipes/r1')
    expect(document.body.textContent).toContain('nicht auf diesem Gerät')
    expect(scrollTo).not.toHaveBeenCalled()

    setNavigatorOnline(true)
    window.dispatchEvent(new Event('online'))
    await flushPromises()
    expect(servings()).toBe('für 6 statt 4 Portionen')
    expect(scrollTo).toHaveBeenLastCalledWith(at(900))
  })

  it('stays at the top if it is gone', async () => {
    onServer = {}
    await go(-1, '/recipes/r1')

    expect(document.body.textContent).toContain('Dieses Rezept gibt es nicht mehr')
    expect(scrollTo).not.toHaveBeenCalled()
  })

  it('leaves the next page alone if the user goes on while it loads', async () => {
    const answer = loading()
    await go(-1, '/recipes/r1')
    scrolledTo(0)
    await go(-1, '/recipes')
    answer.resolve(onServer.r1!)
    await flushPromises()

    expect(scrollTo).not.toHaveBeenCalledWith(at(900))
  })

  it('keeps the position if the page is reloaded while it loads', async () => {
    loading()
    await go(-1, '/recipes/r1')
    scrolledTo(0)
    await reload()

    expect(servings()).toBe('für 6 statt 4 Portionen')
    expect(scrollTo).toHaveBeenLastCalledWith(at(900))
  })
})
