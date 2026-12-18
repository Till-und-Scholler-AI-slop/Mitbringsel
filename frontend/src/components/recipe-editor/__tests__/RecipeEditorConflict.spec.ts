import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { RouterView } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { normalizeRecipeContent } from '@/services/recipeContent'
import { useToastsStore } from '@/stores/toasts'
import { makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeContent } from '@/types/api'
import RecipeEditorView from '@/views/RecipeEditorView.vue'

import { ing, storedDraft } from './editorHarness'

// Conflict and `gone` when saving a recipe (PR 4b of the editor plan, #285):
// the sheets "Auf einem anderen Gerät geändert" and "Rezept wurde gelöscht"
// with their ways out, through the page (RecipeEditorView), which swaps the
// editor for the reloaded draft or the new recipe.

const ME = 'u1'
const AT_END = { v: 1, screen: 'end', active: 0, line: '' }
const CURRY: Partial<RecipeContent> = {
  title: 'Linsencurry',
  steps: ['Zwiebel schneiden.'],
  ingredients: [ing('Zwiebel', 1, { quantity: 1 })],
}
// Saved on another device today at 18:42, changed since it was created.
const OTHER_AT = new Date(new Date().setHours(18, 42, 0, 0)).toISOString()

let fake: FakeStoresContext

beforeEach(() => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([])
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const STUB = { template: '<p />' }
const toasts = () => useToastsStore(fake.pinia).toasts
const textOf = (el: Element) => el.textContent?.replace(/\s+/g, ' ').trim()
const saveButton = () => document.querySelector<HTMLButtonElement>('.footer .save')!
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')
// A way out of the sheet by its name (aria-labelledby), and what follows from it.
const choice = (title: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('dialog[open] .choice')].find(
    (b) => document.getElementById(b.getAttribute('aria-labelledby')!)?.textContent === title,
  )!
const detailOf = (button: HTMLElement) =>
  document.getElementById(button.getAttribute('aria-describedby')!)?.textContent

async function click(el: HTMLElement) {
  el.click()
  await flushPromises()
}

/** The page at /recipes/:id/edit with a draft of a new recipe at the end. */
async function atEnd(content: Partial<RecipeContent> = CURRY) {
  const draft = storedDraft(fake, content, AT_END)
  const router = createTestRouter([
    { path: '/', name: 'home', component: STUB },
    { path: '/recipes', name: 'recipes', component: STUB },
    { path: '/recipes/:id/edit', name: 'recipe-edit', component: RecipeEditorView, props: true },
  ])
  await router.push('/recipes')
  await router.push({ name: 'recipe-edit', params: { id: draft.id } })
  const wrapper = mount(defineComponent({ setup: () => () => h(RouterView) }), {
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router, draft }
}

/** What another device saved under the ID of the draft. */
function otherVersion(id: string, overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({
    id,
    author: { id: ME, displayName: 'Lena', avatarUrl: null },
    title: 'Linsencurry vom Handy',
    steps: ['Alles in einen Topf.'],
    ingredients: [ing('Linsen', 1)],
    createdAt: '2026-01-02T10:00:00Z',
    updatedAt: OTHER_AT,
    serverSeq: 7,
    ...overrides,
  })
}

/** The server takes what it is sent, as the next version. */
function serverTakes(serverSeq: number) {
  fake.services.recipes.replace.mockImplementation(async (id, _seq, recipe) =>
    makeRecipe({
      ...(normalizeRecipeContent(recipe) as Partial<Recipe>),
      id,
      serverSeq,
    }),
  )
}

describe('RecipeEditor, saved on another device meanwhile', () => {
  it('asks which version stays, with the time of the other one', async () => {
    const { draft } = await atEnd()
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))

    await click(saveButton())

    expect(dialog()?.querySelector('h2')?.textContent).toBe('Auf einem anderen Gerät geändert')
    expect(textOf(dialog()!.querySelector('.text')!)).toBe(
      'Heute um 18:42 wurde dieses Rezept auf einem anderen Gerät gespeichert, während du hier bearbeitet hast. Beide Fassungen lassen sich nicht mischen.',
    )
    expect(detailOf(choice('Diese Fassung speichern'))).toBe('Ersetzt die Fassung von 18:42.')
    expect(detailOf(choice('Verwerfen und neu laden'))).toBe(
      'Deine Änderungen hier gehen verloren.',
    )
    expect(toasts()).toEqual([])
  })

  it('saves this version over the one it showed', async () => {
    const { router, draft } = await atEnd()
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))
    serverTakes(8)
    await click(saveButton())

    await click(choice('Diese Fassung speichern'))

    expect(fake.services.recipes.replace).toHaveBeenCalledTimes(1)
    const [id, seq, sent] = fake.services.recipes.replace.mock.calls[0]!
    expect([id, seq, sent.title]).toEqual([draft.id, 7, 'Linsencurry'])
    expect(router.currentRoute.value.name).toBe('recipes')
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
    expect(fake.stores.recipes.get(draft.id)?.title).toBe('Linsencurry')
    expect(toasts().map((t) => t.text)).toEqual(['Linsencurry gespeichert'])
  })

  it('asks again if the other version changed once more', async () => {
    const { draft } = await atEnd()
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))
    fake.services.recipes.replace.mockRejectedValue(new ApiError('RECIPE_OUTDATED'))
    fake.services.recipes.get.mockResolvedValue(otherVersion(draft.id, { serverSeq: 9 }))
    await click(saveButton())

    await click(choice('Diese Fassung speichern'))

    expect(dialog()?.querySelector('h2')?.textContent).toBe('Auf einem anderen Gerät geändert')
    fake.services.recipes.replace.mockReset()
    serverTakes(10)
    await click(choice('Diese Fassung speichern'))
    expect(fake.services.recipes.replace.mock.calls[0]![1]).toBe(9)
  })

  it('throws this draft away and goes on from the other version', async () => {
    const { wrapper, router, draft } = await atEnd()
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))
    await click(saveButton())

    await click(choice('Verwerfen und neu laden'))

    expect(dialog()).toBeNull()
    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(wrapper.get('.end h2').text()).toBe('Linsencurry vom Handy')
    expect(fake.stores.recipes.draft(draft.id)?.baseSeq).toBe(7)
    expect(toasts().map((t) => [t.text, t.detail])).toEqual([
      ['Neu geladen', 'Fassung von 18:42. Deine Änderungen hier sind verworfen.'],
    ])
    // The steps of the reloaded version are a change to a saved recipe.
    await click(wrapper.get<HTMLButtonElement>('.top .steps').element)
    expect(wrapper.get('h1').text()).toBe('Rezept bearbeiten')
  })

  it('saves the reloaded version as a change to the other one', async () => {
    const { router, draft } = await atEnd()
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))
    serverTakes(8)
    await click(saveButton())
    await click(choice('Verwerfen und neu laden'))

    await click(saveButton())

    expect(fake.services.recipes.create).toHaveBeenCalledTimes(1)
    const [id, seq, sent] = fake.services.recipes.replace.mock.calls[0]!
    expect([id, seq, sent.title]).toEqual([draft.id, 7, 'Linsencurry vom Handy'])
    expect(router.currentRoute.value.name).toBe('recipes')
  })

  it('keeps the draft as it is when the sheet is closed', async () => {
    const { router, draft } = await atEnd()
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))
    await click(saveButton())

    await click(dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Schließen"]')!)

    expect(dialog()).toBeNull()
    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(fake.stores.recipes.draft(draft.id)?.content.title).toBe('Linsencurry')
    expect(fake.services.recipes.replace).not.toHaveBeenCalled()
  })

  it('locks saving over it offline, reloading still works', async () => {
    const { draft } = await atEnd()
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))
    await click(saveButton())
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    await flushPromises()

    const keep = choice('Diese Fassung speichern')
    expect(keep.getAttribute('aria-disabled')).toBe('true')
    await click(keep)
    expect(fake.services.recipes.replace).not.toHaveBeenCalled()
    expect(choice('Verwerfen und neu laden').hasAttribute('aria-disabled')).toBe(false)
  })
})

