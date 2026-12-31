import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { RouterView } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { contentOf, type RecipeDraft } from '@/services/recipeContent'
import type { SaveResult } from '@/stores/recipes'
import { useToastsStore } from '@/stores/toasts'
import { makeGroup, makeRecipe, makeRecipeImage, makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe } from '@/types/api'
import RecipeEditorView from '@/views/RecipeEditorView.vue'

import { ing } from './editorHarness'

// Editing a saved recipe (PR 5 of the editor plan, #285, boards c5 and c6):
// the overview at the end, a step with the way back to it, leaving without
// a question when nothing changed, the sheet "Änderungen nicht gespeichert"
// and deleting. Through the page at /recipes/:id/edit, opened from the read
// page, with the real store on a fake service.

const ME = 'u1'
// The time the tests run at, local; the recipe was saved today at 18:20.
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

let fake: FakeStoresContext

beforeEach(() => {
  // The clock stands still at NOW for the whole file, so no test sees
  // "today" turn into "yesterday" at midnight (#394).
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([makeGroup({ id: 'g1', name: 'WG Kaiserstraße' })])
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const STUB = { template: '<p />' }
const toasts = () => useToastsStore(fake.pinia).toasts
const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim()
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const header = () => document.querySelector<HTMLButtonElement>('header.bar .action')!
const status = () => textOf(document.querySelector('header.bar .status'))
const hint = () => textOf(document.querySelector('.footer .hint'))
const stored = () => fake.stores.recipes.draft('r1')
const lineField = () => document.querySelector<HTMLInputElement>('input.line')!

async function typeInto(input: HTMLInputElement, text: string) {
  input.value = text
  input.dispatchEvent(new Event('input'))
  await flushPromises()
}

function byText(text: string, root: ParentNode = document) {
  return [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => textOf(b) === text)!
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

/**
 * The editor of the saved recipe, opened with "Bearbeiten" on its read page;
 * the server has the same version, unless `drafts` holds a change already.
 */
async function editing(recipe: Recipe = curry(), drafts: RecipeDraft[] = []) {
  fake.storage.readRecipes.mockResolvedValue([recipe])
  fake.storage.readRecipeDrafts.mockResolvedValue(drafts)
  fake.services.recipes.get.mockResolvedValue(recipe)
  const router = createTestRouter([
    { path: '/', name: 'home', component: STUB },
    // The sidebar names the household.
    { path: '/groups/:groupId', name: 'group', component: STUB },
    { path: '/groups/:groupId/lists/:listId', name: 'list', component: STUB },
    { path: '/recipes', name: 'recipes', component: STUB },
    { path: '/recipes/:id', name: 'recipe', component: STUB },
    { path: '/recipes/:id/edit', name: 'recipe-edit', component: RecipeEditorView, props: true },
  ])
  await router.push('/recipes')
  await router.push('/recipes/r1')
  await router.push('/recipes/r1/edit')
  const wrapper = mount(defineComponent({ setup: () => () => h(RouterView) }), {
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
}

/** Changes the recipe: 30 minutes into the duration field of the overview. */
async function change() {
  const field = document.querySelector<HTMLInputElement>('.duration input')!
  field.value = '30'
  field.dispatchEvent(new Event('input'))
  await flushPromises()
}

/** X on the overview, and the sheet it opens if anything changed. */
async function close() {
  await click(header())
}

describe('RecipeEditor, editing a saved recipe', () => {
  it('opens at the overview with the time it was saved and a way to delete it', async () => {
    const { wrapper } = await editing()

    expect(wrapper.get('h1').text()).toBe('Rezept bearbeiten')
    expect(status()).toBe('Zuletzt gespeichert heute, 18:20')
    expect(header().getAttribute('aria-label')).toBe('Schließen')
    expect(wrapper.get('.end h2').text()).toBe('Linsencurry')
    expect(byText('Rezept löschen')).toBeDefined()
    expect(hint()).toBe('Speichern ändert es für alle, die es sehen.')
    // Nothing stored until something changes.
    expect(fake.storage.writeRecipeDraft).not.toHaveBeenCalled()
  })

  it('shows the image of the saved recipe, also a new one; the draft stays unchanged', async () => {
    const { wrapper } = await editing(curry({ image: makeRecipeImage({ id: 'i1' }), imageSeq: 5 }))
    const img = () => wrapper.get('.end .recipe-picture img').attributes()
    expect(img()).toMatchObject({
      src: '/api/v1/recipes/r1/images/i1/large',
      alt: 'Bild zu Linsencurry',
    })

    // From another device, taken over by a sync or a fetch.
    const image = makeRecipeImage({ id: 'i2' })
    fake.services.recipes.get.mockResolvedValue(curry({ image, imageSeq: 8 }))
    await fake.stores.recipes.fetch('r1')
    await flushPromises()

    expect(img().src).toBe('/api/v1/recipes/r1/images/i2/large')
    expect(status()).toBe('Zuletzt gespeichert heute, 18:20')
  })

  it('says when there are changes not saved yet', async () => {
    await editing()

    await change()

    expect(status()).toBe('Änderungen noch nicht gespeichert')
  })

  it('opens a step with the way back to the overview and a new step at the end', async () => {
    const { wrapper } = await editing()

    await click(byText('Schritte'))

    expect(wrapper.get('h1').text()).toBe('Rezept bearbeiten')
    expect(header().getAttribute('aria-label')).toBe('Zum Überblick')
    expect(textOf(document.querySelector('.footer .next'))).toBe('Zum Überblick')
    expect(document.querySelector('.finish')?.textContent?.trim()).toBe('Neuer Schritt am Ende')

    await click(document.querySelector<HTMLButtonElement>('.finish')!)
    expect(wrapper.get('.step h2').text()).toBe('Schritt 3')

    // Back to the overview, from the bar and from the head; the empty step goes.
    await click(document.querySelector<HTMLButtonElement>('.footer .next')!)
    expect(wrapper.find('.end').exists()).toBe(true)
    expect(stored()?.content.steps).toEqual(['Zwiebel schneiden.', 'Köcheln lassen.'])
    await click(byText('Schritte'))
    await click(header())
    expect(wrapper.find('.end').exists()).toBe(true)
  })

  describe('leaving', () => {
    it('leaves without a question and throws the draft away when nothing changed', async () => {
      const { router } = await editing()

      await close()
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      expect(dialog()).toBeNull()
      expect(stored()).toBeNull()
    })

    it('finds a recipe the editor did not write unchanged as well', async () => {
      // Steps, but ingredients without one: the editor puts them at step 1.
      const { router } = await editing(
        curry({ ingredients: [ing('Zwiebel', 1, { step: null }), ing('Linsen', 2)] }),
      )
      await click(byText('Schritte'))
      await click(header())

      await close()
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      expect(dialog()).toBeNull()
      expect(stored()).toBeNull()
    })

    it('asks when something changed, and goes on writing on X and Escape', async () => {
      const { router } = await editing()
      await change()

      await close()

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Änderungen nicht gespeichert')
      expect(textOf(dialog()?.querySelector('.text'))).toBe(
        'Deine Änderungen an „Linsencurry“ sind noch nicht gespeichert. Das Rezept bleibt bis dahin, wie es war.',
      )
      expect([...dialog()!.querySelectorAll('.buttons > button')].map((b) => textOf(b))).toEqual([
        'Speichern und schließen',
        'Als Entwurf behalten',
        'Änderungen verwerfen',
      ])

      // Escape: the browser cancels and closes the <dialog>.
      const open = dialog()!
      open.dispatchEvent(new Event('cancel', { cancelable: true }))
      open.close()
      open.dispatchEvent(new Event('close'))
      await flushPromises()
      expect(dialog()).toBeNull()
      expect(router.currentRoute.value.name).toBe('recipe-edit')

      await router.push('/')
      await flushPromises()
      await click(
        dialog()!.querySelector<HTMLButtonElement>('header button[aria-label="Schließen"]')!,
      )
      expect(dialog()).toBeNull()
      expect(router.currentRoute.value.name).toBe('recipe-edit')
    })

    it('says "this recipe" when the name was cleared', async () => {
      const { wrapper } = await editing(
        curry({ steps: ['Zwiebel schneiden.'], ingredients: [ing('Zwiebel', 1)] }),
      )
      await click(byText('Schritte'))
      await wrapper.get('input.title').setValue('')
      await click(header())

      await close()

      expect(textOf(dialog()?.querySelector('.text'))).toBe(
        'Deine Änderungen an diesem Rezept sind noch nicht gespeichert. Das Rezept bleibt bis dahin, wie es war.',
      )
    })

    it('asks about a correction running in the ingredient field', async () => {
      const { router } = await editing()
      await click(byText('Schritte'))
      // "1 Zwiebel" back into the field, as it is: nothing to ask about yet.
      await click(document.querySelector<HTMLButtonElement>('.ingredients .edit')!)
      expect(lineField().value).toBe('1 Zwiebel')
      await router.push('/')
      await flushPromises()
      expect(router.currentRoute.value.name).toBe('home')

      await router.push('/recipes/r1/edit')
      await flushPromises()
      await click(byText('Schritte'))
      await click(document.querySelector<HTMLButtonElement>('.ingredients .edit')!)
      await typeInto(lineField(), '2 Zwiebel')
      await router.push('/')
      await flushPromises()

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Änderungen nicht gespeichert')
    })

    it('asks when the change is based on an older version than the one saved now', async () => {
      // Saved meanwhile on another device; this draft still says the old version.
      const old = curry()
      const draft: RecipeDraft = {
        id: 'r1',
        baseSeq: old.serverSeq,
        content: contentOf(old),
        editor: null,
        createdAt: '2026-01-02T10:00:00Z',
        updatedAt: '2026-01-02T10:05:00Z',
      }
      const { router } = await editing(curry({ title: 'Linsencurry scharf', serverSeq: 5 }), [
        draft,
      ])

      await close()

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Änderungen nicht gespeichert')
      expect(stored()?.content.title).toBe('Linsencurry')
    })

    it('keeps the changes as a draft and leaves', async () => {
      const { router } = await editing()
      await change()
      await close()

      await click(byText('Als Entwurf behalten'))
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      expect(stored()?.content.durationMinutes).toBe(30)
      expect(fake.services.recipes.replace).not.toHaveBeenCalled()
    })

    it('throws the changes away and leaves', async () => {
      const { router } = await editing()
      await change()
      await router.push('/')
      await flushPromises()

      await click(byText('Änderungen verwerfen'))

      expect(router.currentRoute.value.name).toBe('home')
      expect(stored()).toBeNull()
      expect(fake.stores.recipes.get('r1')?.durationMinutes).toBeNull()
    })

    it('locks "Speichern und schließen" offline and says why', async () => {
      const { router } = await editing()
      await change()
      await goOffline()
      await close()

      const save = byText('Speichern und schließen')
      expect(save.getAttribute('aria-disabled')).toBe('true')
      expect(textOf(document.getElementById(save.getAttribute('aria-describedby')!))).toBe(
        'Offline. Speichern geht wieder mit Verbindung.',
      )

      await click(save)
      expect(fake.services.recipes.replace).not.toHaveBeenCalled()
      expect(dialog()).not.toBeNull()
      expect(router.currentRoute.value.name).toBe('recipe-edit')
    })

    it('saves and goes to the read page', async () => {
      fake.services.recipes.replace.mockImplementation(async (id, _seq, content) =>
        curry({ ...content, id, serverSeq: 4 } as Partial<Recipe>),
      )
      const { router } = await editing()
      await change()
      await router.push('/')
      await flushPromises()

      await click(byText('Speichern und schließen'))
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      const [id, seq, sent] = fake.services.recipes.replace.mock.calls[0]!
      expect([id, seq, sent.durationMinutes]).toEqual(['r1', 3, 30])
      expect(router.currentRoute.value.fullPath).toBe('/recipes/r1')
      expect(stored()).toBeNull()
      expect(toasts().map((x) => x.text)).toEqual(['Linsencurry gespeichert'])
    })

    it('saves a line typed into the ingredient field with "Speichern und schließen"', async () => {
      fake.services.recipes.replace.mockImplementation(async (id, _seq, content) =>
        curry({ ...content, id, serverSeq: 4 } as Partial<Recipe>),
      )
      const { router } = await editing()
      await click(byText('Schritte'))
      await typeInto(lineField(), '200 g Feta')
      await router.push('/')
      await flushPromises()

      await click(byText('Speichern und schließen'))
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      const sent = fake.services.recipes.replace.mock.calls[0]![2]
      expect(sent.ingredients.map((i) => [i.name, i.quantity, i.unit, i.step])).toEqual([
        ['Zwiebel', 1, null, 1],
        ['Feta', 200, 'g', 1],
        ['Linsen', null, null, 2],
      ])
    })

    it('stays at the field when the typed line names no ingredient', async () => {
      const { router } = await editing()
      await click(byText('Schritte'))
      await typeInto(lineField(), '200')
      await router.push('/')
      await flushPromises()

      await click(byText('Speichern und schließen'))

      expect(fake.services.recipes.replace).not.toHaveBeenCalled()
      expect(dialog()).toBeNull()
      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(lineField().getAttribute('aria-invalid')).toBe('true')
    })

    it('keeps a newer draft of another tab after saving', async () => {
      const newer: RecipeDraft = {
        id: 'r1',
        baseSeq: 3,
        content: contentOf(curry({ title: 'Linsencurry aus Tab 2' })),
        editor: null,
        createdAt: '2026-01-02T10:00:00Z',
        updatedAt: new Date(Date.now() + 60_000).toISOString(),
      }
      fake.services.recipes.replace.mockImplementation(async (id, _seq, content) => {
        // Written by the other tab while this one saved.
        fake.storage.readRecipeDrafts.mockResolvedValue([newer])
        return curry({ ...content, id, serverSeq: 4 } as Partial<Recipe>)
      })
      const { router } = await editing()
      await change()

      await click(byText('Speichern'))
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      expect(stored()?.content.title).toBe('Linsencurry aus Tab 2')
      expect(stored()?.baseSeq).toBe(4)
    })

    it.each<[string, SaveResult, string]>([
      ['offline', { kind: 'offline' }, 'Keine Verbindung. Dein Entwurf bleibt auf diesem Gerät.'],
      ['rejected', { kind: 'rejected', code: 'INTERNAL' }, 'Etwas ist schiefgelaufen.'],
    ])('stays in the editor when saving ends %s, with a toast', async (_, result, text) => {
      vi.spyOn(fake.stores.recipes, 'saveDraft').mockResolvedValue(result)
      const { router } = await editing()
      await change()
      await close()

      await click(byText('Speichern und schließen'))

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(dialog()).toBeNull()
      expect(toasts().map((x) => x.text)).toEqual([text])
      expect(stored()?.content.durationMinutes).toBe(30)
    })

    it('stays in the editor with the conflict sheet', async () => {
      vi.spyOn(fake.stores.recipes, 'saveDraft').mockResolvedValue({
        kind: 'conflict',
        current: curry({ title: 'Linsencurry vom Handy', serverSeq: 7 }),
      })
      const { router } = await editing()
      await change()
      await close()

      await click(byText('Speichern und schließen'))

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Anderswo geändert')
    })

    it('stays in the editor with the sheet for a recipe deleted elsewhere', async () => {
      vi.spyOn(fake.stores.recipes, 'saveDraft').mockResolvedValue({ kind: 'gone' })
      const { router } = await editing()
      await change()
      await close()

      await click(byText('Speichern und schließen'))

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Rezept wurde gelöscht')
    })

    it('stays in the editor and shows a refused name at the field', async () => {
      vi.spyOn(fake.stores.recipes, 'saveDraft').mockResolvedValue({
        kind: 'rejected',
        code: 'RECIPE_TITLE_INVALID',
      })
      const { wrapper, router } = await editing()
      await change()
      await close()

      await click(byText('Speichern und schließen'))

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(wrapper.get('input.title').attributes('aria-invalid')).toBe('true')
    })

    it('goes to the list when the draft was thrown away elsewhere', async () => {
      // Thrown away in another tab while the sheet was open.
      vi.spyOn(fake.stores.recipes, 'saveDraft').mockImplementation(async (id) => {
        fake.stores.recipes.discardDraft(id)
        return { kind: 'noDraft' }
      })
      const { router } = await editing()
      await change()
      await close()

      await click(byText('Speichern und schließen'))

      expect(router.currentRoute.value.name).toBe('recipes')
      expect(toasts().map((x) => x.text)).toEqual(['Dieser Entwurf wurde verworfen.'])
    })

    it('stays in the editor and shows what is missing', async () => {
      // One step: the name stays open above it.
      const { wrapper, router } = await editing(
        curry({ steps: ['Zwiebel schneiden.'], ingredients: [ing('Zwiebel', 1)] }),
      )
      await click(byText('Schritte'))
      await wrapper.get('input.title').setValue('')
      await click(header())
      await close()

      await click(byText('Speichern und schließen'))

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(fake.services.recipes.replace).not.toHaveBeenCalled()
      expect(wrapper.find('.missing').exists()).toBe(true)
    })
  })

  describe('deleting', () => {
    it('asks, deletes and goes to the list', async () => {
      fake.services.recipes.remove.mockResolvedValue(undefined)
      const { router } = await editing()
      await change()

      await click(byText('Rezept löschen'))
      expect(textOf(dialog()?.querySelector('h2'))).toBe('„Linsencurry“ löschen?')
      expect(textOf(dialog()?.querySelector('.message-text'))).toBe(
        'Auch weg für alle in WG Kaiserstraße, auch wenn sie es gemerkt haben. Auf Geräten ohne Verbindung verschwindet es erst mit der nächsten Verbindung. Kopien von anderen bleiben. Das lässt sich nicht rückgängig machen.',
      )
      await click(dialog()!.querySelector<HTMLButtonElement>('.confirm')!)

      expect(fake.services.recipes.remove).toHaveBeenCalledWith('r1')
      expect(router.currentRoute.value.name).toBe('recipes')
      expect(dialog()).toBeNull()
      expect(stored()).toBeNull()
      expect(fake.stores.recipes.get('r1')).toBeNull()
      expect(toasts().map((x) => [x.text, x.detail])).toEqual([
        ['Gelöscht', '„Linsencurry“ ist weg.'],
      ])
    })

    it('is locked offline', async () => {
      await editing()
      await goOffline()

      await click(byText('Rezept löschen'))

      expect(dialog()!.querySelector<HTMLButtonElement>('.confirm')!.disabled).toBe(true)
    })

    it('stays when deleting fails', async () => {
      fake.services.recipes.remove.mockRejectedValue(new ApiError('INTERNAL', 500))
      const { router } = await editing()

      await click(byText('Rezept löschen'))
      await click(dialog()!.querySelector<HTMLButtonElement>('.confirm')!)

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(dialog()?.querySelector('[role="alert"]')).not.toBeNull()
    })
  })
})
