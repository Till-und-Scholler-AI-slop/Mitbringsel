import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { RouterView } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { normalizeRecipeContent } from '@/services/recipeContent'
import { useToastsStore } from '@/stores/toasts'
import { makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter, deferred } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeContent } from '@/types/api'
import type { SaveResult } from '@/stores/recipes'
import RecipeEditorView from '@/views/RecipeEditorView.vue'

import { ing, storedDraft } from './editorHarness'

// Conflict and `gone` when saving a recipe (PR 4b of the editor plan, #285):
// the sheets "Anderswo geändert" and "Rezept wurde gelöscht"
// with their ways out, through the page (RecipeEditorView), which swaps the
// editor for the reloaded draft or the new recipe.

const ME = 'u1'
const AT_END = { v: 1, screen: 'end', active: 0, line: '' }
const CURRY: Partial<RecipeContent> = {
  title: 'Linsencurry',
  steps: ['Zwiebel schneiden.'],
  ingredients: [ing('Zwiebel', 1, { quantity: 1 })],
}
// The time the tests run at, local.
const NOW = new Date(2026, 11, 9, 19, 0)
// Saved on another device today at 18:42, changed since it was created.
const OTHER_AT = new Date(2026, 11, 9, 18, 42).toISOString()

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
  fake.services.groups.list.mockResolvedValue([])
})

