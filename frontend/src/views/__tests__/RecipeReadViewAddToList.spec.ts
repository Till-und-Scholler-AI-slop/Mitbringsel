import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { RouterView } from 'vue-router'

import AppFrame from '@/components/layout/AppFrame.vue'
import { createAppI18n, type Locale } from '@/i18n'
import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import { recentTargets } from '@/services/recentTargets'
import { useToastsStore } from '@/stores/toasts'
import { makeGroup, makeItem, makeList, makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter, deferred, stubMatchMedia } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { AddItemsBatchRequest, Recipe, RecipeIngredient } from '@/types/api'

import RecipeReadView from '../RecipeReadView.vue'

// "Auf die Liste" on the recipe view (#460): the button, what the page does
// while the sheet is open, and the message afterwards. The sheet itself is in
// components/add-to-list/__tests__/AddToListSheet.spec.ts.

const ME = 'u1'

const grams = (name: string, quantity: number): RecipeIngredient => ({
  name,
  quantity,
  unit: 'g',
  note: null,
  optional: false,
  section: null,
  step: null,
})

/** A recipe of someone else. */
function lasagne(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({
    id: 'r1',
    author: { id: 'u2', displayName: 'Tom', avatarUrl: null },
    title: 'Lasagne',
    servings: 4,
    ingredients: [grams('Mehl', 200), grams('Butter', 100)],
    ...overrides,
  })
}
const ownLasagne = (overrides: Partial<Recipe> = {}) =>
  lasagne({ author: { id: ME, displayName: 'Lena', avatarUrl: null }, ...overrides })

let fake: FakeStoresContext
let now: number

