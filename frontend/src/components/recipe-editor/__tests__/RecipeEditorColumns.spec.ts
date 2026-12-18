import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { RouterView } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { normalizeRecipeContent } from '@/services/recipeContent'
import { useToastsStore } from '@/stores/toasts'
import { makeGroup, makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeContent } from '@/types/api'
import RecipeEditorView from '@/views/RecipeEditorView.vue'

import { EDITOR_COLUMNS_QUERY } from '../editorLayout'
import { ing, storedDraft } from './editorHarness'

// The recipe editor in two columns from 80rem on (PR 6 of the editor plan,
// #285, designs "rezepte-weg3b-d6", "d7"): the same draft as the views of
// the phone, with "Abbrechen" and "Speichern" in a head with breadcrumbs.
// Through the page (RecipeEditorView), so swapping the editor after a
// conflict works as in the app.

const ME = 'u1'
const STEPS = { v: 1, screen: 'steps', active: 0, line: '' }
const CURRY: Partial<RecipeContent> = {
  title: 'Linsencurry',
  steps: ['Zwiebel schneiden.', 'Köcheln lassen.'],
  ingredients: [ing('Zwiebel', 1, { quantity: 1 }), ing('Linsen', 2)],
}

let fake: FakeStoresContext
/** The width of the window in rem; matchMedia answers min-width queries by it. */
let widthRem = 90
let mediaListeners: { query: string; listener: (e: { matches: boolean }) => void }[] = []

const matchesWidth = (query: string) => {
  const min = /min-width:\s*([\d.]+)rem/.exec(query)
  return min ? widthRem >= Number(min[1]) : false
}

beforeEach(() => {
  widthRem = 90
  mediaListeners = []
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: matchesWidth(query),
      addEventListener: (_: string, listener: (e: { matches: boolean }) => void) =>
        mediaListeners.push({ query, listener }),
      removeEventListener: (_: string, listener: (e: { matches: boolean }) => void) => {
        mediaListeners = mediaListeners.filter((l) => l.listener !== listener)
      },
    })),
  )
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  fake = createFakeStores({ userId: ME })
  fake.services.auth.getMe.mockResolvedValue(makeUser({ id: ME, features: { recipes: true } }))
  fake.services.groups.list.mockResolvedValue([makeGroup({ id: 'g1', name: 'WG Kaiserstraße' })])
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const STUB = { template: '<p />' }
const toasts = () => useToastsStore(fake.pinia).toasts
const textOf = (el: Element | null | undefined) => el?.textContent?.replace(/\s+/g, ' ').trim()
const dialog = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const head = () => document.querySelector<HTMLElement>('.columns-page > header')!
const crumbs = () => head().querySelector('nav')!
const saveButton = () => head().querySelector<HTMLButtonElement>('.save')!
const cancelButton = () => head().querySelector<HTMLButtonElement>('.cancel')!
const stepHeading = () => textOf(document.querySelector('.step h2'))
const missingRows = () => [...document.querySelectorAll('.missing li')].map(textOf)
const sent = () => fake.services.recipes.create.mock.calls[0]?.[0]

function byText(text: string) {
  return [...document.querySelectorAll<HTMLButtonElement>('button')].find(
    (b) => textOf(b) === text,
  )!
}

async function click(el: HTMLElement) {
  el.click()
  await flushPromises()
}

async function typeInto(selector: string, text: string) {
  const input = document.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!
  input.value = text
  input.dispatchEvent(new Event('input'))
  await flushPromises()
}

async function resize(rem: number) {
  widthRem = rem
  for (const { query, listener } of mediaListeners) listener({ matches: matchesWidth(query) })
  await flushPromises()
}

async function goOffline() {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
  window.dispatchEvent(new Event('offline'))
  await flushPromises()
}

function routes() {
  return createTestRouter([
    { path: '/', name: 'home', component: STUB },
    { path: '/groups/:groupId', name: 'group', component: STUB },
    { path: '/groups/:groupId/lists/:listId', name: 'list', component: STUB },
    { path: '/recipes', name: 'recipes', component: STUB },
    { path: '/recipes/:id', name: 'recipe', component: STUB },
    { path: '/recipes/:id/edit', name: 'recipe-edit', component: RecipeEditorView, props: true },
  ])
}

