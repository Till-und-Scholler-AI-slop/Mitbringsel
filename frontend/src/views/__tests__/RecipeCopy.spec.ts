import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { createWebHistory, RouterView, type Router, type RouterHistory } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import { asCopy } from '@/services/savedRecipes'
import { makeRecipe, makeRecipeImage, makeUser } from '@/test/fixtures'
import { createTestRouter, stubMatchMedia } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import { useToastsStore } from '@/stores/toasts'
import type { Recipe } from '@/types/api'

import RecipeEditorView from '../RecipeEditorView.vue'
import RecipeReadView from '../RecipeReadView.vue'

// "Kopieren und anpassen" (#411): from the page of someone else's recipe
// into the editor and out of it again. Through a RouterView on the web
// history of jsdom, as only that knows the entry before the current one.
// The draft itself is in stores/__tests__/recipes.spec.ts.

const ME = 'u1'
const STUB = { template: '<p />' }

function lasagne(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({
    id: 'r1',
    author: { id: 'u2', displayName: 'Sophie', avatarUrl: null },
    title: 'Lasagne',
    servings: 4,
    visibility: 'households',
    sourceUrl: 'https://example.com/lasagne',
    steps: ['Schichten.'],
    ingredients: [
      {
        name: 'Mehl',
        quantity: 50,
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

let fake: FakeStoresContext
const histories: RouterHistory[] = []

beforeEach(async () => {
  window.history.replaceState(null, '', '/')
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([])
  fake.services.recipes.get.mockResolvedValue(lasagne())
  await fake.stores.auth.load()
})

afterEach(() => {
  while (histories.length > 0) histories.pop()?.destroy()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

/** Opens `paths` one after the other in the app's recipe routes. */
async function open(...paths: string[]) {
  const history = createWebHistory()
  histories.push(history)
  const router = createTestRouter(
    [
      { path: '/', name: 'home', component: STUB },
      { path: '/recipes', name: 'recipes', component: STUB },
      { path: '/recipes/:id', name: 'recipe', component: RecipeReadView, props: true },
      { path: '/recipes/:id/edit', name: 'recipe-edit', component: RecipeEditorView, props: true },
    ],
    history,
  )
  for (const path of paths) await router.push(path)
  const wrapper = mount(defineComponent({ setup: () => () => h(RouterView) }), {
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
}

const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim()
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const drafts = () => Object.values(fake.stores.recipes.drafts)

async function click(text: string) {
  const button = [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => textOf(b) === text || b.getAttribute('aria-label') === text,
  )
  button!.click()
  await flushPromises()
}

async function copy(wrapper: VueWrapper) {
  await wrapper.get('[aria-haspopup="menu"]').trigger('click')
  await flushPromises()
  await wrapper.get('[role="menuitem"]').trigger('click')
  await flushPromises()
}

async function goOffline() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  window.dispatchEvent(new Event('offline'))
  await flushPromises()
}

const isAt = (router: Router, path: string) =>
  vi.waitFor(() => expect(router.currentRoute.value.fullPath).toBe(path))

describe('copying a recipe', () => {
  it('opens a private copy in the editor and sends nothing', async () => {
    const { wrapper, router } = await open('/recipes', '/recipes/r1')

    await copy(wrapper)

    const [draft, ...others] = drafts()
    expect(others).toEqual([])
    expect(router.currentRoute.value.fullPath).toBe(`/recipes/${draft!.id}/edit`)
    expect(draft).toMatchObject({ copiedFromId: 'r1', content: { visibility: 'private' } })
    expect(wrapper.get('h1').text()).toBe('Neues Rezept')
    expect(wrapper.get<HTMLInputElement>('input.title').element.value).toBe('Lasagne')
    // Stored already, although nothing was changed yet.
    expect(wrapper.get('header.bar .status').text()).toMatch(/^Entwurf gesichert/)
    expect(fake.services.recipes.create).not.toHaveBeenCalled()
  })

  it('shows the image of the original at once, also in the sheet for it', async () => {
    fake.services.recipes.get.mockResolvedValue(
      lasagne({ image: makeRecipeImage({ id: 'p1' }), imageSeq: 7 }),
    )
    const { wrapper } = await open('/recipes/r1')
    await copy(wrapper)
    await click('Das war der letzte Schritt')

    const url = '/api/v1/recipes/r1/images/p1/large'
    expect(wrapper.get('.editor-picture img').attributes('src')).toBe(url)

    await click('Bild ändern')
    const inSheet = [...dialog()!.querySelectorAll('img')].map((img) => img.getAttribute('src'))
    expect(inSheet).toContain(url)
    const actions = [...dialog()!.querySelectorAll('button')]
    actions.find((b) => textOf(b)?.startsWith('Ausschnitt anpassen'))!.click()
    await flushPromises()
    expect(textOf(dialog()!.querySelector('h2'))).toBe('Ausschnitt')
    for (const img of dialog()!.querySelectorAll('img')) {
      expect(img.getAttribute('src')).toMatch(/^\/api\/v1\/recipes\/r1\/images\/p1\//)
    }
  })

  it.each([
    ['says so if the image did not come along', null, 0, 1],
    ['says nothing about the image if it did', makeRecipeImage({ id: 'own' }), 8, 0],
  ])('%s', async (_, image, imageSeq, hints) => {
    fake.services.recipes.get.mockResolvedValue(
      lasagne({ image: makeRecipeImage({ id: 'p1' }), imageSeq: 7 }),
    )
    fake.services.recipes.create.mockImplementation(({ id, recipe }) =>
      Promise.resolve(
        makeRecipe({
          ...(recipe as Partial<Recipe>),
          id: id!,
          author: { id: ME, displayName: 'Lena', avatarUrl: null },
          image,
          imageSeq,
        }),
      ),
    )
    const { wrapper, router } = await open('/recipes/r1')
    await copy(wrapper)
    const { id } = drafts()[0]!
    await click('Das war der letzte Schritt')
    await click('Speichern')

    // Saved in both cases.
    await isAt(router, `/recipes/${id}`)
    const texts = useToastsStore().toasts.map((toast) => toast.text)
    expect(texts).toContain('Lasagne gespeichert')
    expect(texts.filter((text) => text === 'Das Bild ist nicht dabei')).toHaveLength(hints)
  })

  it('takes the servings and amounts as saved, not as chosen on the page', async () => {
    const { wrapper } = await open('/recipes/r1')
    await wrapper.get('[aria-label="Eine Portion mehr"]').trigger('click')
    expect(wrapper.get('.servings').text()).toBe('für 5 statt 4 Portionen')

    await copy(wrapper)

    expect(drafts()[0]!.content).toMatchObject({ servings: 4, ingredients: [{ quantity: 50 }] })
  })

  it('works offline with the loaded recipe', async () => {
    const { wrapper, router } = await open('/recipes/r1')
    await goOffline()

    await copy(wrapper)

    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(drafts()).toHaveLength(1)
  })

  it('has no copy for an own recipe', async () => {
    fake.services.recipes.get.mockResolvedValue(
      lasagne({ author: { id: ME, displayName: 'Lena', avatarUrl: null } }),
    )
    const { wrapper } = await open('/recipes/r1')

    await wrapper.get('[aria-haspopup="menu"]').trigger('click')

    expect(wrapper.findAll('[role="menuitem"]').map((i) => i.text())).toEqual(['Rezept löschen'])
  })

  it('is a button with its word on the desktop; two quick clicks are one copy', async () => {
    stubMatchMedia(true)
    const { wrapper } = await open('/recipes/r1')
    expect(wrapper.find('[aria-haspopup="menu"]').exists()).toBe(false)
    const button = wrapper.get<HTMLButtonElement>('main .actions-place .copy button')
    expect(button.text()).toBe('Kopieren und anpassen')

    button.element.click()
    button.element.click()
    await flushPromises()

    expect(drafts()).toHaveLength(1)
  })

  it('keeps the focus when the width of the window changes, and closes the menu', async () => {
    const media = stubMatchMedia(false)
    const { wrapper } = await open('/recipes/r1')
    await wrapper.get('[aria-haspopup="menu"]').trigger('click')
    await flushPromises()
    expect(document.activeElement?.getAttribute('role')).toBe('menuitem')

    media.change(true)
    await flushPromises()
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('main .copy button').element)

    media.change(false)
    await flushPromises()
    expect(document.activeElement).toBe(wrapper.get('header [aria-haspopup="menu"]').element)
  })
})

describe('leaving a copy', () => {
  it('asks although nothing was changed; thrown away, it is gone and the original is back', async () => {
    const { wrapper, router } = await open('/recipes', '/recipes/r1')
    const at = window.history.state.position
    await copy(wrapper)
    const { id } = drafts()[0]!

    await click('Schließen')
    await vi.waitFor(() =>
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Noch nicht gespeichert'),
    )
    await click('Entwurf verwerfen')

    await isAt(router, '/recipes/r1')
    await flushPromises()
    expect(window.history.state.position).toBe(at)
    expect(wrapper.get('h1').text()).toBe('Lasagne')
    expect(drafts()).toEqual([])
    expect(fake.storage.removeRecipeDraft).toHaveBeenLastCalledWith(ME, id)
  })

  it('goes forward to the list once it is thrown away', async () => {
    const { wrapper, router } = await open('/recipes', '/recipes/r1')
    await copy(wrapper)
    await click('Schließen')
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    await click('Entwurf verwerfen')
    await isAt(router, '/recipes/r1')
    await flushPromises()

    router.forward()

    await isAt(router, '/recipes')
    expect(drafts()).toEqual([])
  })

  it("asks on the browser's back too, and goes on to the original", async () => {
    const { wrapper, router } = await open('/recipes', '/recipes/r1')
    const at = window.history.state.position
    await copy(wrapper)
    const { id } = drafts()[0]!

    router.back()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    expect(router.currentRoute.value.fullPath).toBe(`/recipes/${id}/edit`)
    await click('Als Entwurf behalten')

    await isAt(router, '/recipes/r1')
    await flushPromises()
    expect(window.history.state.position).toBe(at)
    expect(wrapper.get('h1').text()).toBe('Lasagne')
    expect(drafts().map((d) => d.id)).toEqual([id])
  })

  it('closes to the original offline if that is on this device', async () => {
    fake.storage.readSavedRecipes.mockResolvedValue([
      { id: 'r1', savedAt: '2026-02-01T10:00:00Z', asOf: 1, recipe: asCopy(lasagne()) },
    ])
    fake.services.recipes.get.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))
    await goOffline()
    const { wrapper, router } = await open('/recipes', '/recipes/r1')
    const at = window.history.state.position
    await copy(wrapper)

    await click('Schließen')
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    await click('Als Entwurf behalten')

    await isAt(router, '/recipes/r1')
    await flushPromises()
    expect(window.history.state.position).toBe(at)
    expect(wrapper.get('h1').text()).toBe('Lasagne')
    expect(drafts()).toHaveLength(1)
  })

  it.each([
    ['Als Entwurf behalten', 1],
    ['Entwurf verwerfen', 0],
  ])('closes to an original opened just now, also offline (%s)', async (choice, left) => {
    const { wrapper, router } = await open('/recipes', '/recipes/r1')
    fake.services.recipes.get.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))
    await goOffline()
    await copy(wrapper)

    await click('Schließen')
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    await click(choice)

    await isAt(router, '/recipes/r1')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Lasagne')
    expect(drafts()).toHaveLength(left)
  })

  it("shows the original offline after the browser's back too", async () => {
    const { wrapper, router } = await open('/recipes', '/recipes/r1')
    fake.services.recipes.get.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))
    await goOffline()
    await copy(wrapper)

    router.back()
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    await click('Als Entwurf behalten')

    await isAt(router, '/recipes/r1')
    await flushPromises()
    expect(wrapper.get('h1').text()).toBe('Lasagne')
  })

  // Not saved, and the store has forgotten it: its page would be empty.
  it.each([
    ['Als Entwurf behalten', 1],
    ['Entwurf verwerfen', 0],
  ])('closes to the list offline after a reload (%s)', async (choice, left) => {
    const { wrapper, router } = await open('/recipes', '/recipes/r1')
    await goOffline()
    await copy(wrapper)
    vi.spyOn(fake.stores.recipes, 'heldRecipe').mockReturnValue(null)

    await click('Schließen')
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    await click(choice)

    await isAt(router, '/recipes')
    expect(drafts()).toHaveLength(left)
  })

  it('keeps it as a draft, which closes to the list when it was opened there', async () => {
    const { id } = fake.stores.recipes.startCopy(lasagne())
    const { router } = await open('/recipes', `/recipes/${id}/edit`)

    await click('Schließen')
    await vi.waitFor(() => expect(dialog()).not.toBeNull())
    await click('Als Entwurf behalten')

    await isAt(router, '/recipes')
    expect(drafts().map((d) => d.id)).toEqual([id])
  })

  it('saves it with its original, says whose it is, and back is the original', async () => {
    fake.services.recipes.create.mockImplementation(({ id, copiedFromId, recipe }) =>
      Promise.resolve(
        makeRecipe({
          ...(recipe as Partial<Recipe>),
          id: id!,
          author: { id: ME, displayName: 'Lena', avatarUrl: null },
          copiedFrom: { recipeId: copiedFromId!, authorName: 'Sophie' },
        }),
      ),
    )
    const { wrapper, router } = await open('/recipes', '/recipes/r1')
    await copy(wrapper)
    const { id } = drafts()[0]!
    fake.services.recipes.get.mockImplementation((wanted) =>
      Promise.resolve(fake.stores.recipes.get(wanted) ?? lasagne()),
    )
    await wrapper.get('input.title').setValue('Lasagne mit Spinat')

    await click('Das war der letzte Schritt')
    await click('Speichern')

    expect(fake.services.recipes.create).toHaveBeenCalledWith({
      id,
      copiedFromId: 'r1',
      recipe: expect.objectContaining({
        title: 'Lasagne mit Spinat',
        visibility: 'private',
        sourceUrl: 'https://example.com/lasagne',
      }),
    })
    expect(router.currentRoute.value.fullPath).toBe(`/recipes/${id}`)
    expect(wrapper.get('h1').text()).toBe('Lasagne mit Spinat')
    expect(wrapper.get('.copied').text()).toBe('nach Sophie')
    expect(window.history.state.back).toBe('/recipes/r1')
    // The button at the top names the recipes: to "Meine", where the copy is.
    expect(wrapper.get('header a.back').attributes('href')).toBe('/recipes')
    expect(drafts()).toEqual([])
  })
})
