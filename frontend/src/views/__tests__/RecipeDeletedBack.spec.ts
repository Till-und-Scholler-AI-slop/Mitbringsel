import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createWebHistory, RouterView, type Router, type RouterHistory } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { makeGroup, makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe } from '@/types/api'

import RecipeEditorView from '../RecipeEditorView.vue'
import RecipeReadView from '../RecipeReadView.vue'

// The browser's back after a recipe was deleted here (#374): it skips the
// read page and the editor of the deleted recipe, online and offline, also
// after a reload.
// Through a RouterView on the web history of jsdom, as only that knows the
// entry before the current one.

const ME = 'u1'
const STUB = { template: '<p />' }

function curry(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({
    id: 'r1',
    author: { id: ME, displayName: 'Lena', avatarUrl: null },
    title: 'Linsencurry',
    steps: ['Zwiebel schneiden.'],
    ...overrides,
  })
}

let fake: FakeStoresContext
const histories: RouterHistory[] = []

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([makeGroup({ id: 'g1', name: 'WG Kaiserstraße' })])
  fake.storage.readRecipes.mockResolvedValue([curry()])
  fake.services.recipes.get.mockResolvedValue(curry())
  fake.services.recipes.remove.mockResolvedValue(undefined)
})

afterEach(() => {
  while (histories.length > 0) histories.pop()?.destroy()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim()
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const missing = () => document.querySelector('.missing')

function byText(text: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => textOf(b) === text,
  )!
}

async function click(el: HTMLElement) {
  el.click()
  await flushPromises()
}

async function goOffline() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  window.dispatchEvent(new Event('offline'))
  await flushPromises()
}