async function mountAt(router: ReturnType<typeof routes>) {
  mount(defineComponent({ setup: () => () => h(RouterView) }), {
    global: { plugins: [createAppI18n(['de'], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
}

/** The page of a new recipe's draft at /recipes/:id/edit, opened from the list. */
async function writing(content: Partial<RecipeContent> = CURRY, editor: unknown = STEPS) {
  const draft = storedDraft(fake, content, editor)
  const router = routes()
  await router.push('/recipes')
  await router.push({ name: 'recipe-edit', params: { id: draft.id } })
  await mountAt(router)
  return { router, draft }
}

/** The page of a saved recipe's change, opened with "Bearbeiten" on its read page. */
async function editing(recipe: Recipe) {
  fake.storage.readRecipes.mockResolvedValue([recipe])
  fake.services.recipes.get.mockResolvedValue(recipe)
  const router = routes()
  await router.push('/recipes')
  await router.push(`/recipes/${recipe.id}`)
  await router.push(`/recipes/${recipe.id}/edit`)
  await mountAt(router)
  return { router }
}

function curry(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({
    id: 'r1',
    author: { id: ME, displayName: 'Lena', avatarUrl: null },
    title: 'Linsencurry',
    steps: ['Zwiebel schneiden.', 'Köcheln lassen.'],
    ingredients: [ing('Zwiebel', 1, { quantity: 1 }), ing('Linsen', 2)],
    createdAt: '2026-01-02T10:00:00Z',
    updatedAt: new Date(new Date().setHours(18, 20, 0, 0)).toISOString(),
    serverSeq: 3,
    ...overrides,
  })
}

/** The server takes what it is sent, as a new recipe. */
function serverTakes() {
  fake.services.recipes.create.mockImplementation(async ({ id, recipe }) =>
    makeRecipe({ ...(normalizeRecipeContent(recipe) as Partial<Recipe>), id: id! }),
  )
}

describe('RecipeEditor in two columns', () => {
  it('shows the steps left, the slip and what is optional right, under a head', async () => {
    await writing()

    expect(EDITOR_COLUMNS_QUERY).toBe('(min-width: 80rem)')
    expect(document.querySelector('header.bar')).toBeNull()
    expect(document.querySelector('.footer')).toBeNull()
    const link = crumbs().querySelector('a')!
    expect([textOf(link), link.getAttribute('href')]).toEqual(['Rezepte', '/recipes'])
    expect(textOf(crumbs().querySelector('h1'))).toBe('Neues Rezept')
    expect(textOf(head().querySelector('.status'))).toMatch(/^Entwurf gesichert · /)
    expect([textOf(cancelButton()), textOf(saveButton())]).toEqual(['Abbrechen', 'Speichern'])
    // The name stays open with the servings next to it, the open step below.
    expect(document.querySelector<HTMLInputElement>('input.title')!.value).toBe('Linsencurry')
    expect(textOf(document.querySelector('.card--wide .servings'))).toContain('Portionen')
    expect(stepHeading()).toBe('Schritt 1')
    const aside = textOf(document.querySelector('aside'))
    for (const part of ['Dein Zutaten-Zettel', 'Dauer', 'Einordnen', 'Wer sieht es?']) {
      expect(aside).toContain(part)
    }
    expect(aside).toContain('Dauer und Einordnen sind freiwillig.')
  })

  it('names the saved recipe in the head of a change and deletes it from the side', async () => {
    await editing(curry())

    expect(textOf(crumbs().querySelector('h1'))).toBe('Linsencurry')
    expect(textOf(head().querySelector('.status'))).toBe('Zuletzt gespeichert heute, 18:20')
    expect(stepHeading()).toBe('Schritt 1')
    expect(byText('Neuer Schritt am Ende')).toBeDefined()
    expect(textOf(document.querySelector('aside'))).toContain(
      'Speichern ändert es für alle, die es sehen.',
    )

    await click(byText('Rezept löschen'))

    expect(textOf(dialog()?.querySelector('h2'))).toBe('„Linsencurry“ löschen?')
  })

  it('switches at 80rem to the views of the phone and back, with all that was written', async () => {
    await writing()
    await typeInto('input.line', '2 Möhren')

    await resize(60)

    expect(document.querySelector('.columns-page')).toBeNull()
    expect(textOf(document.querySelector('header.bar h1'))).toBe('Neues Rezept')
    // Folded with two steps, as on the phone.
    expect(textOf(document.querySelector('.folded-title'))).toBe('Linsencurry')
    expect(document.querySelector<HTMLInputElement>('input.line')!.value).toBe('2 Möhren')

    await resize(90)

    expect(document.querySelector('header.bar')).toBeNull()
    expect(textOf(crumbs().querySelector('h1'))).toBe('Neues Rezept')
    expect(document.querySelector<HTMLInputElement>('input.line')!.value).toBe('2 Möhren')
  })

  it('shows both layouts the step and the end where the phone left them', async () => {
    // Left at the end on the phone: the columns show it next to the steps.
    await writing(CURRY, { ...STEPS, screen: 'end', active: 0 })

    expect(stepHeading()).toBe('Schritt 1')
    expect(textOf(document.querySelector('aside'))).toContain('Dein Zutaten-Zettel')

    await resize(60)

    expect(textOf(document.querySelector('header.bar h1'))).toBe('Zum Schluss')
  })
})

describe('RecipeEditor in two columns, saving', () => {
  it('says what is missing above the name and sends nothing', async () => {
    const saveDraft = vi.spyOn(fake.stores.recipes, 'saveDraft')
    await writing({ steps: [''] })

    await click(saveButton())

    expect(missingRows()).toEqual([
      'Ein Name für das Rezept: Eintragen',
      'Mindestens eine Zutat: Zu Schritt 1',
    ])
    expect(document.activeElement?.textContent).toContain('Zum Speichern fehlt noch etwas')
    expect(textOf(document.querySelector('aside .hint'))).toBe('Es fehlt noch etwas, siehe oben.')
    expect(saveDraft).not.toHaveBeenCalled()
  })

  it('jumps from the card to the name, with the error at the field', async () => {
    await writing({ steps: ['A'], ingredients: [ing('Salz', 1)] })
    await click(saveButton())

    await click(byText('Ein Name für das Rezept: Eintragen'))

    const field = document.querySelector<HTMLInputElement>('input.title')!
    expect(document.activeElement).toBe(field)
    expect(field.getAttribute('aria-invalid')).toBe('true')
  })

  it('jumps from the card to step 1 and into its field for an ingredient', async () => {
    await writing(
      { title: 'Tee', steps: ['Wasser kochen.', 'Ziehen lassen.'] },
      {
        ...STEPS,
        active: 1,
      },
    )
    await click(saveButton())

    await click(byText('Mindestens eine Zutat: Zu Schritt 1'))

    expect(stepHeading()).toBe('Schritt 1')
    expect(document.activeElement).toBe(document.querySelector('input.line'))
  })

  it('jumps from the card to a step without a text', async () => {
    await writing({
      title: 'Tee',
      steps: ['Wasser kochen.', ''],
      ingredients: [ing('Wasser', 1), ing('Minze', 2)],
    })
    await click(saveButton())

    await click(byText('Schritt 2 braucht noch einen Text: Zu Schritt 2'))

    expect(stepHeading()).toBe('Schritt 2')
    expect(document.activeElement).toBe(document.querySelector('textarea.text'))
  })

  it('saves as the bar of the phone does: read page and toast', async () => {
    const { router, draft } = await writing()
    serverTakes()

    await click(saveButton())

    expect(sent()?.recipe.title).toBe('Linsencurry')
    expect(router.currentRoute.value.fullPath).toBe(`/recipes/${draft.id}`)
    expect(toasts()).toMatchObject([{ kind: 'success', text: 'Linsencurry gespeichert' }])
  })

  it('takes a line typed into the ingredient field along, and stays at one it cannot read', async () => {
    const { router, draft } = await writing()
    serverTakes()

    await typeInto('input.line', 'Für den Teig:')
    await click(saveButton())

    expect(fake.services.recipes.create).not.toHaveBeenCalled()
    expect(document.activeElement).toBe(document.querySelector('input.line'))
    expect(textOf(document.querySelector('main'))).toContain('In dieser Zeile steht keine Zutat.')

    await typeInto('input.line', '200 g Feta')
    await click(saveButton())

    expect(sent()?.recipe.ingredients.map((i) => i.name)).toEqual(['Zwiebel', 'Feta', 'Linsen'])
    expect(router.currentRoute.value.fullPath).toBe(`/recipes/${draft.id}`)
  })

  it('locks saving offline and says so in the head', async () => {
    await writing()

    await goOffline()
    await click(saveButton())

    expect(saveButton().getAttribute('aria-disabled')).toBe('true')
    expect(textOf(head().querySelector('.status'))).toBe(
      'Offline · Entwurf bleibt auf diesem Gerät',
    )
    expect(textOf(document.querySelector('.offline'))).toContain('Du bist offline')
    expect(fake.services.recipes.create).not.toHaveBeenCalled()
  })

  it('locks all but "Speichern" while saving', async () => {
    await writing()
    let done = () => {}
    fake.services.recipes.create.mockImplementation(
      ({ id, recipe }) =>
        new Promise((resolve) => {
          done = () =>
            resolve(makeRecipe({ ...(normalizeRecipeContent(recipe) as Partial<Recipe>), id: id! }))
        }),
    )

    await click(saveButton())

    // jsdom does not enforce inert; the browser keeps taps and the focus out.
    expect(document.querySelector('main.content')!.hasAttribute('inert')).toBe(true)
    expect(crumbs().closest('[inert]')).not.toBeNull()
    expect(cancelButton().hasAttribute('inert')).toBe(true)
    expect(saveButton().closest('[inert]')).toBeNull()
    expect(saveButton().getAttribute('aria-busy')).toBe('true')

    done()
    await flushPromises()
  })
})

describe('RecipeEditor in two columns, leaving and going on', () => {
  it('leaves a new recipe without input without a question on "Abbrechen"', async () => {
    const { router, draft } = await writing({})

    await click(cancelButton())

    expect(router.currentRoute.value.name).toBe('recipes')
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
  })

  it('asks on "Abbrechen" and on the breadcrumb before a draft with input is left', async () => {
    const { router } = await writing()

    await click(cancelButton())
    expect(textOf(dialog()?.querySelector('h2'))).toBe('Noch nicht gespeichert')
    await click(byText('Weiterschreiben'))

    await click(crumbs().querySelector('a')!)
    expect(textOf(dialog()?.querySelector('h2'))).toBe('Noch nicht gespeichert')
    expect(router.currentRoute.value.name).toBe('recipe-edit')
  })

  it('adds a step at the end with "Nächster Schritt", but opens an empty last one', async () => {
    await writing()

    await click(byText('Nächster Schritt'))

    expect(stepHeading()).toBe('Schritt 3')
    expect(document.activeElement).toBe(document.querySelector('textarea.text'))
    await click(document.querySelectorAll<HTMLButtonElement>('.steps .row')[0]!)
    expect(stepHeading()).toBe('Schritt 1')

    await click(byText('Nächster Schritt'))

    expect(stepHeading()).toBe('Schritt 3')
    expect(document.querySelectorAll('.steps > li')).toHaveLength(3)
  })

  it('takes the focus at its heading after reloading the other version', async () => {
    const { draft } = await writing()
    fake.services.recipes.create.mockResolvedValue(
      curry({ id: draft.id, title: 'Linsencurry vom Handy', serverSeq: 7 }),
    )
    await click(saveButton())

    await click(
      [...document.querySelectorAll<HTMLButtonElement>('dialog[open] .choice')].find((b) =>
        textOf(b)?.startsWith('Verwerfen und neu laden'),
      )!,
    )

    expect(document.activeElement).toBe(crumbs().querySelector('h1'))
    expect(document.querySelector<HTMLInputElement>('input.title')!.value).toBe(
      'Linsencurry vom Handy',
    )
  })

  it('takes the focus at "Speichern" while it saves a recipe deleted elsewhere as new', async () => {
    const { router, draft } = await writing()
    vi.spyOn(fake.stores.recipes, 'saveDraft').mockResolvedValueOnce({ kind: 'gone' })
    await click(saveButton())
    fake.services.recipes.create.mockRejectedValue(new ApiError('NETWORK'))

    await click(
      [...document.querySelectorAll<HTMLButtonElement>('dialog[open] .choice')].find((b) =>
        textOf(b)?.startsWith('Als neues Rezept speichern'),
      )!,
    )

    expect(router.currentRoute.value.params.id).not.toBe(draft.id)
    expect(document.activeElement).toBe(saveButton())
  })
})
