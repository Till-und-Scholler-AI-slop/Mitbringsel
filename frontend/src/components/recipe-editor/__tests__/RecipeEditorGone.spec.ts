import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { RouterView } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { contentOf, normalizeRecipeContent, type RecipeDraft } from '@/services/recipeContent'
import { makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe } from '@/types/api'
import RecipeEditorView from '@/views/RecipeEditorView.vue'

import { ing } from './editorHarness'

// The editor of a saved recipe that was deleted elsewhere, on another
// device or in another tab, while it is open (#409): a card says so, with
// the ways out, the status line and the bar at the end too, and "Speichern"
// saves it as a new recipe. Through the page at /recipes/:id/edit, with the
// real store on a fake service; sync() brings what the other device did.

const ME = 'u1'
const NOW = new Date(2026, 11, 9, 19, 0)
const SAVED_AT = new Date(2026, 11, 9, 18, 20).toISOString()

function curry(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({
    id: 'r1',
    author: { id: ME, displayName: 'Lena', avatarUrl: null },
    title: 'Linsencurry',
    visibility: 'households',
    steps: ['Zwiebel schneiden.', 'Köcheln lassen.'],
    ingredients: [ing('Zwiebel', 1, { quantity: 1 }), ing('Linsen', 2)],
    createdAt: '2026-01-02T10:00:00Z',
    updatedAt: SAVED_AT,
    serverSeq: 3,
    ...overrides,
  })
}

/** The width of the window in rem; matchMedia answers min-width queries by it. */
let widthRem = 24
let fake: FakeStoresContext

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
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
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([])
  fake.services.recipes.create.mockImplementation(async ({ id, recipe }) =>
    makeRecipe({
      ...(normalizeRecipeContent(recipe) as Partial<Recipe>),
      id: id!,
      author: { id: ME, displayName: 'Lena', avatarUrl: null },
    }),
  )
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const STUB = { template: '<p />' }
const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim()
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const header = () => document.querySelector<HTMLButtonElement>('header.bar .action')!
const status = () => textOf(document.querySelector('header.bar .status'))
const card = () => document.querySelector<HTMLElement>('section.gone')
const cardButtons = () => [...(card()?.querySelectorAll('button') ?? [])].map((b) => textOf(b))
const hint = () => textOf(document.querySelector('.footer .hint'))
const announced = () => textOf(document.querySelector('.editor > p.sr-only[aria-live="polite"]'))
const stored = () => fake.stores.recipes.draft('r1')
const saveButton = () => document.querySelector<HTMLButtonElement>('.footer .save')!
const duration = () => document.querySelector<HTMLInputElement>('.duration input')!
const lineField = () => document.querySelector<HTMLInputElement>('input.line')!

async function typeInto(input: HTMLInputElement, text: string) {
  input.value = text
  input.dispatchEvent(new Event('input'))
  await flushPromises()
}

function byText(text: string, root: ParentNode = document) {
  return [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => textOf(b) === text)
}

async function click(el: HTMLElement) {
  el.click()
  await flushPromises()
}

async function goOffline(offline: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(!offline)
  window.dispatchEvent(new Event(offline ? 'offline' : 'online'))
  await flushPromises()
}

/**
 * The editor of the saved recipe, opened with "Bearbeiten" on its read
 * page. `drafts`: what the device stores; `recipes`: the recipes it holds.
 */