/** The app's recipe routes, the list a stub, on the web history. */
function createRecipeRouter(): Router {
  const history = createWebHistory()
  histories.push(history)
  return createTestRouter(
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
}

/** Opens `paths` one after the other, then mounts the app's RouterView. */
async function open(router: Router, ...paths: string[]) {
  for (const path of paths) await router.push(path)
  mount(defineComponent({ setup: () => () => h(RouterView) }), {
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
}

/**
 * The browser's back, until the history has moved `steps` entries back to
 * `path` and the page there has settled.
 */
async function back(router: Router, path: string, steps: number) {
  const from = window.history.state.position
  router.back()
  await vi.waitFor(() => {
    expect(window.history.state.position).toBe(from - steps)
    expect(router.currentRoute.value.fullPath).toBe(path)
  })
  await flushPromises()
}

async function deleteInEditor() {
  await click(byText('Rezept löschen'))
  await click(dialog()!.querySelector<HTMLButtonElement>('.confirm')!)
}

describe('back after deleting a recipe here', () => {
  it('skips its read page after deleting it in the editor', async () => {
    const router = createRecipeRouter()
    await open(router, '/recipes', '/recipes/r1', '/recipes/r1/edit')

    await deleteInEditor()
    expect(router.currentRoute.value.fullPath).toBe('/recipes')
    fake.services.recipes.get.mockClear()

    // At the list before the read page, not at the read page or a new entry.
    await back(router, '/recipes', 2)

    expect(missing()).toBeNull()
    expect(fake.services.recipes.get).not.toHaveBeenCalled()
  })

  it('skips it to whatever page of the app is before it', async () => {
    const router = createRecipeRouter()
    await open(router, '/', '/recipes/r1', '/recipes/r1/edit')

    await deleteInEditor()

    // Back to the start page in one step, not to a second list entry.
    await back(router, '/', 2)
    expect(missing()).toBeNull()
  })

  it('puts the list in its place when nothing of the app is before it', async () => {
    const router = createRecipeRouter()
    // Opened by a link or a reload, without the list before it.
    await open(router, '/recipes/r1', '/recipes/r1/edit')

    await deleteInEditor()
    await back(router, '/recipes', 1)

    // The list took the read page's entry: the next back leaves the app.
    expect(window.history.state.back).toBeNull()
    expect(missing()).toBeNull()
  })

  it('shows nothing of the read page while it skips it', async () => {
    const router = createRecipeRouter()
    await open(router, '/recipes', '/recipes/r1', '/recipes/r1/edit')
    await deleteInEditor()
    // Holds the page at the moment it steps on: the browser's back of the
    // page itself goes nowhere.
    vi.spyOn(router, 'back').mockImplementation(() => {})

    window.history.back()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/recipes/r1'))
    await flushPromises()

    expect(router.back).toHaveBeenCalled()
    expect(textOf(document.querySelector('main.content'))).toBe('')
  })

  it('skips it offline too, where it cannot ask the server', async () => {
    const router = createRecipeRouter()
    await open(router, '/recipes', '/recipes/r1', '/recipes/r1/edit')
    await deleteInEditor()
    await goOffline()

    await back(router, '/recipes', 2)

    expect(missing()).toBeNull()
  })

  it('skips it after deleting it on the read page, going forward again', async () => {
    const router = createRecipeRouter()
    await open(router, '/recipes', '/recipes/r1')

    await click(document.querySelector<HTMLElement>('[aria-haspopup="menu"]')!)
    await click(document.querySelector<HTMLElement>('[role="menuitem"]')!)
    await click(dialog()!.querySelector<HTMLButtonElement>('.confirm')!)
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/recipes'))
    const position = window.history.state.position

    // Forward opens the read page, which goes straight back to the list.
    const visited: string[] = []
    router.afterEach((to) => void visited.push(to.fullPath))
    router.forward()
    await vi.waitFor(() => {
      expect(visited).toEqual(['/recipes/r1', '/recipes'])
      expect(window.history.state.position).toBe(position)
      expect(router.currentRoute.value.fullPath).toBe('/recipes')
    })
    await flushPromises()

    expect(missing()).toBeNull()
  })

  it('skips its editor too, going forward again', async () => {
    const router = createRecipeRouter()
    // The list opens the editor straight away for a recipe with a draft.
    await open(router, '/recipes', '/recipes/r1/edit')
    await deleteInEditor()
    await vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe('/recipes'))
    fake.services.recipes.get.mockRejectedValue(new ApiError('RECIPE_NOT_FOUND', 404))
    fake.services.recipes.get.mockClear()
    const position = window.history.state.position

    // Forward opens the editor, which goes straight back to the list,
    // without asking the server.
    const visited: string[] = []
    router.afterEach((to) => void visited.push(to.fullPath))
    router.forward()
    await vi.waitFor(() => {
      expect(visited).toEqual(['/recipes/r1/edit', '/recipes'])
      expect(window.history.state.position).toBe(position)
      expect(router.currentRoute.value.fullPath).toBe('/recipes')
    })
    await flushPromises()

    expect(fake.services.recipes.get).not.toHaveBeenCalled()
  })

  it('still knows it after a reload of the page', async () => {
    const before = createRecipeRouter()
    await open(before, '/recipes', '/recipes/r1', '/recipes/r1/edit')
    await deleteInEditor()
    document.body.innerHTML = ''
    histories.pop()?.destroy()
    // The reload: a new app on the same tab's history, offline, its
    // memory gone apart from what the tab keeps.
    fake = createFakeStores({ userId: ME })
    await goOffline()
    const router = createRecipeRouter()
    await open(router, '/recipes')

    await back(router, '/recipes', 2)

    expect(missing()).toBeNull()
  })

  it('still says so for a recipe deleted elsewhere', async () => {
    fake.storage.readRecipes.mockResolvedValue([])
    fake.services.recipes.get.mockRejectedValue(new ApiError('RECIPE_NOT_FOUND', 404))
    const router = createRecipeRouter()

    await open(router, '/recipes', '/recipes/r1')

    expect(router.currentRoute.value.fullPath).toBe('/recipes/r1')
    expect(textOf(missing()?.querySelector('p'))).toBe('Dieses Rezept gibt es nicht mehr')
  })
})