afterEach(() => {
  vi.useRealTimers()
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

/** Escape in the open sheet: the browser cancels and closes the <dialog>. */
async function escape() {
  const open = dialog()!
  open.dispatchEvent(new Event('cancel', { cancelable: true }))
  open.close()
  open.dispatchEvent(new Event('close'))
  await flushPromises()
}

async function goOffline(offline: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(!offline)
  window.dispatchEvent(new Event(offline ? 'offline' : 'online'))
  await flushPromises()
}

/** The page at /recipes/:id/edit with a draft of a new recipe at the end. */
async function atEnd(content: Partial<RecipeContent> = CURRY) {
  const draft = storedDraft(fake, content, AT_END)
  const router = createTestRouter([
    { path: '/', name: 'home', component: STUB },
    { path: '/recipes', name: 'recipes', component: STUB },
    { path: '/recipes/:id', name: 'recipe', component: STUB },
    { path: '/recipes/:id/edit', name: 'recipe-edit', component: RecipeEditorView, props: true },
  ])
  await router.push('/recipes')
  await router.push({ name: 'recipe-edit', params: { id: draft.id } })
  const wrapper = await mountPage(router)
  return { wrapper, router, draft }
}

/** The page at the route the router is at, as after a reload of the tab. */
async function mountPage(router: ReturnType<typeof createTestRouter>) {
  const wrapper = mount(defineComponent({ setup: () => () => h(RouterView) }), {
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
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

    expect(dialog()?.querySelector('h2')?.textContent).toBe('Anderswo geändert')
    expect(textOf(dialog()!.querySelector('.text')!)).toBe(
      'Heute um 18:42 wurde dieses Rezept anderswo gespeichert, während du hier bearbeitet hast. Beide Fassungen lassen sich nicht mischen.',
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
    expect(router.currentRoute.value.fullPath).toBe(`/recipes/${draft.id}`)
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
    expect(fake.stores.recipes.get(draft.id)?.title).toBe('Linsencurry')
    // The sentence of the board after "Diese Fassung speichern".
    expect(toasts().map((t) => [t.text, t.detail])).toEqual([
      ['Gespeichert', 'Deine Fassung gilt jetzt auf allen Geräten.'],
    ])
  })

  describe('with another source in both versions', () => {
    async function savedBoth() {
      const { draft } = await atEnd({ ...CURRY, sourceUrl: 'hier.example' })
      fake.services.recipes.create.mockResolvedValue(
        otherVersion(draft.id, { sourceUrl: 'https://dort.example' }),
      )
      serverTakes(8)
      await click(saveButton())
    }
    const sentSource = () => fake.services.recipes.replace.mock.calls[0]![2].sourceUrl

    it('saves the one of this version', async () => {
      await savedBoth()
      await click(choice('Diese Fassung speichern'))

      expect(sentSource()).toBe('https://hier.example')
    })

    it('goes on with the one of the other version', async () => {
      await savedBoth()
      await click(choice('Verwerfen und neu laden'))

      const field = document.querySelector<HTMLInputElement>('.source input')!
      expect(field.value).toBe('https://dort.example')
      await click(saveButton())
      expect(sentSource()).toBe('https://dort.example')
    })
  })

  it('asks again if the other version changed once more', async () => {
    const { draft } = await atEnd()
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))
    fake.services.recipes.replace.mockRejectedValue(new ApiError('RECIPE_OUTDATED'))
    fake.services.recipes.get.mockResolvedValue(otherVersion(draft.id, { serverSeq: 9 }))
    await click(saveButton())

    await click(choice('Diese Fassung speichern'))

    expect(dialog()?.querySelector('h2')?.textContent).toBe('Anderswo geändert')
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
    expect(wrapper.get('header.bar .status').text()).toBe('Fassung von 18:42 geladen')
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
    expect(router.currentRoute.value.fullPath).toBe(`/recipes/${draft.id}`)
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

  it('keeps the draft as it is on Escape', async () => {
    const { router, draft } = await atEnd()
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))
    await click(saveButton())

    await escape()

    expect(dialog()).toBeNull()
    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(fake.stores.recipes.draft(draft.id)?.content.title).toBe('Linsencurry')
    expect(fake.services.recipes.replace).not.toHaveBeenCalled()
  })

  it('locks saving over it offline and says why, reloading still works', async () => {
    const { draft } = await atEnd()
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))
    await click(saveButton())

    await goOffline(true)

    const keep = choice('Diese Fassung speichern')
    expect(keep.getAttribute('aria-disabled')).toBe('true')
    expect(detailOf(keep)).toBe('Offline. Speichern geht wieder mit Verbindung.')
    await click(keep)
    expect(fake.services.recipes.replace).not.toHaveBeenCalled()
    expect(choice('Verwerfen und neu laden').hasAttribute('aria-disabled')).toBe(false)

    // Back online, the open sheet lets it save again.
    await goOffline(false)
    expect(keep.hasAttribute('aria-disabled')).toBe(false)
    expect(detailOf(keep)).toBe('Ersetzt die Fassung von 18:42.')
  })

  it('writes nothing of the old draft while the other version is read', async () => {
    const { wrapper, draft } = await atEnd()
    // Timeouts too, with the clock back at NOW (a new install resets it).
    vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
    vi.setSystemTime(NOW)
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))
    await click(saveButton())
    const read = deferred<Awaited<ReturnType<typeof fake.storage.readRecipeDrafts>>>()
    fake.storage.readRecipeDrafts.mockReturnValueOnce(read.promise)

    await click(choice('Verwerfen und neu laden'))
    // Reading takes a moment: a change and "Speichern" in the old editor
    // must not reach the reloaded draft (same ID) nor the server.
    expect(wrapper.find('main').attributes('inert')).toBeDefined()
    await wrapper.get('.end .duration input').setValue('30')
    await click(saveButton())
    read.resolve(null)
    await flushPromises()
    vi.advanceTimersByTime(1000)

    expect(wrapper.get('.end h2').text()).toBe('Linsencurry vom Handy')
    const reloaded = fake.stores.recipes.draft(draft.id)!
    expect([reloaded.baseSeq, reloaded.content.title]).toEqual([7, 'Linsencurry vom Handy'])
    expect(reloaded.content.durationMinutes).toBeNull()
    expect(fake.services.recipes.create).toHaveBeenCalledTimes(1)
    expect(fake.services.recipes.replace).not.toHaveBeenCalled()
  })

  it('takes the focus at the name of the reloaded version', async () => {
    const { draft } = await atEnd()
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))
    await click(saveButton())

    await click(choice('Verwerfen und neu laden'))

    expect(document.activeElement).toBe(document.querySelector('.end h2'))
  })

  it('goes to the list if the recipe cannot be read any more', async () => {
    const { router, draft } = await atEnd()
    fake.services.recipes.create.mockResolvedValue(otherVersion(draft.id))
    await click(saveButton())
    vi.spyOn(fake.stores.recipes, 'startEdit').mockResolvedValueOnce(null)

    await click(choice('Verwerfen und neu laden'))

    expect(router.currentRoute.value.name).toBe('recipes')
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
  })

  it('says it in a toast once the editor was left meanwhile', async () => {
    const { router, draft } = await atEnd()
    const answer = deferred<Recipe>()
    fake.services.recipes.create.mockReturnValue(answer.promise)
    await click(saveButton())

    await router.push({ name: 'recipes' })
    answer.resolve(otherVersion(draft.id))
    await flushPromises()

    expect(dialog()).toBeNull()
    expect(toasts().map((t) => t.text)).toEqual([
      'Das Rezept wurde inzwischen anderswo gespeichert. Lade es neu, bevor du speicherst.',
    ])
    expect(fake.stores.recipes.draft(draft.id)?.content.title).toBe('Linsencurry')
  })
})