describe('RecipeEditor, deleted on another device meanwhile', () => {
  async function gone() {
    const mounted = await atEnd()
    vi.spyOn(fake.stores.recipes, 'saveDraft').mockResolvedValueOnce({ kind: 'gone' })
    await click(saveButton())
    return mounted
  }

  it('says so with the name of the recipe', async () => {
    await gone()

    expect(dialog()?.querySelector('h2')?.textContent).toBe('Rezept wurde gelöscht')
    expect(textOf(dialog()!.querySelector('.text')!)).toBe(
      '„Linsencurry“ wurde auf einem anderen Gerät gelöscht, während du hier bearbeitet hast. Deine Fassung ist noch hier.',
    )
    expect(toasts()).toEqual([])
  })

  it('saves it as a new recipe, under a new address', async () => {
    const { router, draft } = await gone()
    fake.services.recipes.create.mockImplementation(async ({ id, recipe }) =>
      makeRecipe({ ...(normalizeRecipeContent(recipe) as Partial<Recipe>), id: id! }),
    )
    const before = router.currentRoute.value.fullPath

    await click(choice('Als neues Rezept speichern'))

    const sent = fake.services.recipes.create.mock.calls[0]![0]
    expect(sent.id).not.toBe(draft.id)
    expect(sent.recipe.title).toBe('Linsencurry')
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
    expect(fake.stores.recipes.get(sent.id!)?.title).toBe('Linsencurry')
    expect(router.currentRoute.value.name).toBe('recipes')
    // The old address went: back from the list does not open it.
    expect(router.options.history.state.back).not.toBe(before)
    expect(toasts().map((t) => t.text)).toEqual(['Linsencurry gespeichert'])
  })

  it('stays at the new recipe when saving it does not work out', async () => {
    const { router, draft } = await gone()
    fake.services.recipes.create.mockRejectedValue(new ApiError('NETWORK'))

    await click(choice('Als neues Rezept speichern'))

    const id = fake.services.recipes.create.mock.calls[0]![0].id!
    expect(router.currentRoute.value.params.id).toBe(id)
    expect(fake.stores.recipes.draft(id)?.baseSeq).toBeNull()
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
    expect(document.querySelector('.end h2')?.textContent).toBe('Linsencurry')
  })

  it('throws the draft away and goes to the list', async () => {
    const { router, draft } = await gone()

    await click(choice('Verwerfen'))

    expect(router.currentRoute.value.name).toBe('recipes')
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
    expect(fake.services.recipes.create).not.toHaveBeenCalled()
  })
})
