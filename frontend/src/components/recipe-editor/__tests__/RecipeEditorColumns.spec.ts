import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { RouterView } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { normalizeRecipeContent } from '@/services/recipeContent'
import { STEPS_MAX } from '@/services/recipeEditor'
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
// The time the tests run at, local; a saved curry is from today at 18:20.
const NOW = new Date(2026, 11, 9, 19, 0)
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
  // The clock stands still at NOW for the whole file, so no test sees
  // "today" turn into "yesterday" at midnight (#394).
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(NOW)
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
  vi.useRealTimers()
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
const lineField = () => document.querySelector<HTMLInputElement>('input.line')!
const phoneHeading = () => textOf(document.querySelector('header.bar h1'))
const ingredientNames = () => [...document.querySelectorAll('.step .ingredients .name')].map(textOf)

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

async function mountAt(router: ReturnType<typeof routes>, locale: 'de' | 'en' = 'de') {
  mount(defineComponent({ setup: () => () => h(RouterView) }), {
    global: { plugins: [createAppI18n([locale], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
}

/** The page of a new recipe's draft at /recipes/:id/edit, opened from the list. */
async function writing(
  content: Partial<RecipeContent> = CURRY,
  editor: unknown = STEPS,
  locale: 'de' | 'en' = 'de',
) {
  const draft = storedDraft(fake, content, editor)
  const router = routes()
  await router.push('/recipes')
  await router.push({ name: 'recipe-edit', params: { id: draft.id } })
  await mountAt(router, locale)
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
    updatedAt: new Date(2026, 11, 9, 18, 20).toISOString(),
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
    expect(aside).toContain('Bild, Dauer und Einordnen sind freiwillig.')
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
  it('leads from the card to the source', async () => {
    await writing({ ...CURRY, sourceUrl: 'Omas Kochbuch' })

    await click(saveButton())
    await click(byText('Der Link zur Quelle stimmt noch nicht: Ändern'))

    expect(document.activeElement).toBe(document.querySelector('.source input'))
  })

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

  // The message lies outside of what is locked: "Undo" would change a draft
  // that is on its way (#650).
  it('ends the message after splitting a text once it saves', async () => {
    await writing({ title: 'x', steps: [''], ingredients: [ing('Mehl', 1)] })
    fake.services.recipes.create.mockReturnValue(new Promise(() => {}))
    await typeInto('.step textarea', 'Linsen\n\nTomaten')
    await click(byText('In 2 Schritte teilen'))
    expect(toasts()).toHaveLength(1)

    await click(saveButton())

    expect(fake.services.recipes.create).toHaveBeenCalled()
    expect(toasts()).toEqual([])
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

describe('RecipeEditor in two columns, more of it', () => {
  it('takes a line at the end along to the phone, so it is saved', async () => {
    // A change opens at the end; the columns show its steps all the same.
    await writing(CURRY, { ...STEPS, screen: 'end' })
    serverTakes()
    await typeInto('input.line', '200 g Feta')

    await resize(60)

    // The phone shows the step that holds the line, not the end without it.
    expect(phoneHeading()).toBe('Neues Rezept')
    expect(lineField().value).toBe('200 g Feta')
    await click(byText('Das war der letzte Schritt'))
    expect(phoneHeading()).toBe('Zum Schluss')
    await click(document.querySelector<HTMLButtonElement>('.footer .save')!)

    expect(sent()?.recipe.ingredients.map((i) => i.name)).toEqual(['Zwiebel', 'Feta', 'Linsen'])
  })

  it('keeps the hint and no "Nächster Schritt" at 50 steps, whichever step is open', async () => {
    const steps = Array.from({ length: STEPS_MAX }, (_, i) => `S${i + 1}`)
    await writing({ title: 'Lang', steps }, { ...STEPS, active: 2 })

    expect(stepHeading()).toBe('Schritt 3')
    expect(textOf(document.querySelector('.full'))).toBe(
      'Mehr als 50 Schritte hat ein Rezept nicht.',
    )
    expect(byText('+ Nächster Schritt')).toBeUndefined()
    expect(byText('Nächster Schritt')).toBeUndefined()
  })

  it('deletes a step with undo in a toast, which goes with a change of layout', async () => {
    await writing({ ...CURRY, steps: ['A', 'B', 'C'] }, { ...STEPS, active: 1 })

    await click(document.querySelector<HTMLButtonElement>('[aria-label="Schritt löschen"]')!)

    expect(stepHeading()).toBe('Schritt 1')
    expect(toasts()).toMatchObject([{ text: 'Schritt 2 gelöscht', actionLabel: 'Rückgängig' }])
    useToastsStore(fake.pinia).runAction(toasts()[0]!.id)
    await flushPromises()
    expect(document.querySelectorAll('.steps > li')).toHaveLength(3)
    expect(stepHeading()).toBe('Schritt 1')

    await click(document.querySelector<HTMLButtonElement>('[aria-label="Schritt löschen"]')!)
    await resize(60)

    expect(toasts()).toEqual([])
  })

  it('leaves a change without changes on "Abbrechen" to its read page, the draft thrown away', async () => {
    const { router } = await editing(curry())

    await click(cancelButton())

    expect(dialog()).toBeNull()
    expect(router.currentRoute.value.fullPath).toBe('/recipes/r1')
    expect(fake.stores.recipes.draft('r1')).toBeNull()
  })

  it('speaks English in the head and the side', async () => {
    await writing(CURRY, STEPS, 'en')

    expect(crumbs().getAttribute('aria-label')).toBe('Breadcrumb')
    expect(textOf(crumbs().querySelector('a'))).toBe('Recipes')
    expect(textOf(crumbs().querySelector('h1'))).toBe('New recipe')
    expect(textOf(head().querySelector('.status'))).toMatch(/^Draft kept · /)
    expect([textOf(cancelButton()), textOf(saveButton())]).toEqual(['Cancel', 'Save'])
    expect(textOf(document.querySelector('aside h2'))).toBe('Slip and finishing touches')
    expect(byText('Next step')).toBeDefined()
  })

  it('gives the side a heading of its own', async () => {
    await writing()

    const aside = document.querySelector('aside')!
    const heading = document.getElementById(aside.getAttribute('aria-labelledby')!)
    expect([heading?.tagName, textOf(heading)]).toEqual(['H2', 'Zettel und Abschluss'])
  })

  it('has the duration field at the side too', async () => {
    await writing()

    await typeInto('aside .duration input', '90')

    const field = document.querySelector<HTMLInputElement>('aside .duration input')!
    expect(textOf(document.querySelector(`label[for="${field.id}"]`))).toBe('Dauer')
    expect(textOf(document.querySelector('aside .duration .note'))).toBe('= 1 Std. 30 Min.')
    expect(field.value).toBe('90')
  })

  it('links "Speichern" offline to the status line that says why it is locked', async () => {
    await writing()
    expect(saveButton().hasAttribute('aria-describedby')).toBe(false)

    await goOffline()

    const reason = document.getElementById(saveButton().getAttribute('aria-describedby')!)
    expect(reason).toBe(head().querySelector('.status'))
    expect(textOf(reason)).toBe('Offline · Entwurf bleibt auf diesem Gerät')
  })
})

describe('RecipeEditor changing its layout', () => {
  it('keeps the focus in the ingredient field, both ways', async () => {
    await writing()
    lineField().focus()

    await resize(60)

    expect(phoneHeading()).toBe('Neues Rezept')
    expect(document.activeElement).toBe(lineField())

    await resize(90)

    expect(document.activeElement).toBe(lineField())
  })

  it('keeps the focus in the name, unfolding it on the phone', async () => {
    await writing()
    document.querySelector<HTMLInputElement>('input.title')!.focus()

    await resize(60)

    expect(document.activeElement).toBe(document.querySelector('input.title'))
  })

  it('keeps the focus in the step text of a change, showing its step on the phone', async () => {
    await editing(curry())
    document.querySelector<HTMLTextAreaElement>('textarea.text')!.focus()

    await resize(60)

    expect(phoneHeading()).toBe('Rezept bearbeiten')
    expect(stepHeading()).toBe('Schritt 1')
    expect(document.activeElement).toBe(document.querySelector('textarea.text'))
  })

  it('keeps the focus at "Speichern", at the end of the phone', async () => {
    await writing(CURRY, { ...STEPS, screen: 'end' })
    saveButton().focus()

    await resize(60)

    expect(document.activeElement).toBe(document.querySelector('.footer .save'))
  })

  it('puts the focus at the top from anywhere else, and takes none from outside', async () => {
    await writing()
    cancelButton().focus()

    await resize(60)

    expect(document.activeElement).toBe(document.querySelector('header.bar h1'))

    document.querySelector<HTMLElement>('header.bar h1')!.blur()
    await resize(90)

    expect(document.activeElement).toBe(document.body)
  })

  it('keeps a running correction, its line and that it is one', async () => {
    await writing()
    await click(document.querySelectorAll<HTMLButtonElement>('.step .ingredients .edit')[0]!)
    expect(lineField().value).toBe('1 Zwiebel')
    await typeInto('input.line', '3 rote Zwiebeln')

    await resize(60)

    expect(lineField().value).toBe('3 rote Zwiebeln')
    expect(document.querySelector('.row--correcting')).not.toBeNull()
    lineField().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }))
    await flushPromises()
    expect(ingredientNames()).toEqual(['rote Zwiebeln'])
    expect(lineField().value).toBe('')
  })

  it('shows the step of a correction running while the draft stood at the end', async () => {
    await writing(CURRY, { ...STEPS, screen: 'end' })
    await click(document.querySelectorAll<HTMLButtonElement>('.step .ingredients .edit')[0]!)
    await typeInto('input.line', '3 rote Zwiebeln')

    await resize(60)

    expect(phoneHeading()).toBe('Neues Rezept')
    expect(lineField().value).toBe('3 rote Zwiebeln')
  })

  it('closes the sheet to paste lines and loses its text, the focus in the step', async () => {
    await writing()
    await click(byText('Mehrere Zeilen einfügen'))
    await typeInto('dialog[open] textarea', '1 Zwiebel\n2 Möhren')
    document.querySelector<HTMLTextAreaElement>('dialog[open] textarea')!.focus()

    await resize(60)

    expect(dialog()).toBeNull()
    expect(document.activeElement).toBe(document.querySelector('textarea.text'))
    await click(byText('Mehrere Zeilen einfügen'))
    expect(document.querySelector<HTMLTextAreaElement>('dialog[open] textarea')!.value).toBe('')
  })

  it('keeps the leave sheet open, with the focus in it', async () => {
    await writing()
    await click(cancelButton())
    const sheet = dialog()!
    sheet.querySelector<HTMLButtonElement>('button')!.focus()
    const focused = document.activeElement

    await resize(60)

    expect(dialog()).toBe(sheet)
    expect(textOf(sheet.querySelector('h2'))).toBe('Noch nicht gespeichert')
    expect(document.activeElement).toBe(focused)
  })

  it('keeps the conflict sheet open', async () => {
    const { draft } = await writing()
    fake.services.recipes.create.mockResolvedValue(
      curry({ id: draft.id, title: 'Linsencurry vom Handy', serverSeq: 7 }),
    )
    await click(saveButton())
    const title = textOf(dialog()?.querySelector('h2'))
    expect(title).toBeTruthy()

    await resize(60)

    expect(textOf(dialog()?.querySelector('h2'))).toBe(title)
  })

  it('goes on saving while the window gets narrow, busy at the bar with the focus', async () => {
    const { router, draft } = await writing()
    let done = () => {}
    fake.services.recipes.create.mockImplementation(
      ({ id, recipe }) =>
        new Promise((resolve) => {
          done = () =>
            resolve(makeRecipe({ ...(normalizeRecipeContent(recipe) as Partial<Recipe>), id: id! }))
        }),
    )
    saveButton().focus()
    await click(saveButton())

    await resize(60)

    // The steps view, but its bar is the busy "Speichern": going on would
    // change what is sent.
    const busy = document.querySelector<HTMLButtonElement>('.footer .save')!
    expect(busy.getAttribute('aria-busy')).toBe('true')
    expect(document.activeElement).toBe(busy)
    expect(document.querySelector('.footer .next')).toBeNull()

    done()
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe(`/recipes/${draft.id}`)
    expect(sent()?.recipe.title).toBe('Linsencurry')
  })
})