async function editing(
  locale: 'de' | 'en' = 'de',
  { recipes = [curry()], drafts = [] }: { recipes?: Recipe[]; drafts?: RecipeDraft[] } = {},
) {
  fake.storage.readRecipes.mockResolvedValue(recipes)
  fake.storage.readRecipeDrafts.mockResolvedValue(drafts)
  fake.services.recipes.get.mockResolvedValue(curry())
  const router = createTestRouter([
    { path: '/', name: 'home', component: STUB },
    { path: '/recipes', name: 'recipes', component: STUB },
    { path: '/recipes/:id', name: 'recipe', component: STUB },
    { path: '/recipes/:id/edit', name: 'recipe-edit', component: RecipeEditorView, props: true },
  ])
  await router.push('/recipes')
  await router.push('/recipes/r1')
  await router.push('/recipes/r1/edit')
  const wrapper = mount(defineComponent({ setup: () => () => h(RouterView) }), {
    global: { plugins: [createAppI18n([locale], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
}

/** A sync after the recipe was deleted on the other device. */
async function syncDeleted() {
  fake.services.recipes.collection.mockResolvedValueOnce([])
  await fake.stores.recipes.sync()
  await flushPromises()
}

/** Changes the recipe: 30 minutes into the duration field of the overview. */
async function change() {
  duration().value = '30'
  duration().dispatchEvent(new Event('input'))
  await flushPromises()
}

describe('RecipeEditor, deleted elsewhere while it is open (#409)', () => {
  describe('nothing changed here', () => {
    it('says so in a card, the status line and the bar', async () => {
      await editing()
      expect(card()).toBeNull()

      await syncDeleted()

      const region = card()!
      expect(textOf(region.querySelector('h2'))).toBe('Anderswo gelöscht')
      expect(region.getAttribute('aria-labelledby')).toBe(region.querySelector('h2')!.id)
      expect(region.hasAttribute('role')).toBe(false)
      expect(textOf(region)).toContain(
        'Hier war nichts geändert. Schließen verwirft es auch auf diesem Gerät.',
      )
      expect(cardButtons()).toEqual(['Schließen', 'Als neues Rezept speichern'])
      expect(status()).toBe('Anderswo gelöscht')
      expect(document.querySelector('header.bar .dot')).not.toBeNull()
      expect(hint()).toBe('Speichern legt es als neues Rezept an.')
      expect(document.querySelector('.footer .hint--alert')).not.toBeNull()
    })

    it('keeps the hint of what is missing plain, not in the alert style', async () => {
      const untitled: RecipeDraft = {
        id: 'r1',
        baseSeq: 3,
        content: { ...contentOf(curry()), title: '' },
        editor: null,
        createdAt: new Date(2026, 11, 9, 18, 30).toISOString(),
        updatedAt: new Date(2026, 11, 9, 18, 30).toISOString(),
      }
      await editing('de', { drafts: [untitled] })
      await click(saveButton())
      expect(hint()).toBe('Es fehlt noch etwas, siehe oben.')

      await syncDeleted()

      expect(hint()).toBe('Es fehlt noch etwas, siehe oben.')
      expect(document.querySelector('.footer .hint--alert')).toBeNull()
    })

    it('closes from the card without a question and throws the draft away', async () => {
      const { router } = await editing()
      await syncDeleted()

      await click(byText('Schließen', card()!)!)
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipes'))

      expect(dialog()).toBeNull()
      expect(stored()).toBeNull()
    })

    it('closes with X to the list, not to the read page of the deleted recipe', async () => {
      const { router } = await editing()
      await syncDeleted()

      await click(header())
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipes'))

      expect(dialog()).toBeNull()
      expect(stored()).toBeNull()
    })

    it('saves it as a new recipe from the card, under a new address', async () => {
      const { router } = await editing()
      await syncDeleted()

      await click(byText('Als neues Rezept speichern', card()!)!)

      const sent = fake.services.recipes.create.mock.calls[0]![0]
      expect(sent.id).not.toBe('r1')
      expect(sent.recipe.title).toBe('Linsencurry')
      expect(fake.services.recipes.replace).not.toHaveBeenCalled()
      await vi.waitFor(() => expect(router.currentRoute.value.params.id).toBe(sent.id))
      expect(router.currentRoute.value.name).toBe('recipe')
      expect(stored()).toBeNull()
    })
  })

  describe('a change here', () => {
    it('says the changes are only here, with saving as new first', async () => {
      await editing()
      await change()

      await syncDeleted()

      expect(textOf(card())).toContain(
        'Deine Änderungen sind nur noch hier. Als neues Rezept gespeichert, bleiben sie.',
      )
      expect(cardButtons()).toEqual(['Als neues Rezept speichern', 'Verwerfen'])
      expect(byText('Als neues Rezept speichern', card()!)!.classList).toContain('button--primary')
      expect(status()).toBe('Anderswo gelöscht')
    })

    it('asks when leaving, as before', async () => {
      const { router } = await editing()
      await change()
      await syncDeleted()

      await click(header())

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Änderungen nicht gespeichert')
    })

    it('throws the changes away with "Verwerfen" and goes to the list', async () => {
      const { router } = await editing()
      await change()
      await syncDeleted()

      await click(byText('Verwerfen', card()!)!)
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipes'))

      expect(dialog()).toBeNull()
      expect(stored()).toBeNull()
    })

    it('saves as a new recipe with "Speichern", without the sheet', async () => {
      const { router } = await editing()
      await change()
      await syncDeleted()

      await click(saveButton())

      expect(dialog()).toBeNull()
      expect(fake.services.recipes.replace).not.toHaveBeenCalled()
      const sent = fake.services.recipes.create.mock.calls[0]![0]
      expect(sent.id).not.toBe('r1')
      expect(sent.recipe.durationMinutes).toBe(30)
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))
      expect(router.currentRoute.value.params.id).toBe(sent.id)
    })
  })

  it('saves a line typed into the ingredient field from the card', async () => {
    const { router } = await editing()
    await click(byText('Schritte')!)
    await typeInto(lineField(), '200 g Feta')
    await syncDeleted()

    await click(byText('Als neues Rezept speichern', card()!)!)

    const sent = fake.services.recipes.create.mock.calls[0]![0]
    expect(sent.recipe.ingredients.map((i) => [i.name, i.quantity, i.unit, i.step])).toEqual([
      ['Zwiebel', 1, null, 1],
      ['Feta', 200, 'g', 1],
      ['Linsen', null, null, 2],
    ])
    await vi.waitFor(() => expect(router.currentRoute.value.params.id).toBe(sent.id))
  })

  it('stays at the field from the card when the typed line names no ingredient', async () => {
    const { router } = await editing()
    await click(byText('Schritte')!)
    await typeInto(lineField(), '200')
    await syncDeleted()

    await click(byText('Als neues Rezept speichern', card()!)!)

    expect(fake.services.recipes.create).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(lineField().getAttribute('aria-invalid')).toBe('true')
  })

  it('shows the card in the steps as well', async () => {
    await editing()
    await click(byText('Schritte')!)

    await syncDeleted()

    expect(textOf(card()?.querySelector('h2'))).toBe('Anderswo gelöscht')
  })

  it('shows the card above the two columns', async () => {
    widthRem = 90
    await editing()

    await syncDeleted()

    const region = card()!
    expect(region.closest('.columns-page')).not.toBeNull()
    expect(region.closest('.columns')).toBeNull()
    expect(cardButtons()).toEqual(['Schließen', 'Als neues Rezept speichern'])
    expect(textOf(document.querySelector('.finish .hint'))).toBe(
      'Speichern legt es als neues Rezept an.',
    )
  })

  it('keeps the focus where it is when the card comes', async () => {
    await editing()
    duration().focus()

    await syncDeleted()

    expect(card()).not.toBeNull()
    expect(document.activeElement).toBe(duration())
  })

  it('announces it once, by the name it was saved with', async () => {
    await editing()
    duration().value = '30'
    duration().dispatchEvent(new Event('input'))
    await flushPromises()
    const region = document.querySelector('.editor > p.sr-only[aria-live="polite"]')!
    expect(announced()).toBe('')
    let changes = 0
    new MutationObserver(() => changes++).observe(region, {
      childList: true,
      characterData: true,
      subtree: true,
    })

    await syncDeleted()
    expect(announced()).toBe('„Linsencurry“ wurde anderswo gelöscht.')
    await syncDeleted()
    await flushPromises()

    expect(changes).toBe(1)
  })

  it('opens with the card a draft of a recipe deleted before', async () => {
    const draft: RecipeDraft = {
      id: 'r1',
      baseSeq: 3,
      content: { ...contentOf(curry()), title: 'Linsencurry mit Spinat' },
      editor: null,
      createdAt: new Date(2026, 11, 9, 18, 30).toISOString(),
      updatedAt: new Date(2026, 11, 9, 18, 30).toISOString(),
    }
    fake.storage.readRecipes.mockResolvedValue([])
    fake.storage.readRecipeDrafts.mockResolvedValue([draft])
    await syncDeleted()

    await editing('de', { recipes: [], drafts: [draft] })

    expect(textOf(card()?.querySelector('h2'))).toBe('Anderswo gelöscht')
    expect(cardButtons()).toEqual(['Als neues Rezept speichern', 'Verwerfen'])
    expect(status()).toBe('Anderswo gelöscht')
    await vi.waitFor(() =>
      expect(announced()).toBe('„Linsencurry mit Spinat“ wurde anderswo gelöscht.'),
    )
  })

  describe('a draft of a recipe deleted before, announced when it opens', () => {
    const draft: RecipeDraft = {
      id: 'r1',
      baseSeq: 3,
      content: contentOf(curry()),
      editor: null,
      createdAt: new Date(2026, 11, 9, 18, 30).toISOString(),
      updatedAt: new Date(2026, 11, 9, 18, 30).toISOString(),
    }

    // With the timeouts in hand: a screen reader takes what a live region
    // holds in the task it comes into the page as its content, not as news.
    async function openedLater() {
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
      vi.setSystemTime(NOW)
      fake.storage.readRecipes.mockResolvedValue([])
      fake.storage.readRecipeDrafts.mockResolvedValue([draft])
      await syncDeleted()
      return editing('de', { recipes: [], drafts: [draft] })
    }

    it('fills the live region a moment after it is in the page', async () => {
      await openedLater()
      expect(card()).not.toBeNull()
      expect(announced()).toBe('')

      vi.advanceTimersByTime(100)
      await flushPromises()

      expect(announced()).toBe('„Linsencurry“ wurde anderswo gelöscht.')
    })

    it('says nothing when the editor is gone before', async () => {
      const { wrapper } = await openedLater()
      const pending = vi.getTimerCount()

      wrapper.unmount()

      expect(vi.getTimerCount()).toBe(pending - 1)
    })
  })

  it('locks saving as new offline, where the offline status wins', async () => {
    await editing()
    await change()
    await syncDeleted()

    await goOffline(true)

    expect(status()).toBe('Offline · Entwurf bleibt auf diesem Gerät')
    expect(document.querySelector('header.bar .dot')).toBeNull()
    const keep = byText('Als neues Rezept speichern', card()!)!
    expect(keep.getAttribute('aria-disabled')).toBe('true')
    await click(keep)
    expect(fake.services.recipes.create).not.toHaveBeenCalled()
    expect(saveButton().getAttribute('aria-disabled')).toBe('true')

    await goOffline(false)
    expect(keep.hasAttribute('aria-disabled')).toBe(false)
  })

  it('learns it from a save as well, and shows the card behind the sheet', async () => {
    await editing()
    await change()
    fake.services.recipes.replace.mockRejectedValueOnce(new ApiError('RECIPE_NOT_FOUND', 404))

    await click(saveButton())

    expect(textOf(dialog()?.querySelector('h2'))).toBe('Rezept wurde gelöscht')
    expect(textOf(card()?.querySelector('h2'))).toBe('Anderswo gelöscht')
  })

  it('says nothing when the recipe is deleted here', async () => {
    fake.services.recipes.remove.mockResolvedValue(undefined)
    const { router } = await editing()

    await click(byText('Rezept löschen')!)
    await click(dialog()!.querySelector<HTMLButtonElement>('.confirm')!)

    expect(router.currentRoute.value.name).toBe('recipes')
    expect(fake.stores.recipes.wasDeletedElsewhere('r1')).toBe(false)
  })

  it('speaks English', async () => {
    await editing('en')
    await syncDeleted()

    expect(textOf(card()?.querySelector('h2'))).toBe('Deleted elsewhere')
    expect(textOf(card())).toContain(
      'Nothing was changed here. Closing removes it from this device too.',
    )
    expect(cardButtons()).toEqual(['Close', 'Save as a new recipe'])
    expect(status()).toBe('Deleted elsewhere')
    expect(hint()).toBe('Saving creates it as a new recipe.')
    expect(announced()).toBe('“Linsencurry” was deleted elsewhere.')
  })
})