describe('RecipeEditor, deleted on another device meanwhile', () => {
  async function gone() {
    const mounted = await atEnd()
    vi.spyOn(fake.stores.recipes, 'saveDraft').mockResolvedValueOnce({ kind: 'gone' })
    await click(saveButton())
    return mounted
  }

  it('keeps the draft as it is when the sheet is closed or on Escape', async () => {
    const { router, draft } = await gone()

    await click(dialog()!.querySelector<HTMLButtonElement>('button[aria-label="Schließen"]')!)
    expect(dialog()).toBeNull()
    vi.spyOn(fake.stores.recipes, 'saveDraft').mockResolvedValueOnce({ kind: 'gone' })
    await click(saveButton())
    await escape()

    expect(dialog()).toBeNull()
    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(fake.stores.recipes.draft(draft.id)?.content.title).toBe('Linsencurry')
    expect(fake.services.recipes.create).not.toHaveBeenCalled()
  })

  it('locks saving it as new offline and says why, discarding still works', async () => {
    await gone()

    await goOffline(true)

    const keep = choice('Als neues Rezept speichern')
    expect(keep.getAttribute('aria-disabled')).toBe('true')
    expect(detailOf(keep)).toBe('Offline. Speichern geht wieder mit Verbindung.')
    await click(keep)
    expect(fake.services.recipes.create).not.toHaveBeenCalled()
    expect(choice('Verwerfen').hasAttribute('aria-disabled')).toBe(false)
    await goOffline(false)
    expect(keep.hasAttribute('aria-disabled')).toBe(false)
  })

  it('says it in a toast once the editor was left meanwhile', async () => {
    const { router, draft } = await atEnd()
    const answer = deferred<SaveResult>()
    vi.spyOn(fake.stores.recipes, 'saveDraft').mockReturnValueOnce(answer.promise)
    await click(saveButton())

    await router.push({ name: 'recipes' })
    answer.resolve({ kind: 'gone' })
    await flushPromises()

    expect(dialog()).toBeNull()
    expect(toasts().map((t) => t.text)).toEqual([
      'Dieses Rezept gibt es nicht (mehr), oder du darfst es nicht sehen.',
    ])
    expect(fake.stores.recipes.draft(draft.id)).not.toBeNull()
  })

  it('says so with the name of the recipe', async () => {
    await gone()

    expect(dialog()?.querySelector('h2')?.textContent).toBe('Rezept wurde gelöscht')
    expect(textOf(dialog()!.querySelector('.text')!)).toBe(
      '„Linsencurry“ wurde anderswo gelöscht, während du hier bearbeitet hast. Deine Fassung ist noch hier.',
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
    expect(router.currentRoute.value.fullPath).toBe(`/recipes/${sent.id}`)
    // The old address went: back from the read page does not open it.
    expect(router.options.history.state.back).not.toBe(before)
    expect(toasts().map((t) => t.text)).toEqual(['Linsencurry gespeichert'])
  })

  it('stays at the new recipe when saving it does not work out', async () => {
    const { wrapper, router, draft } = await gone()
    fake.services.recipes.create.mockRejectedValue(new ApiError('NETWORK'))

    await click(choice('Als neues Rezept speichern'))

    const id = fake.services.recipes.create.mock.calls[0]![0].id!
    expect(router.currentRoute.value.params.id).toBe(id)
    expect(fake.stores.recipes.draft(id)?.baseSeq).toBeNull()
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
    expect(document.querySelector('.end h2')?.textContent?.trim()).toBe('Linsencurry')
    // The focus went with the editor, to the button that saved.
    expect(document.activeElement).toBe(saveButton())
    // The new draft is on the device: the new address opens it again.
    const stored = fake.storage.writeRecipeDraft.mock.calls.map(([, d]) => d.id)
    expect(stored).toContain(id)
    wrapper.unmount()
    await mountPage(router)
    expect(router.currentRoute.value.params.id).toBe(id)
    expect(document.querySelector('.end h2')?.textContent?.trim()).toBe('Linsencurry')
  })

  it('throws the draft away and goes to the list', async () => {
    const { router, draft } = await gone()

    await click(choice('Verwerfen'))

    expect(router.currentRoute.value.name).toBe('recipes')
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
    expect(fake.services.recipes.create).not.toHaveBeenCalled()
  })
})
