import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { createWebHistory, RouterView, type RouterHistory } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { contentOf, type RecipeDraft } from '@/services/recipeContent'
import { DRAFT_SAVE_DELAY_MS } from '@/composables/useRecipeDraft'
import { useToastsStore } from '@/stores/toasts'
import { makeGroup, makeRecipe, makeRecipeImage, makeUser } from '@/test/fixtures'
import { createTestRouter, deferred, stubMatchMedia } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeSummary } from '@/types/api'
import RecipeEditorView from '@/views/RecipeEditorView.vue'

import { ing } from './editorHarness'

// The editor of a saved recipe while another device saves or deletes it
// (#401): a draft that changes nothing follows the newer version quietly,
// a change stays as it is. Through the page at /recipes/:id/edit, with the
// real store on a fake service; sync() brings what the other device did.

const ME = 'u1'
// The time the tests run at, local; the recipe was saved today at 18:20,
// and on the laptop at 18:42.
const NOW = new Date(2026, 11, 9, 19, 0)
const SAVED_AT = new Date(2026, 11, 9, 18, 20).toISOString()
const LAPTOP_AT = new Date(2026, 11, 9, 18, 42).toISOString()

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

// What the laptop saved meanwhile.
const fromLaptop = curry({
  title: 'Linsencurry vom Laptop',
  steps: ['Zwiebel würfeln.', 'Mit Linsen köcheln.', 'Abschmecken.'],
  updatedAt: LAPTOP_AT,
  serverSeq: 4,
})

// What another tab of this browser stored meanwhile: a change of v3,
// written after this editor opened.
const fromTab: RecipeDraft = {
  id: 'r1',
  baseSeq: 3,
  content: { ...contentOf(curry()), title: 'Linsencurry aus dem anderen Tab' },
  editor: null,
  createdAt: new Date(2026, 11, 9, 19, 1).toISOString(),
  updatedAt: new Date(2026, 11, 9, 19, 1).toISOString(),
}

function summary(r: Recipe): RecipeSummary {
  return {
    id: r.id,
    serverSeq: r.serverSeq,
    relations: ['mine'],
    author: r.author,
    visibility: r.visibility,
    title: r.title,
    servings: r.servings,
    durationMinutes: r.durationMinutes,
    course: r.course,
    diets: r.diets,
    difficulty: r.difficulty,
    seasons: r.seasons,
    cuisine: r.cuisine,
    ingredientNames: r.ingredients.map((i) => i.name),
    saved: r.saved,
    savedAt: null,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    image: r.image,
    imageSeq: r.imageSeq,
  }
}

let fake: FakeStoresContext

beforeEach(() => {
  // The clock stands still at NOW for the whole file, so no test sees
  // "today" turn into "yesterday" at midnight (#394).
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  Object.assign(URL, { createObjectURL: () => 'blob:1', revokeObjectURL: () => {} })
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([])
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const STUB = { template: '<p />' }
const toasts = () => useToastsStore(fake.pinia).toasts
const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim()
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const header = () => document.querySelector<HTMLButtonElement>('header.bar .action')!
const status = () => textOf(document.querySelector('header.bar .status'))
const stored = () => fake.stores.recipes.draft('r1')
const stepText = () => document.querySelector<HTMLTextAreaElement>('.step textarea.text')!
const lineField = () => document.querySelector<HTMLInputElement>('input.line')!
const saveButton = () => document.querySelector<HTMLButtonElement>('.footer .save')!
const pasteText = () => document.querySelector<HTMLTextAreaElement>('dialog[open] textarea')!

async function typeInto(input: HTMLInputElement | HTMLTextAreaElement, text: string) {
  input.value = text
  input.dispatchEvent(new Event('input'))
  await flushPromises()
}

const photo = () => ({
  width: 1600,
  height: 1200,
  large: new Uint8Array([1]).buffer,
  preview: new Uint8Array([2]).buffer,
})

/** The keyboard begins a word in `field`, which shows `text` with it. */
function startWord(field: HTMLTextAreaElement, text: string) {
  field.focus()
  field.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }))
  field.value = text
  field.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true }))
}