beforeEach(async () => {
  localStorage.clear()
  now = 10_000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  setNavigatorOnline(true)
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([makeGroup({ id: 'g1', name: 'WG Kaiserstraße' })])
  fake.services.lists.list.mockResolvedValue([
    makeList({ id: 'l1', groupId: 'g1', name: 'Supermarkt' }),
  ])
  fake.services.items.list.mockResolvedValue([
    makeItem({ id: 'i1', listId: 'l1', name: 'Mehl', quantity: 500, unit: 'g' }),
  ])
  fake.services.recipes.get.mockResolvedValue(lasagne())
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

async function mountView({ locale = 'de' as Locale } = {}) {
  const router = createTestRouter()
  await router.push('/recipes')
  await router.push({ name: 'recipe', params: { id: 'r1' } })
  const wrapper = mount(RecipeReadView, {
    props: { id: 'r1' },
    global: { plugins: [createAppI18n([locale], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
}

const button = (w: VueWrapper) =>
  w.findAll<HTMLButtonElement>('button').find((b) => /^(Auf die Liste|Add to list)$/.test(b.text()))
const sheet = () => document.querySelector<HTMLDialogElement>('dialog.add-to-list[open]')
const submitButton = () => sheet()!.querySelector<HTMLButtonElement>('.submit')!
const toasts = () => useToastsStore(fake.pinia).toasts
const texts = (selector: string) =>
  [...document.querySelectorAll(selector)].map((el) => el.textContent?.trim())
const batches = (): AddItemsBatchRequest[] =>
  fake.outbox.changes().flatMap((change) => (change.kind === 'addBatch' ? [change.batch] : []))

async function openSheet(w: VueWrapper) {
  await button(w)!.trigger('click')
  await flushPromises()
}
async function submit() {
  submitButton().click()
  await flushPromises()
}

describe('RecipeReadView, "Auf die Liste": the button', () => {
  it.each([
    ['an own recipe', () => ownLasagne()],
    ['one of someone else', () => lasagne()],
    ['a saved one', () => lasagne({ saved: true })],
  ])('is there for %s and opens the sheet', async (_, recipe) => {
    fake.services.recipes.get.mockResolvedValue(recipe())
    const { wrapper } = await mountView()
    expect(wrapper.findComponent(AppFrame).props('bottomBar')).toBe(true)
    expect(sheet()).toBeNull()
    expect(button(wrapper)!.attributes('aria-haspopup')).toBe('dialog')

    await openSheet(wrapper)
    expect(sheet()?.querySelector('.tag-title')?.textContent).toBe('Lasagne')
    expect(submitButton().textContent?.trim()).toBe('2 Zutaten hinzufügen')
  })

  it('is not there for a recipe without ingredients', async () => {
    fake.services.recipes.get.mockResolvedValue(lasagne({ ingredients: [] }))
    const { wrapper } = await mountView()
    expect(wrapper.get('h1').text()).toBe('Lasagne')
    expect(button(wrapper)).toBeUndefined()
    // No bar the messages would have to keep clear of.
    expect(wrapper.findComponent(AppFrame).props('bottomBar')).toBe(false)
  })

  it('is not there while the recipe loads or when it cannot be shown', async () => {
    const answer = deferred<Recipe>()
    fake.services.recipes.get.mockReturnValue(answer.promise)
    const { wrapper } = await mountView()
    expect(button(wrapper)).toBeUndefined()
    answer.reject(new ApiError('RECIPE_NOT_FOUND', 404))
    await flushPromises()
    expect(wrapper.find('.missing').exists()).toBe(true)
    expect(button(wrapper)).toBeUndefined()
  })

  it('explains itself without a household', async () => {
    fake.services.groups.list.mockResolvedValue([])
    const { wrapper } = await mountView()
    await openSheet(wrapper)
    expect(sheet()?.textContent).toContain('Einkaufslisten gehören zu einem Haushalt.')
  })

  it('has the focus when the sheet opens, so that it gets it back', async () => {
    const { wrapper } = await mountView()
    // trigger() does not focus, just as a click in Safari.
    let focused: Element | null = null
    vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(function (
      this: HTMLDialogElement,
    ) {
      focused = document.activeElement
      this.setAttribute('open', '')
    })
    await openSheet(wrapper)
    expect(focused).toBe(button(wrapper)!.element)
  })
})

describe('RecipeReadView, "Auf die Liste": on the desktop', () => {
  it.each([
    ['an own recipe', () => ownLasagne(), ['Auf die Liste', 'Bearbeiten', '']],
    ['one of someone else', () => lasagne(), ['Auf die Liste', 'Merken', 'Kopieren und anpassen']],
  ])('is the first action below the title of %s', async (_, recipe, expected) => {
    const media = stubMatchMedia(true)
    fake.services.recipes.get.mockResolvedValue(recipe())
    await mountView()
    const names = () => texts('.actions-place :is(a, button)')
    expect(names()).toEqual(expected)

    // Also after turning the device, when everything moves in again.
    media.change(false)
    await flushPromises()
    expect(names()).toEqual([])
    media.change(true)
    await flushPromises()
    expect(names()).toEqual(expected)
  })

  it('keeps the button, its focus and the open sheet when the width changes', async () => {
    const media = stubMatchMedia(true)
    const { wrapper } = await mountView()
    const { element } = button(wrapper)!
    element.focus()

    media.change(false)
    await flushPromises()
    expect(element.closest('.actions-place')).toBeNull()
    expect(document.activeElement).toBe(element)

    await openSheet(wrapper)
    const dialog = sheet()
    media.change(true)
    await flushPromises()
    expect(element.closest('.actions-place')).not.toBeNull()
    expect(sheet()).toBe(dialog)
  })

  it('stands there again for another recipe', async () => {
    stubMatchMedia(true)
    const { wrapper } = await mountView()
    fake.services.recipes.get.mockResolvedValue(lasagne({ id: 'r2', title: 'Pizza' }))
    await wrapper.setProps({ id: 'r2' })
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Pizza')
    expect(texts('.actions-place :is(a, button)')[0]).toBe('Auf die Liste')
  })
})

describe('RecipeReadView, "Auf die Liste": adding', () => {
  it('closes, then says what went where, and leads to the list', async () => {
    const { wrapper, router } = await mountView()
    await openSheet(wrapper)

    // Whether the sheet was still there when the message came.
    let openThen: boolean | null = null
    const store = useToastsStore(fake.pinia)
    store.$onAction(({ name }) => {
      if (name === 'show') openThen = sheet() !== null
    })
    await submit()

    expect(openThen).toBe(false)
    expect(batches()).toMatchObject([
      {
        creates: [{ name: 'Butter', quantity: 100 }],
        updates: [{ itemId: 'i1', quantity: 700 }],
      },
    ])
    expect(toasts()).toMatchObject([
      {
        kind: 'success',
        text: '2 Zutaten auf „Supermarkt“',
        detail: 'WG Kaiserstraße · 1 Menge erhöht',
        actionLabel: 'Liste öffnen',
      },
    ])
    expect(recentTargets()).toEqual(['l1'])
    // Nobody is taken anywhere without asking for it.
    expect(router.currentRoute.value.name).toBe('recipe')

    store.runAction(toasts()[0]!.id)
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
  })

  it('stays on the recipe when the message is closed or runs out', async () => {
    const { wrapper, router } = await mountView()
    await openSheet(wrapper)
    await submit()
    useToastsStore(fake.pinia).close(toasts()[0]!.id)
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('recipe')
  })

  it('says nothing again when the sheet is only closed the next time', async () => {
    const { wrapper } = await mountView()
    await openSheet(wrapper)
    await submit()
    useToastsStore(fake.pinia).close(toasts()[0]!.id)
    now += 500
    await openSheet(wrapper)
    sheet()!.close()
    await flushPromises()
    expect(sheet()).toBeNull()
    expect(toasts()).toEqual([])
  })

  it('says it in English, for one ingredient, and nothing of amounts not raised', async () => {
    fake.services.recipes.get.mockResolvedValue(lasagne({ ingredients: [grams('Butter', 100)] }))
    const { wrapper } = await mountView({ locale: 'en' })
    await openSheet(wrapper)
    await submit()
    expect(toasts()).toMatchObject([
      { text: '1 ingredient on “Supermarkt”', detail: 'WG Kaiserstraße', actionLabel: 'Open list' },
    ])
  })

  it('works offline with what is on this device', async () => {
    const { wrapper } = await mountView()
    await openSheet(wrapper)
    sheet()!.close()
    await flushPromises()
    await setOnline(false)
    now += 500

    await openSheet(wrapper)
    expect(sheet()?.textContent).toContain('Du bist offline.')
    await submit()
    expect(batches()).toHaveLength(1)
    expect(toasts()).toHaveLength(1)
  })

  it('starts with the servings of the page and takes over those that were added', async () => {
    const { wrapper } = await mountView()
    const onPage = () => wrapper.get('.slip-area .servings').text()
    const more = () =>
      sheet()!.querySelector<HTMLButtonElement>('button[aria-label="Eine Portion mehr"]')
    await wrapper.get('.slip-area button[aria-label="Eine Portion mehr"]').trigger('click')
    expect(onPage()).toBe('für 5 statt 4 Portionen')

    // Closed, the page keeps its own.
    await openSheet(wrapper)
    expect(sheet()?.textContent).toContain('für 5 statt 4 Portionen')
    more()!.click()
    await flushPromises()
    sheet()!.close()
    await flushPromises()
    expect(onPage()).toBe('für 5 statt 4 Portionen')
    expect(toasts()).toEqual([])

    now += 500
    await openSheet(wrapper)
    more()!.click()
    await flushPromises()
    more()!.click()
    await flushPromises()
    await submit()
    expect(onPage()).toBe('für 7 statt 4 Portionen')
    expect(batches()).toMatchObject([{ creates: [{ name: 'Butter', quantity: 175 }] }])
  })

  it('does not open again with a third quick tap', async () => {
    const { wrapper } = await mountView()
    await openSheet(wrapper)
    await submit()
    now += 499
    await openSheet(wrapper)
    expect(sheet()).toBeNull()
    now += 1
    await openSheet(wrapper)
    expect(sheet()).not.toBeNull()
    expect(batches()).toHaveLength(1)
  })
})

describe('RecipeReadView, "Auf die Liste": the page changes under the sheet', () => {
  it('keeps the sheet when the recipe is gone, until it is closed', async () => {
    setNavigatorOnline(false)
    fake.storage.readRecipes.mockResolvedValue([ownLasagne()])
    fake.services.recipes.get.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))
    const { wrapper } = await mountView()
    await openSheet(wrapper)
    const dialog = sheet()

    // Back online the page loads again, and the recipe was deleted elsewhere.
    fake.services.recipes.get.mockRejectedValue(new ApiError('RECIPE_NOT_FOUND', 404))
    await setOnline(true)
    expect(wrapper.get('.missing p').text()).toBe('Dieses Rezept gibt es nicht mehr')
    expect(button(wrapper)).toBeUndefined()
    expect(sheet()).toBe(dialog)

    await submit()
    expect(batches()).toHaveLength(1)
    expect(sheet()).toBeNull()
    expect(toasts()).toMatchObject([{ text: '2 Zutaten auf „Supermarkt“' }])
    // The button is gone.
    expect(document.activeElement?.textContent?.trim()).toBe('Zu den Rezepten')
  })

  it('closes the sheet when the page shows another recipe', async () => {
    const { wrapper } = await mountView()
    await openSheet(wrapper)
    fake.services.recipes.get.mockResolvedValue(lasagne({ id: 'r2', title: 'Pizza' }))
    await wrapper.setProps({ id: 'r2' })
    await flushPromises()
    expect(sheet()).toBeNull()
  })
})

describe('RecipeReadView, "Auf die Liste": leaving while the ingredients are being stored', () => {
  const LEAVE_WAIT_MS = 2000
  const ADDED = '2 Zutaten auf „Supermarkt“'
  const FAILED = 'Die Zutaten konnten nicht hinzugefügt werden.'

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  /** The page with the sheet open; storing runs until the test ends it. */
  async function startStoring() {
    const stored = deferred<void>()
    const { wrapper, router } = await mountInRouter()
    await openSheet(wrapper)
    vi.spyOn(fake.stores.items, 'addBatch').mockReturnValueOnce(stored.promise)
    await submit()
    // As the browser's back.
    const leave = async (to = '/recipes') => {
      void router.push(to)
      await flushPromises()
    }
    const pass = async (ms: number) => {
      vi.advanceTimersByTime(ms)
      await flushPromises()
    }
    const path = () => router.currentRoute.value.path
    return { stored, leave, pass, path }
  }

  it('waits, so the message still comes', async () => {
    const { stored, leave, path } = await startStoring()
    await leave()
    expect(path()).toBe('/recipes/r1')
    expect(sheet()).not.toBeNull()

    stored.resolve()
    await flushPromises()
    expect(path()).toBe('/recipes')
    expect(sheet()).toBeNull()
    expect(toasts()).toMatchObject([{ text: ADDED }])
  })

  it('waits also after a second tap on the button', async () => {
    const { stored, leave, path } = await startStoring()
    await submit()
    await leave()
    expect(path()).toBe('/recipes/r1')

    stored.resolve()
    await flushPromises()
    expect(path()).toBe('/recipes')
    expect(toasts()).toMatchObject([{ text: ADDED }])
  })

  it.each([
    ['/recipes', []],
    // The other recipe keeps its own servings.
    ['/recipes/r2', ['für 6 Portionen']],
  ])(
    'waits two seconds at most on the way to %s, and the message comes later',
    async (to, servings) => {
      const { stored, leave, pass, path } = await startStoring()
      fake.services.recipes.get.mockResolvedValue(lasagne({ id: 'r2', servings: 6 }))
      await leave(to)
      await pass(LEAVE_WAIT_MS - 500)
      // Again: the time does not start over.
      await leave(to)
      await pass(499)
      expect(path()).toBe('/recipes/r1')
      await pass(1)
      expect(path()).toBe(to)
      expect(sheet()).toBeNull()
      expect(toasts()).toEqual([])

      stored.resolve()
      await flushPromises()
      expect(toasts()).toMatchObject([{ text: ADDED, actionLabel: 'Liste öffnen' }])
      expect(texts('.slip-area .servings')).toEqual(servings)
    },
  )

  it.each([
    ['while the page waits', 0],
    ['after the page was left', LEAVE_WAIT_MS],
  ])('says once that it failed %s', async (_, ms) => {
    const { stored, leave, pass, path } = await startStoring()
    await leave()
    await leave()
    await pass(ms)
    stored.reject(new Error('quota'))
    await flushPromises()
    expect(path()).toBe('/recipes')
    expect(toasts()).toMatchObject([{ kind: 'error', text: FAILED }])
  })

  it('leaves it to the sheet when it failed before', async () => {
    const { stored, leave, path } = await startStoring()
    stored.reject(new Error('quota'))
    await flushPromises()
    expect(sheet()?.textContent).toContain(FAILED)
    await leave()
    expect(path()).toBe('/recipes')
    expect(toasts()).toEqual([])
  })
})

/** The page in a RouterView, so that a navigation takes it away. */
async function mountInRouter() {
  const STUB = { template: '<p />' }
  const router = createTestRouter([
    { path: '/recipes', name: 'recipes', component: STUB },
    { path: '/recipes/:id', name: 'recipe', component: RecipeReadView, props: true },
    { path: '/recipes/:id/edit', name: 'recipe-edit', component: STUB },
    { path: '/', name: 'home', component: STUB },
    { path: '/settings', name: 'settings', component: STUB },
    { path: '/groups/:groupId', name: 'group', component: STUB },
    { path: '/groups/:groupId/lists/:listId', name: 'list', component: STUB },
  ])
  await router.push({ name: 'recipe', params: { id: 'r1' } })
  const wrapper = mount(defineComponent({ render: () => h(RouterView) }), {
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
}
