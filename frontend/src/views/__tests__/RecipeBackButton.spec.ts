import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, h, type VNode } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import {
  createWebHistory,
  RouterView,
  type RouteLocationNormalizedLoaded,
  type Router,
  type RouterHistory,
} from 'vue-router'

import BackgroundScope from '@/components/layout/BackgroundScope.vue'
import { createAppI18n } from '@/i18n'
import { makeList, makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'

import RecipeReadView from '../RecipeReadView.vue'

// The way back of a recipe: to the area of the recipes one came from (#443),
// or to the shopping list (#527). Through a RouterView on the web history of jsdom, as only that
// knows the entry before the current one.

const ME = 'u1'
const STUB = { template: '<p />' }
const SAVED = '/recipes?area=saved&q=linsen&diet=vegan'

let fake: FakeStoresContext
const histories: RouterHistory[] = []

beforeEach(() => {
  window.history.replaceState(null, '', '/')
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([])
  fake.services.recipes.get.mockImplementation((id) => Promise.resolve(makeRecipe({ id })))
})

afterEach(() => {
  while (histories.length > 0) histories.pop()?.destroy()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

/** Opens `paths` one after the other, then mounts the app's RouterView. */
async function open(...paths: string[]) {
  const history = createWebHistory()
  histories.push(history)
  const router = createTestRouter(
    [
      { path: '/', name: 'home', component: STUB },
      { path: '/groups/:groupId/lists/:listId', name: 'list', component: STUB },
      { path: '/recipes', name: 'recipes', component: STUB },
      { path: '/recipes/:id', name: 'recipe', component: RecipeReadView, props: true },
      { path: '/recipes/:id/edit', name: 'recipe-edit', component: STUB },
      { path: '/settings', name: 'settings', component: STUB },
    ],
    history,
  )
  for (const path of paths) await router.push(path)
  // Like App.vue: the page stays behind the window of the settings.
  let page: RouteLocationNormalizedLoaded = router.currentRoute.value
  const background = computed(() => {
    const route = router.currentRoute.value
    if (route.name === 'settings') return page
    page = route
    return null
  })
  const App = defineComponent({
    setup: () => () =>
      h(
        RouterView,
        { route: background.value ?? undefined },
        {
          default: ({ Component }: { Component: VNode }) =>
            h(BackgroundScope, { active: background.value !== null }, () => h(Component)),
        },
      ),
  })
  mount(App, {
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return router
}

const button = () =>
  document.querySelector<HTMLAnchorElement>('a[aria-label="Zurück zu den Rezepten"]')!
const position = () => window.history.state.position as number

/** Waits until the page `path` is shown at the history position `at`. */
async function isAt(router: Router, path: string, at: number) {
  await vi.waitFor(() => {
    expect(router.currentRoute.value.fullPath).toBe(path)
    expect(position()).toBe(at)
  })
  await flushPromises()
}

describe('the back button of a recipe', () => {
  it('goes back to the area with its search and filter; forward is the recipe', async () => {
    const router = await open('/', SAVED, '/recipes/r1')
    const at = position()
    const entries = window.history.length
    expect(button().getAttribute('href')).toBe(SAVED)

    button().click()
    await isAt(router, SAVED, at - 1)
    expect(window.history.length).toBe(entries)

    router.forward()
    await isAt(router, '/recipes/r1', at)
    expect(button().getAttribute('href')).toBe(SAVED)
  })

  it('goes back only once for two quick taps', async () => {
    const router = await open('/', SAVED, '/recipes/r1')
    const at = position()

    button().click()
    button().click()

    await isAt(router, SAVED, at - 1)
    // A second step back would arrive a moment later.
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(router.currentRoute.value.fullPath).toBe(SAVED)
  })

  it.each([
    ['opened by its address', []],
    ['from the start page', ['/']],
    ['after an editor', [SAVED, '/recipes/r2/edit']],
  ])('puts "Meine" in its place: %s', async (_, before) => {
    const router = await open(...before, '/recipes/r1')
    const at = position()
    expect(button().getAttribute('href')).toBe('/recipes')

    button().click()

    await isAt(router, '/recipes', at)
    expect(window.history.state.back).toBe(before.at(-1) ?? null)
  })

  describe('from a shopping list', () => {
    const LIST = '/groups/g1/lists/l1'
    const toList = () => document.querySelector<HTMLAnchorElement>('a[aria-label^="Zurück zu"]')!

    it('goes back to it and names it', async () => {
      fake.services.lists.list.mockResolvedValue([
        makeList({ id: 'l1', groupId: 'g1', name: 'Supermarkt' }),
      ])
      await fake.stores.lists.load('g1')
      const router = await open('/', LIST, '/recipes/r1')
      const at = position()
      expect(toList().getAttribute('aria-label')).toBe('Zurück zu Supermarkt')
      expect(toList().textContent).toContain('Supermarkt')
      expect(toList().getAttribute('href')).toBe(LIST)

      toList().click()

      await isAt(router, LIST, at - 1)
    })

    it('has words of its own until the lists are loaded, e.g. after a reload', async () => {
      await open(LIST, '/recipes/r1')

      expect(toList().getAttribute('aria-label')).toBe('Zurück zur Liste')
      expect(toList().textContent?.trim()).toBe('Liste')
    })

    it('stays as it is behind the window of the settings', async () => {
      const router = await open(LIST, '/recipes/r1')
      const at = position()

      await router.push('/settings')
      await flushPromises()
      expect(toList().getAttribute('href')).toBe(LIST)
      expect(toList().textContent?.trim()).toBe('Liste')

      router.back()
      await isAt(router, '/recipes/r1', at)
      toList().click()
      await isAt(router, LIST, at - 1)
    })

    it('leads there again after changing the recipe in the editor', async () => {
      const router = await open(LIST, '/recipes/r1', '/recipes/r1/edit')
      router.back()
      await isAt(router, '/recipes/r1', position() - 1)

      expect(toList().getAttribute('href')).toBe(LIST)
    })
  })

  it('goes to where the editor was opened once a new recipe is saved', async () => {
    const router = await open(SAVED, '/recipes/r1/edit')
    const at = position()
    // As useRecipeSave does: the recipe takes the place of the editor.
    await router.replace('/recipes/r1')
    await flushPromises()
    expect(button().getAttribute('href')).toBe(SAVED)

    button().click()

    await isAt(router, SAVED, at - 1)
  })

  it('follows the way back from a copy to its original in the same page', async () => {
    const router = await open(SAVED, '/recipes/r1', '/recipes/r2')
    const at = position()
    expect(button().getAttribute('href')).toBe('/recipes')

    button().click()
    await isAt(router, '/recipes', at)
    router.back()
    await isAt(router, '/recipes/r1', at - 1)
    router.back()
    await isAt(router, SAVED, at - 2)
    router.go(1)
    await isAt(router, '/recipes/r1', at - 1)
    await router.push('/recipes/r2')
    await flushPromises()
    // The page stays, only the recipe changes.
    router.back()
    await isAt(router, '/recipes/r1', at - 1)
    expect(button().getAttribute('href')).toBe(SAVED)

    button().click()
    await isAt(router, SAVED, at - 2)
  })

  it('still knows the area after a reload', async () => {
    await open(SAVED, '/recipes/r1')
    const at = position()
    document.body.innerHTML = ''
    histories.pop()?.destroy()

    // The reload: a new app on the same entry of the tab's history.
    const router = await open('/recipes/r1')
    expect(position()).toBe(at)
    button().click()

    await isAt(router, SAVED, at - 1)
  })

  it.each(['ctrlKey', 'metaKey', 'shiftKey', 'altKey'] as const)(
    'leaves a click with %s to the browser',
    async (key) => {
      const router = await open(SAVED, '/recipes/r1')
      const back = vi.spyOn(router, 'back')
      const event = new MouseEvent('click', { bubbles: true, cancelable: true, [key]: true })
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

      button().dispatchEvent(event)

      expect(prevented).toBe(false)
      expect(back).not.toHaveBeenCalled()
    },
  )
})