function endWord(field: EventTarget) {
  field.dispatchEvent(new CompositionEvent('compositionend', { bubbles: true }))
}

const endOnBlur = (event: FocusEvent) => endWord(event.target!)

/** The editor looks again a task after the word is over. */
async function aTaskLater() {
  await new Promise((resolve) => setTimeout(resolve))
  await flushPromises()
}

function byText(text: string, root: ParentNode = document) {
  return [...root.querySelectorAll<HTMLButtonElement>('button')].find((b) => textOf(b) === text)
}

async function click(el: HTMLElement) {
  el.click()
  await flushPromises()
}

/** The editor of the saved recipe, opened with "Bearbeiten" on its read page. */
async function editing(history?: RouterHistory, recipe = curry(), locale: 'de' | 'en' = 'de') {
  fake.storage.readRecipes.mockResolvedValue([recipe])
  fake.storage.readRecipeDrafts.mockResolvedValue([])
  fake.services.recipes.get.mockResolvedValue(recipe)
  const routes = [
    { path: '/', name: 'home', component: STUB },
    { path: '/groups/:groupId', name: 'group', component: STUB },
    { path: '/recipes', name: 'recipes', component: STUB },
    { path: '/recipes/:id', name: 'recipe', component: STUB },
    { path: '/recipes/:id/edit', name: 'recipe-edit', component: RecipeEditorView, props: true },
  ]
  const router = createTestRouter(routes, history)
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

/** A sync that brings the version `next` (e.g. back from the background). */
async function syncBrings(next: Recipe) {
  fake.services.recipes.collection.mockResolvedValueOnce([summary(next)])
  fake.services.recipes.getMany.mockResolvedValueOnce([next])
  await fake.stores.recipes.sync()
  await flushPromises()
}

/** A sync after the recipe was deleted on the other device. */
async function syncDeleted() {
  fake.services.recipes.collection.mockResolvedValueOnce([])
  await fake.stores.recipes.sync()
  await flushPromises()
}

/** The steps, at step `n`. */
async function atStep(n: number) {
  await click(byText('Schritte')!)
  if (n > 1) {
    await click(
      document.querySelector<HTMLButtonElement>(`button[aria-label="Schritt ${n} öffnen"]`)!,
    )
  }
}

/** Changes the recipe: 30 minutes into the duration field of the overview. */
async function change() {
  await typeInto(document.querySelector<HTMLInputElement>('.duration input')!, '30')
}

/** X on the overview. */
async function close() {
  await click(header())
}

describe('RecipeEditor, saved on another device while it is open (#401)', () => {
  describe('nothing changed here', () => {
    it('follows the newer version quietly, at the same view', async () => {
      const { wrapper } = await editing()
      await atStep(2)
      expect(stepText().value).toBe('Köcheln lassen.')

      await syncBrings(fromLaptop)

      expect(wrapper.get('.step h2').text()).toBe('Schritt 2')
      expect(stepText().value).toBe('Mit Linsen köcheln.')
      expect(status()).toBe('Fassung von 18:42 geladen')
      expect(toasts()).toEqual([])
      expect(dialog()).toBeNull()
      expect(stored()?.baseSeq).toBe(4)
    })

    it('then leaves without a question and keeps no draft', async () => {
      const { router } = await editing()
      await syncBrings(fromLaptop)
      expect(textOf(document.querySelector('.end h2'))).toBe('Linsencurry vom Laptop')

      await close()
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      expect(dialog()).toBeNull()
      expect(stored()).toBeNull()
      expect(fake.storage.removeRecipeDraft).toHaveBeenLastCalledWith(ME, 'r1')
    })

    it('opens at the overview when the step it was at is gone', async () => {
      const { wrapper } = await editing()
      await atStep(2)
      expect(wrapper.find('.end').exists()).toBe(false)
      stepText().focus()

      const oneStep = curry({
        steps: ['Alles in einen Topf.'],
        ingredients: [ing('Linsen', 1)],
        serverSeq: 4,
      })
      await syncBrings(oneStep)

      expect(status()).toBe('Fassung von 18:20 geladen')
      expect(wrapper.find('.end').exists()).toBe(true)
      expect(textOf(document.querySelector('.end h2'))).toBe('Linsencurry')
      // The step it was in is gone: the focus goes to the top.
      expect(document.activeElement).toBe(document.querySelector('.end h2'))
    })

    it('keeps the focus outside the editor where it is', async () => {
      await editing()
      const outside = document.createElement('button')
      document.body.append(outside)
      outside.focus()

      await syncBrings(fromLaptop)

      expect(status()).toBe('Fassung von 18:42 geladen')
      expect(document.activeElement).toBe(outside)
    })

    it('keeps the focus at the top of the overview if it was there', async () => {
      await editing()
      header().focus()

      await syncBrings(fromLaptop)

      expect(document.activeElement).toBe(document.querySelector('.end h2'))
    })

    it('keeps the focus in the ingredient field of the step it was at', async () => {
      await editing()
      await atStep(2)
      lineField().focus()

      await syncBrings(fromLaptop)

      expect(stepText().value).toBe('Mit Linsen köcheln.')
      expect(document.activeElement).toBe(lineField())
    })

    it('keeps the focus at the top of the step, out of its text', async () => {
      await editing()
      await atStep(2)
      header().focus()

      await syncBrings(fromLaptop)

      expect(stepText().value).toBe('Mit Linsen köcheln.')
      expect(document.activeElement).not.toBe(stepText())
      expect(document.querySelector('header.bar')!.contains(document.activeElement)).toBe(true)
    })
  })

  describe('a sheet open here', () => {
    it('waits while it is open, keeps its text, and follows once it closes', async () => {
      await editing()
      await atStep(1)
      await click(byText('Mehrere Zeilen einfügen')!)
      await typeInto(pasteText(), '1 Zwiebel\n2 Möhren')

      await syncBrings(fromLaptop)

      expect(pasteText().value).toBe('1 Zwiebel\n2 Möhren')
      expect(stepText().value).toBe('Zwiebel schneiden.')

      dialog()!.close()
      await flushPromises()

      expect(dialog()).toBeNull()
      expect(stepText().value).toBe('Zwiebel würfeln.')
      expect(status()).toBe('Fassung von 18:42 geladen')
      expect(stored()?.baseSeq).toBe(4)
    })

    it('keeps the sheet to delete the recipe open, with the focus in it', async () => {
      await editing()
      await click(byText('Rezept löschen')!)
      const sheet = dialog()!
      const confirm = sheet.querySelector<HTMLButtonElement>('.confirm')!
      confirm.focus()

      await syncBrings(fromLaptop)

      expect(dialog()).toBe(sheet)
      expect(document.activeElement).toBe(confirm)
      expect(textOf(document.querySelector('.end h2'))).toBe('Linsencurry')
    })

    it('does not follow when it closes on a change', async () => {
      await editing()
      const startEdit = vi.spyOn(fake.stores.recipes, 'startEdit')
      await atStep(1)
      await click(byText('Mehrere Zeilen einfügen')!)
      await syncBrings(fromLaptop)
      await typeInto(stepText(), 'Zwiebel fein schneiden.')

      dialog()!.close()
      await flushPromises()

      expect(stepText().value).toBe('Zwiebel fein schneiden.')
      expect(startEdit).not.toHaveBeenCalled()
    })

    it('does not follow on closing a sheet opened after the version came', async () => {
      await editing()
      await atStep(1)
      await typeInto(stepText(), 'Zwiebel fein schneiden.')
      await syncBrings(fromLaptop)
      await typeInto(stepText(), 'Zwiebel schneiden.')
      const startEdit = vi.spyOn(fake.stores.recipes, 'startEdit')

      await click(byText('Mehrere Zeilen einfügen')!)
      dialog()!.close()
      await flushPromises()

      expect(stepText().value).toBe('Zwiebel schneiden.')
      expect(startEdit).not.toHaveBeenCalled()
    })
  })

  describe('another tab stored a newer change of it', () => {
    it('stays, and the change stays on the device', async () => {
      await editing()
      const startEdit = vi.spyOn(fake.stores.recipes, 'startEdit')
      fake.storage.readRecipeDrafts.mockResolvedValue([fromTab])

      await syncBrings(fromLaptop)

      expect(fake.storage.removeRecipeDraft).not.toHaveBeenCalled()
      expect(startEdit).not.toHaveBeenCalled()
      expect(textOf(document.querySelector('.end h2'))).toBe('Linsencurry')
      expect(document.querySelector('header.bar')!.closest('[inert]')).toBeNull()
    })

    it('leaves without a question and keeps that change on the device', async () => {
      const { router } = await editing()
      fake.storage.readRecipeDrafts.mockResolvedValue([fromTab])

      await close()
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))
      await flushPromises()

      expect(dialog()).toBeNull()
      expect(fake.storage.removeRecipeDraft).not.toHaveBeenCalled()
    })
  })

  describe('a change here', () => {
    it('stays, asks when leaving and leads to the conflict sheet on saving', async () => {
      const { router } = await editing()
      await change()

      await syncBrings(fromLaptop)

      expect(textOf(document.querySelector('.end h2'))).toBe('Linsencurry')
      expect(status()).toBe('Änderungen noch nicht gespeichert')

      await close()
      expect(stored()?.baseSeq).toBe(3)
      expect(stored()?.content.durationMinutes).toBe(30)
      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Änderungen nicht gespeichert')

      fake.services.recipes.replace.mockRejectedValue(new ApiError('RECIPE_OUTDATED'))
      fake.services.recipes.get.mockResolvedValue(fromLaptop)
      await click(byText('Speichern und schließen')!)

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Anderswo geändert')
      expect(fake.services.recipes.replace.mock.calls[0]![1]).toBe(3)
    })

    it('stays when a keystroke still waits to be stored', async () => {
      await editing()
      // Timeouts too, with the clock back at NOW (a new install resets it).
      vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
      vi.setSystemTime(NOW)
      await atStep(1)
      await typeInto(stepText(), 'Zwiebel fein schneiden.')

      await syncBrings(fromLaptop)

      expect(stepText().value).toBe('Zwiebel fein schneiden.')
      expect(stored()?.content.steps?.[0]).toBe('Zwiebel schneiden.')
      vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS)
      expect(stored()?.content.steps?.[0]).toBe('Zwiebel fein schneiden.')
      expect(stored()?.baseSeq).toBe(3)
    })

    it('stays with a line typed into the ingredient field', async () => {
      await editing()
      await atStep(1)
      await typeInto(lineField(), '2 Zwiebel')

      await syncBrings(fromLaptop)

      expect(lineField().value).toBe('2 Zwiebel')
      expect(stepText().value).toBe('Zwiebel schneiden.')
      expect(status()).toBe('Änderungen noch nicht gespeichert')
    })

    it('stays while a correction runs in the ingredient field', async () => {
      await editing()
      await atStep(1)
      await click(document.querySelector<HTMLButtonElement>('.ingredients .edit')!)
      await typeInto(lineField(), '2 Zwiebel')

      await syncBrings(fromLaptop)

      expect(lineField().value).toBe('2 Zwiebel')
      expect(stepText().value).toBe('Zwiebel schneiden.')
      expect(status()).toBe('Änderungen noch nicht gespeichert')
    })
  })

  // A changed image is no changed word: the text of the other device and the
  // image from here go together.
  describe('only the image changed here', () => {
    const imageHere = () => fake.stores.recipes.draftImage('r1').files
    const choosePhoto = () => fake.stores.recipes.chooseImage('r1', photo())

    beforeEach(() => {
      fake.services.recipes.putImage.mockImplementation(async (_, { meta }) => ({
        image: { ...meta, width: 1600, height: 1200 },
        imageSeq: 9,
      }))
    })

    it('follows the newer version with the photo, and saves it without a question', async () => {
      const { router } = await editing()
      await atStep(2)
      choosePhoto()

      await syncBrings(fromLaptop)

      expect(stepText().value).toBe('Mit Linsen köcheln.')
      expect(status()).toBe('Fassung von 18:42 geladen')
      expect(imageHere()).not.toBeNull()
      expect(stored()).toMatchObject({ baseSeq: 4, content: { title: 'Linsencurry vom Laptop' } })
      expect(dialog()).toBeNull()

      fake.services.recipes.get.mockResolvedValue(fromLaptop)
      await click(header())
      await click(saveButton())
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      expect(fake.services.recipes.replace).not.toHaveBeenCalled()
      expect(fake.services.recipes.putImage).toHaveBeenCalledOnce()
      expect(fake.stores.recipes.get('r1')?.title).toBe('Linsencurry vom Laptop')
      expect(stored()).toBeNull()
      // The editor showed that text before it was saved.
      expect(toasts().map((t) => t.detail)).toEqual(['Nur du siehst es.'])
    })

    it('still asks before the photo is lost when leaving', async () => {
      const { router } = await editing()
      choosePhoto()
      await syncBrings(fromLaptop)

      await close()

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Änderungen nicht gespeichert')
    })

    it('saves without a question if it learns of the newer version only then', async () => {
      const { router } = await editing()
      choosePhoto()
      fake.services.recipes.get.mockResolvedValue(fromLaptop)

      await click(saveButton())
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      expect(dialog()).toBeNull()
      expect(fake.services.recipes.replace).not.toHaveBeenCalled()
      expect(fake.stores.recipes.get('r1')?.title).toBe('Linsencurry vom Laptop')
      expect(toasts()).toMatchObject([
        {
          text: 'Linsencurry vom Laptop gespeichert',
          detail: 'Mit dem Text von 18:42. Nur du siehst es.',
        },
      ])
    })

    it.each([
      ['de', 'Mit dem Text von gestern, 18:42. Sichtbar für deine Haushalte.'],
      ['en', 'With the text from yesterday, 06:42 PM. Visible to your households.'],
    ] as const)('says the day of a text that is not from today (%s)', async (locale, detail) => {
      fake.services.groups.list.mockResolvedValue([makeGroup()])
      const { router } = await editing(undefined, curry(), locale)
      choosePhoto()
      const updatedAt = new Date(2026, 11, 8, 18, 42).toISOString()
      fake.services.recipes.get.mockResolvedValue({ ...fromLaptop, updatedAt })

      await click(saveButton())
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      expect(toasts().map((t) => t.detail)).toEqual([detail])
    })

    it('says nothing of the text if nobody changed it', async () => {
      const { router } = await editing()
      choosePhoto()

      await click(saveButton())
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      expect(toasts().map((t) => t.detail)).toEqual(['Nur du siehst es.'])
    })

    it('stays with a changed word, and asks on saving', async () => {
      await editing()
      choosePhoto()
      await change()
      await syncBrings(fromLaptop)
      expect(textOf(document.querySelector('.end h2'))).toBe('Linsencurry')
      expect(status()).toBe('Änderungen noch nicht gespeichert')

      fake.services.recipes.replace.mockRejectedValue(new ApiError('RECIPE_OUTDATED'))
      fake.services.recipes.get.mockResolvedValue(fromLaptop)
      await click(saveButton())

      expect(textOf(dialog()?.querySelector('h2'))).toBe('Anderswo geändert')
      expect(imageHere()).not.toBeNull()
    })

    it('saves both if the word was taken back after the version came', async () => {
      const { router } = await editing()
      choosePhoto()
      await atStep(1)
      await typeInto(stepText(), 'Zwiebel fein schneiden.')
      await syncBrings(fromLaptop)
      await typeInto(stepText(), 'Zwiebel schneiden.')
      expect(stepText().value).toBe('Zwiebel schneiden.')

      fake.services.recipes.get.mockResolvedValue(fromLaptop)
      await click(header())
      await click(saveButton())
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      expect(fake.services.recipes.replace).not.toHaveBeenCalled()
      expect(fake.stores.recipes.get('r1')?.title).toBe('Linsencurry vom Laptop')
    })

    it('says so once another photo is chosen after it followed', async () => {
      await editing()
      choosePhoto()
      await syncBrings(fromLaptop)
      expect(status()).toBe('Fassung von 18:42 geladen')

      choosePhoto()
      await flushPromises()

      expect(status()).toBe('Änderungen noch nicht gespeichert')
    })

    // E.g. another tab chose one: the draft stays after the save, and the
    // editor, still with the old text, asks before it goes.
    it('does not put the old text back if a photo is left after saving', async () => {
      const { router } = await editing()
      choosePhoto()
      const answer = deferred<Recipe>()
      fake.services.recipes.get.mockReturnValueOnce(answer.promise)
      await click(saveButton())
      choosePhoto()
      answer.resolve(fromLaptop)
      await vi.waitFor(() =>
        expect(textOf(dialog()?.querySelector('h2'))).toBe('Änderungen nicht gespeichert'),
      )
      expect(textOf(document.querySelector('.end h2'))).toBe('Linsencurry')

      fake.services.recipes.get.mockResolvedValue(fromLaptop)
      await click(byText('Speichern und schließen')!)
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      expect(fake.services.recipes.replace).not.toHaveBeenCalled()
      expect(fake.stores.recipes.get('r1')?.title).toBe('Linsencurry vom Laptop')
      expect(fake.services.recipes.putImage).toHaveBeenCalledOnce()
      expect(stored()).toBeNull()
    })

    it.each(['timeout', 'action'] as const)(
      'waits with "Rückgängig" for a removed image, and follows after it (%s)',
      async (end) => {
        const image = makeRecipeImage({ id: 'i1' })
        await editing(undefined, curry({ image, imageSeq: 5 }))
        await click(document.querySelector<HTMLButtonElement>('.editor-picture button')!)
        await click(dialog()!.querySelector<HTMLButtonElement>('.action--danger')!)

        await syncBrings({ ...fromLaptop, image, imageSeq: 5 })

        expect(toasts().map((t) => t.text)).toEqual(['Bild entfernt'])
        expect(textOf(document.querySelector('.end h2'))).toBe('Linsencurry')

        const store = useToastsStore(fake.pinia)
        if (end === 'action') store.runAction(toasts()[0]!.id)
        else store.close(toasts()[0]!.id)
        await flushPromises()

        expect(textOf(document.querySelector('.end h2'))).toBe('Linsencurry vom Laptop')
        expect(stored()?.baseSeq).toBe(4)
        expect(fake.stores.recipes.draftImage('r1').image?.id).toBe(
          end === 'action' ? 'i1' : undefined,
        )
      },
    )

    it('keeps the draft on the newer version, and asks once, when leaving meanwhile', async () => {
      const { router } = await editing(createWebHistory())
      choosePhoto()
      await close()
      await vi.waitFor(() => expect(dialog()).not.toBeNull())
      await syncBrings(fromLaptop)
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Änderungen nicht gespeichert')

      // In a browser, going back can take longer than following.
      const go = window.history.go.bind(window.history)
      vi.spyOn(window.history, 'go').mockImplementation((n) => void setTimeout(() => go(n), 20))
      await click(dialog()!.querySelector<HTMLButtonElement>('.keep')!)
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))
      await flushPromises()

      expect(dialog()).toBeNull()
      expect(stored()).toMatchObject({ baseSeq: 4, content: { title: 'Linsencurry vom Laptop' } })
      expect(imageHere()).not.toBeNull()
    })
  })

  // A phone's keyboard puts every word together first (a composition):
  // v-model, and so the draft, only gets it at the end.
  describe.each([true, false])('while a word is put together (photo: %s)', (withPhoto) => {
    async function composing(text: string) {
      await editing()
      if (withPhoto) fake.stores.recipes.chooseImage('r1', photo())
      await atStep(1)
      startWord(stepText(), text)
    }

    it('waits, and keeps the word', async () => {
      await composing('Zwiebel fein schneiden.')
      const field = stepText()

      await syncBrings(fromLaptop)

      expect(stepText()).toBe(field)
      expect(document.activeElement).toBe(field)
      expect(field.closest('[inert]')).toBeNull()

      endWord(field)
      await aTaskLater()

      expect(stepText()).toBe(field)
      expect(field.value).toBe('Zwiebel fein schneiden.')
      field.blur()
      expect(stored()).toMatchObject({
        baseSeq: 3,
        content: { title: 'Linsencurry', steps: ['Zwiebel fein schneiden.', 'Köcheln lassen.'] },
      })
    })

    it.each<[string, (field: HTMLElement) => void]>([
      ['the word ends', (field) => endWord(field)],
      // Some keyboards never say that the word is over.
      ['only the focus goes', (field) => field.blur()],
    ])('follows once %s with nothing changed', async (_, end) => {
      await composing('Zwiebel schneiden.')
      await syncBrings(fromLaptop)
      expect(stepText().value).toBe('Zwiebel schneiden.')

      end(stepText())
      await aTaskLater()

      expect(stepText().value).toBe('Zwiebel würfeln.')
      expect(stored()?.baseSeq).toBe(4)
    })

    it('waits in the background too, where the field keeps the focus', async () => {
      await composing('Zwiebel fein schneiden.')
      const field = stepText()
      // What the window says when it loses the focus.
      field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      await aTaskLater()

      await syncBrings(fromLaptop)

      expect(stepText()).toBe(field)
    })

    it.each(['begins', 'arrives'])('stays if one %s while it reads the device', async (how) => {
      await editing()
      if (withPhoto) fake.stores.recipes.chooseImage('r1', photo())
      await atStep(1)
      const field = stepText()
      field.focus()
      const device = deferred<RecipeDraft[] | null>()
      fake.storage.readRecipeDrafts
        .mockResolvedValueOnce([]) // sync()
        .mockReturnValueOnce(device.promise)
      await syncBrings(fromLaptop)
      expect(fake.storage.readRecipeDrafts.mock.results.at(-1)?.value).toBe(device.promise)

      if (how === 'begins') startWord(field, 'Zwiebel fein schneiden.')
      else await typeInto(field, 'Zwiebel fein schneiden.')
      device.resolve([])
      await flushPromises()

      // Neither the text nor the focus, and with it the keyboard, is gone.
      expect(stepText()).toBe(field)
      expect(document.activeElement).toBe(field)
      if (how === 'begins') endWord(field)
      await aTaskLater()
      field.blur()
      expect(stored()).toMatchObject({
        baseSeq: 3,
        content: { title: 'Linsencurry', steps: ['Zwiebel fein schneiden.', 'Köcheln lassen.'] },
      })
    })
  })

  // Safari leaves the focus in the field when a button is tapped, and going
  // back leaves it there everywhere: the word is not over yet.
  describe('a word not over yet', () => {
    beforeEach(() => {
      // As a browser does when the field loses the focus.
      document.addEventListener('focusout', endOnBlur)
    })
    afterEach(() => document.removeEventListener('focusout', endOnBlur))

    it('is asked about when leaving', async () => {
      const { router } = await editing()
      await atStep(1)
      startWord(stepText(), 'Zwiebel fein schneiden.')

      router.back()
      await vi.waitFor(() =>
        expect(textOf(dialog()?.querySelector('h2'))).toBe('Änderungen nicht gespeichert'),
      )

      expect(stored()?.content.steps?.[0]).toBe('Zwiebel fein schneiden.')
    })

    it('is saved with "Speichern"', async () => {
      stubMatchMedia(true)
      await editing()
      startWord(stepText(), 'Zwiebel fein schneiden.')

      await click(byText('Speichern')!)

      const sent = fake.services.recipes.replace.mock.calls[0]![2]
      expect(sent.steps?.[0]).toBe('Zwiebel fein schneiden.')
    })

    it('moves to the other layout when the window changes', async () => {
      const media = stubMatchMedia(true)
      await editing()
      const field = stepText()
      startWord(field, 'Zwiebel fein schneiden.')

      media.change(false)
      await flushPromises()

      expect(stepText()).not.toBe(field)
      expect(stepText().value).toBe('Zwiebel fein schneiden.')
      expect(document.activeElement).toBe(stepText())
    })
  })

  describe('saving here', () => {
    it('does not follow while it saves, nor with the conflict sheet open', async () => {
      await editing()
      const startEdit = vi.spyOn(fake.stores.recipes, 'startEdit')
      const answer = deferred<Recipe>()
      fake.services.recipes.replace.mockReturnValueOnce(answer.promise)
      await click(saveButton())

      await syncBrings(fromLaptop)
      expect(textOf(document.querySelector('.end h2'))).toBe('Linsencurry')

      fake.services.recipes.get.mockResolvedValue(fromLaptop)
      answer.reject(new ApiError('RECIPE_OUTDATED'))
      await flushPromises()
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Anderswo geändert')

      await syncBrings(curry({ title: 'Linsencurry vom Tablet', serverSeq: 5 }))

      expect(textOf(dialog()?.querySelector('h2'))).toBe('Anderswo geändert')
      expect(textOf(document.querySelector('.end h2'))).toBe('Linsencurry')
      expect(startEdit).not.toHaveBeenCalled()
      expect(toasts()).toEqual([])
    })

    it('does not follow its own save', async () => {
      const { router } = await editing()
      const startEdit = vi.spyOn(fake.stores.recipes, 'startEdit')
      fake.services.recipes.replace.mockResolvedValueOnce(curry({ serverSeq: 4 }))

      await click(saveButton())
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipe'))

      expect(startEdit).not.toHaveBeenCalled()
      expect(stored()).toBeNull()
    })
  })

  describe('deleted on the other device', () => {
    // What it says and offers then: RecipeEditorGone.spec.ts (#409).
    it('stays open, and leaves to the list without a question', async () => {
      const { router } = await editing()

      await syncDeleted()

      expect(fake.stores.recipes.get('r1')).toBeNull()
      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(status()).toBe('Anderswo gelöscht')
      expect(byText('Rezept löschen')).toBeUndefined()
      expect(stored()).not.toBeNull()

      await close()
      await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipes'))

      expect(dialog()).toBeNull()
      expect(stored()).toBeNull()
    })

    it('keeps a change, and asks when leaving', async () => {
      const { router } = await editing()
      await change()

      await syncDeleted()

      expect(status()).toBe('Anderswo gelöscht')
      await close()
      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Änderungen nicht gespeichert')
    })

    it('leads to the sheet for a deleted recipe on saving, if it did not know yet', async () => {
      const { router } = await editing()
      fake.services.recipes.replace.mockRejectedValueOnce(new ApiError('RECIPE_NOT_FOUND', 404))

      await click(saveButton())

      expect(router.currentRoute.value.name).toBe('recipe-edit')
      expect(textOf(dialog()?.querySelector('h2'))).toBe('Rezept wurde gelöscht')
    })
  })
})
