import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

import { DRAFT_SAVE_DELAY_MS } from '@/composables/useRecipeDraft'
import { ApiError } from '@/services/api/client'
import { normalizeRecipeContent } from '@/services/recipeContent'
import type { SaveResult } from '@/stores/recipes'
import { useToastsStore } from '@/stores/toasts'
import { makeGroup, makeRecipe } from '@/test/fixtures'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Recipe, RecipeContent } from '@/types/api'

import { ing, mountEditor, storedDraft } from './editorHarness'

// "Zum Schluss" and "Speichern" of the recipe editor (PR 4 of the editor
// plan, #285): what the end shows, the required fields with their jumps,
// and an answer for every SaveResult.

const AT_END = { v: 1, screen: 'end', active: 0, line: '' }
const CURRY: Partial<RecipeContent> = {
  title: 'Linsencurry',
  steps: ['Zwiebel schneiden.'],
  ingredients: [ing('Zwiebel', 1, { quantity: 1 })],
}

let fake: FakeStoresContext

beforeEach(() => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  fake = createFakeStores()
  fake.services.groups.list.mockResolvedValue([
    makeGroup({ id: 'g1', name: 'WG Kaiserstraße' }),
    makeGroup({ id: 'g2', name: 'Familie' }),
  ])
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const toasts = () => useToastsStore(fake.pinia).toasts
const saveButton = () => document.querySelector<HTMLButtonElement>('.footer .save')!
const hint = () => document.querySelector('.footer .hint')!.textContent?.trim()
const textOf = (el: Element) => el.textContent?.replace(/\s+/g, ' ').trim()
const missingRows = () => [...document.querySelectorAll('.missing li')].map(textOf)
const byLabel = (label: string) =>
  document.querySelector<HTMLElement>(`button[aria-label="${label}"]`)!
const buttonByText = (text: string) =>
  [...document.querySelectorAll<HTMLButtonElement>('button')].find((b) => textOf(b) === text)!

async function atEnd(content: Partial<RecipeContent>, locale: 'de' | 'en' = 'de') {
  const draft = storedDraft(fake, content, AT_END)
  const mounted = await mountEditor(fake, draft, locale)
  return { ...mounted, draft }
}

async function click(el: HTMLElement) {
  el.click()
  await flushPromises()
}

function answerWith(result: SaveResult) {
  return vi.spyOn(fake.stores.recipes, 'saveDraft').mockResolvedValue(result)
}

// The server stores what it gets, but answers only when done() is called.
function answerLater(): () => void {
  let done = () => {}
  fake.services.recipes.create.mockImplementation(
    ({ id, recipe }) =>
      new Promise((resolve) => {
        done = () =>
          resolve(makeRecipe({ ...(normalizeRecipeContent(recipe) as Partial<Recipe>), id: id! }))
      }),
  )
  return () => done()
}

describe('RecipeEditor, the end', () => {
  it('shows the cover, the name, what is optional and who sees it', async () => {
    const { wrapper } = await atEnd(CURRY)

    expect(wrapper.get('.cover .letters').text()).toBe('Li')
    expect(wrapper.get('.end h2').text()).toBe('Linsencurry')
    expect(wrapper.get('.summary').text()).toBe('für 4 Portionen · 1 Schritt')
    expect(wrapper.find('.missing').exists()).toBe(false)
    expect(wrapper.get('.duration').text()).toContain('freiwillig')
    expect(wrapper.get('.classify .summary').text()).toBe('freiwillig')
    expect(wrapper.get('legend').text()).toBe('Wer sieht es?')
    expect(hint()).toBe('Dauer und Einordnen sind freiwillig.')
    expect(saveButton().getAttribute('aria-disabled')).toBeNull()
  })

  it('counts the steps as they are saved', async () => {
    const { wrapper } = await atEnd({
      title: 'Linsen',
      steps: [''],
      ingredients: [ing('Linsen', 1)],
    })

    expect(wrapper.get('.summary').text()).toBe('für 4 Portionen · ohne Schritte')
  })

  it('shows no letters on the cover of a recipe without a name', async () => {
    const { wrapper } = await atEnd({ steps: [''] })

    expect(wrapper.find('.cover').exists()).toBe(true)
    expect(wrapper.find('.cover .letters').exists()).toBe(false)
    expect(wrapper.get('.end h2').text()).toBe('Ohne Namen')
  })
})

describe('RecipeEditor, required fields', () => {
  it('says after a try to save what is missing, and sends nothing', async () => {
    const saveDraft = vi.spyOn(fake.stores.recipes, 'saveDraft')
    await atEnd({ steps: [''] })

    await click(saveButton())

    expect(missingRows()).toEqual([
      'Ein Name für das Rezept: Eintragen',
      'Mindestens eine Zutat: Zu Schritt 1',
    ])
    expect(document.activeElement?.textContent).toContain('Zum Speichern fehlt noch etwas')
    expect(hint()).toBe('Es fehlt noch etwas, siehe oben.')
    expect(saveDraft).not.toHaveBeenCalled()
  })

  it('jumps to the name, with the error at the field until there is one', async () => {
    const { wrapper } = await atEnd({ steps: ['A'], ingredients: [ing('Salz', 1)] })
    await click(saveButton())

    await click(buttonByText('Ein Name für das Rezept: Eintragen'))

    const field = wrapper.get<HTMLInputElement>('input.title')
    expect(document.activeElement).toBe(field.element)
    expect(field.attributes('aria-invalid')).toBe('true')
    const error = document.getElementById(field.attributes('aria-describedby')!)
    expect(error?.textContent?.trim()).toBe('Gib dem Rezept einen Namen.')

    await field.setValue('Salzwasser')

    expect(field.attributes('aria-invalid')).toBeUndefined()
    expect(wrapper.text()).not.toContain('Gib dem Rezept einen Namen.')
  })

  it('jumps to step 1 and into the field for an ingredient', async () => {
    const { wrapper } = await atEnd({ title: 'Tee', steps: ['Wasser kochen.', 'Ziehen lassen.'] })
    await click(saveButton())

    await click(buttonByText('Mindestens eine Zutat: Zu Schritt 1'))

    expect(wrapper.get('.step h2').text()).toBe('Schritt 1')
    const field = wrapper.get<HTMLInputElement>('input.line')
    expect(document.activeElement).toBe(field.element)
    expect(field.attributes('aria-invalid')).toBe('true')
    const error = document.getElementById(field.attributes('aria-describedby')!)
    expect(error?.textContent?.trim()).toBe('Mindestens eine Zutat braucht das Rezept.')
  })

  it('names a step with ingredients but without a text and jumps to its text', async () => {
    const { wrapper } = await atEnd({
      title: 'Tee',
      steps: ['Wasser kochen.', ''],
      ingredients: [ing('Wasser', 1), ing('Minze', 2)],
    })
    await click(saveButton())

    expect(missingRows()).toEqual(['Schritt 2 braucht noch einen Text: Zu Schritt 2'])
    await click(buttonByText('Schritt 2 braucht noch einen Text: Zu Schritt 2'))

    const text = wrapper.get<HTMLTextAreaElement>('textarea.text')
    expect(wrapper.get('.step h2').text()).toBe('Schritt 2')
    expect(document.activeElement).toBe(text.element)
    expect(text.attributes('aria-invalid')).toBe('true')
    expect(wrapper.text()).toContain('Dieser Schritt braucht noch einen Text.')
  })

  it('shows nothing missing before the first try', async () => {
    const { wrapper } = await atEnd({ steps: [''] })

    await click(buttonByText('Schritte'))

    expect(wrapper.get<HTMLInputElement>('input.title').attributes('aria-invalid')).toBeUndefined()
    expect(wrapper.text()).not.toContain('Mindestens eine Zutat braucht das Rezept.')
  })
})

describe('RecipeEditor, saving', () => {
  it('sends what the server takes, then goes to the list with a toast', async () => {
    const { router, draft } = await atEnd({
      title: 'Linsencurry',
      steps: [''],
      ingredients: [ing('Linsen', 1, { quantity: 250, unit: 'g' })],
    })
    // As the server answers: the content it stored, cleaned up.
    fake.services.recipes.create.mockImplementation(async ({ id, recipe }) =>
      makeRecipe({ ...(normalizeRecipeContent(recipe) as Partial<Recipe>), id: id! }),
    )

    await click(saveButton())

    // A single step without a text is no step: the ingredients go without one.
    const sent = fake.services.recipes.create.mock.calls[0]![0]
    expect(sent.id).toBe(draft.id)
    expect(sent.recipe.steps).toEqual([])
    expect(sent.recipe.ingredients).toMatchObject([{ name: 'Linsen', step: null }])
    expect(router.currentRoute.value.name).toBe('recipes')
    expect(toasts()).toMatchObject([
      { kind: 'success', text: 'Linsencurry gespeichert', detail: 'Sichtbar für deine Haushalte.' },
    ])
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
  })

  it('says that only the user sees it without a household', async () => {
    fake.services.groups.list.mockResolvedValue([])
    await atEnd(CURRY)
    answerWith({ kind: 'saved', recipe: makeRecipe({ title: 'Linsencurry' }) })

    await click(saveButton())

    expect(toasts()).toMatchObject([{ detail: 'Nur du siehst es.' }])
  })

  it('says so for a private recipe', async () => {
    await atEnd({ ...CURRY, visibility: 'private' })
    answerWith({ kind: 'saved', recipe: makeRecipe({ title: 'Linsencurry' }) })

    await click(saveButton())

    expect(toasts()).toMatchObject([
      { text: 'Linsencurry gespeichert', detail: 'Nur du siehst es.' },
    ])
  })

  it('keeps the draft and stays when there is no connection', async () => {
    const { router, draft } = await atEnd(CURRY)
    fake.services.recipes.create.mockRejectedValue(new ApiError('NETWORK'))

    await click(saveButton())

    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(toasts()).toMatchObject([
      { kind: 'info', text: 'Keine Verbindung. Dein Entwurf bleibt auf diesem Gerät.' },
    ])
    expect(fake.stores.recipes.draft(draft.id)).not.toBeNull()
  })

  it('keeps the draft as it was sent when there is no connection', async () => {
    const { draft } = await atEnd({
      title: 'Linsencurry',
      steps: [''],
      ingredients: [ing('Linsen', 1)],
    })
    answerWith({ kind: 'offline' })

    await click(saveButton())

    // forSaving: a single step without a text is none.
    const stored = fake.stores.recipes.draft(draft.id)!
    expect(stored.content.steps).toEqual([])
    expect(stored.content.ingredients).toMatchObject([{ name: 'Linsen', step: null }])
    expect(document.querySelector('main.content')!.hasAttribute('inert')).toBe(false)
  })

  it('sends a change that is still waiting to be stored', async () => {
    const { draft } = await atEnd(CURRY)
    vi.useFakeTimers()
    await click(buttonByText('Dauer'))
    // The draft on the device does not have it yet.
    expect(fake.stores.recipes.draft(draft.id)?.content.durationMinutes).toBeNull()

    await click(saveButton())

    const sent = fake.services.recipes.create.mock.calls[0]![0]
    expect(sent.recipe.durationMinutes).toBe(30)
  })

  it('locks the editor while saving and then goes to the list without asking', async () => {
    const { router } = await atEnd(CURRY)
    const done = answerLater()

    await click(saveButton())

    // jsdom does not enforce inert; the browser keeps taps and the focus out.
    expect(document.querySelector('header.bar')!.hasAttribute('inert')).toBe(true)
    expect(document.querySelector('main.content')!.hasAttribute('inert')).toBe(true)
    expect(buttonByText('Dauer').closest('[inert]')).not.toBeNull()
    expect(saveButton().closest('[inert]')).toBeNull()

    done()
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('recipes')
    expect(document.querySelector('dialog[open]')).toBeNull()
  })

  it('leaves without asking while saving, and the answer comes only as a toast', async () => {
    const { router } = await atEnd(CURRY)
    const done = answerLater()
    await click(saveButton())

    await router.push({ name: 'home' })
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')
    expect(document.querySelector('dialog[open]')).toBeNull()

    done()
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
    expect(toasts()).toMatchObject([{ kind: 'success', text: 'Linsencurry gespeichert' }])
  })

  it('shows a refused name at the name field', async () => {
    const { wrapper } = await atEnd(CURRY)
    answerWith({ kind: 'rejected', code: 'RECIPE_TITLE_INVALID' })

    await click(saveButton())

    const field = wrapper.get<HTMLInputElement>('input.title')
    expect(document.activeElement).toBe(field.element)
    expect(field.attributes('aria-invalid')).toBe('true')
    expect(wrapper.text()).toContain('Der Titel des Rezepts muss 1 bis 100 Zeichen lang sein.')
    expect(toasts()).toEqual([])
  })

  it('shows refused steps in the card of what is missing until the next change', async () => {
    const { wrapper } = await atEnd(CURRY)
    answerWith({ kind: 'rejected', code: 'RECIPE_STEPS_INVALID' })

    await click(saveButton())

    expect(missingRows()).toEqual([
      'Ein Schritt ist leer oder länger als 2000 Zeichen, oder es sind mehr als 50 Schritte.',
    ])
    await click(buttonByText('Dauer'))
    expect(wrapper.find('.missing').exists()).toBe(false)
  })

  it.each([
    ['RECIPE_INGREDIENTS_INVALID', 'Eine Zutat ist ungültig, oder es sind mehr als 100 Zutaten.'],
    [
      'RECIPE_FIELD_INVALID',
      'Eine Angabe am Rezept ist ungültig: Beschreibung, Dauer, Link oder Einordnung.',
    ],
  ])('shows the refusal %s in the card of what is missing', async (code, text) => {
    await atEnd(CURRY)
    answerWith({ kind: 'rejected', code })

    await click(saveButton())

    expect(missingRows()).toEqual([text])
    expect(toasts()).toEqual([])
  })

  it('shows any other refusal as a toast', async () => {
    await atEnd(CURRY)
    answerWith({ kind: 'rejected', code: 'TOO_MANY_RECIPES' })

    await click(saveButton())

    expect(toasts()).toMatchObject([
      { kind: 'error', text: 'Du hast schon 200 Rezepte. Lösche eines, um ein neues anzulegen.' },
    ])
  })

  it('goes to the list when the draft was discarded elsewhere', async () => {
    const { router, draft } = await atEnd(CURRY)
    fake.stores.recipes.discardDraft(draft.id)

    await click(saveButton())

    expect(router.currentRoute.value.name).toBe('recipes')
    expect(toasts()).toMatchObject([{ kind: 'info', text: 'Dieser Entwurf wurde verworfen.' }])
  })

  it('says for now that the recipe changed or is gone', async () => {
    const { router } = await atEnd(CURRY)
    const saveDraft = answerWith({ kind: 'conflict', current: makeRecipe() })

    await click(saveButton())
    saveDraft.mockResolvedValue({ kind: 'gone' })
    await click(saveButton())

    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(toasts().map((t) => t.text)).toEqual([
      'Das Rezept wurde inzwischen auf einem anderen Gerät gespeichert. Lade es neu, bevor du speicherst.',
      'Dieses Rezept gibt es nicht (mehr), oder du darfst es nicht sehen.',
    ])
  })

  it('sends once for a double tap', async () => {
    await atEnd(CURRY)
    let done: (r: SaveResult) => void = () => {}
    const saveDraft = vi
      .spyOn(fake.stores.recipes, 'saveDraft')
      .mockReturnValue(new Promise((resolve) => (done = resolve)))

    await click(saveButton())
    expect(saveButton().getAttribute('aria-busy')).toBe('true')
    await click(saveButton())
    done({ kind: 'offline' })
    await flushPromises()

    expect(saveDraft).toHaveBeenCalledTimes(1)
    expect(saveButton().getAttribute('aria-busy')).toBeNull()
  })

  it('locks saving offline and says why', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const saveDraft = vi.spyOn(fake.stores.recipes, 'saveDraft')
    const { wrapper } = await atEnd(CURRY)

    await click(saveButton())

    expect(saveButton().getAttribute('aria-disabled')).toBe('true')
    expect(hint()).toBe('Offline. Speichern geht wieder mit Verbindung.')
    expect(wrapper.find('.missing').exists()).toBe(false)
    expect(saveDraft).not.toHaveBeenCalled()
  })

  it('unlocks saving when the connection is back, without a reload', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const saveDraft = answerWith({ kind: 'offline' })
    await atEnd(CURRY)

    onLine.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(saveButton().getAttribute('aria-disabled')).toBeNull()
    expect(hint()).toBe('Dauer und Einordnen sind freiwillig.')
    await click(saveButton())
    expect(saveDraft).toHaveBeenCalledTimes(1)
  })
})

describe('RecipeEditor, duration', () => {
  it('starts at 30 minutes, goes in steps of 5 and can be left out again', async () => {
    const { wrapper, draft } = await atEnd(CURRY)
    vi.useFakeTimers()

    await buttonByText('Dauer').click()
    await flushPromises()

    expect(wrapper.get('.duration .value').text()).toBe('30 Min.')
    expect(document.activeElement).toBe(byLabel('5 Minuten mehr'))
    for (let i = 0; i < 7; i++) await click(byLabel('5 Minuten mehr'))
    expect(wrapper.get('.duration .value').text()).toBe('1 Std. 5 Min.')
    byLabel('5 Minuten weniger').click()
    await flushPromises()
    expect(wrapper.get('.duration .value').text()).toBe('1 Std.')
    vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS)
    expect(fake.stores.recipes.draft(draft.id)?.content.durationMinutes).toBe(60)

    byLabel('Dauer weglassen').click()
    await flushPromises()

    expect(wrapper.find('.duration .value').exists()).toBe(false)
    expect(document.activeElement).toBe(byLabel('Dauer eintragen'))
    vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS)
    expect(fake.stores.recipes.draft(draft.id)?.content.durationMinutes).toBeNull()
  })

  it('reads in English', async () => {
    const { wrapper } = await atEnd({ ...CURRY, durationMinutes: 95 }, 'en')

    expect(wrapper.get('.duration .value').text()).toBe('1 h 35 min')
  })
})

describe('RecipeEditor, classification', () => {
  it('chooses vegetarian with vegan in the sheet and shows both as chips', async () => {
    const { wrapper } = await atEnd(CURRY)

    await click(buttonByText('Alle Gruppen: Ernährung, Menüart, Schwierigkeit, Saison, Küche'))
    const sheet = document.querySelector('dialog[open]')!
    expect([...sheet.querySelectorAll('legend')].map((l) => l.textContent?.trim())).toEqual([
      'Ernährung mehrere',
      'Menüart eine',
      'Schwierigkeit eine',
      'Saison mehrere, keine heißt ganzjährig',
      'Küche eine',
    ])
    const chip = (text: string) =>
      [...sheet.querySelectorAll<HTMLButtonElement>('.chip')].find(
        (b) => b.textContent?.trim() === text,
      )!
    await click(chip('Vegan'))
    await click(chip('Suppe'))
    await click(chip('Hauptgericht'))

    expect(chip('Vegan').getAttribute('aria-pressed')).toBe('true')
    expect(chip('Vegetarisch').getAttribute('aria-pressed')).toBe('true')
    expect(chip('Suppe').getAttribute('aria-pressed')).toBe('false')
    expect(wrapper.get('.classify .summary').text()).toBe('3 gewählt')
    expect(wrapper.findAll('.classify .chips .chip').map((c) => c.text())).toEqual([
      'Vegetarisch',
      'Vegan',
      'Hauptgericht',
    ])
  })

  it('takes vegan back with vegetarian and moves the focus to the next chip', async () => {
    const { wrapper } = await atEnd({ ...CURRY, diets: ['vegetarian', 'vegan'], course: 'main' })

    await click(byLabel('Vegetarisch entfernen'))

    expect(wrapper.findAll('.classify .chips .chip').map((c) => c.text())).toEqual(['Hauptgericht'])
    expect(document.activeElement).toBe(byLabel('Hauptgericht entfernen'))
  })
})

describe('RecipeEditor, who sees it', () => {
  it('is a radio group of private and the households, which it names', async () => {
    const { draft } = await atEnd(CURRY)
    vi.useFakeTimers()
    const radios = [...document.querySelectorAll<HTMLInputElement>('input[type="radio"]')]
    const who = () => document.querySelector('.who')!.textContent?.trim()

    expect(radios.map((r) => r.closest('label')?.textContent?.trim())).toEqual([
      'Privat',
      'Meine Haushalte',
    ])
    expect(radios.map((r) => r.checked)).toEqual([false, true])
    expect(who()).toBe('Alle, mit denen du in einem Haushalt bist: WG Kaiserstraße, Familie.')

    radios[0]!.click()
    await flushPromises()
    vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS)

    expect(who()).toBe('Nur du siehst dieses Rezept.')
    expect(fake.stores.recipes.draft(draft.id)?.content.visibility).toBe('private')
  })

  it('says who sees it without a household', async () => {
    fake.services.groups.list.mockResolvedValue([])
    await atEnd(CURRY)

    expect(document.querySelector('.who')!.textContent?.trim()).toBe(
      'Du bist noch in keinem Haushalt. Bis dahin siehst nur du es.',
    )
  })

  it.each([
    ['while they load', () => new Promise<never>(() => {})],
    ['when loading them failed', () => Promise.reject(new ApiError('NETWORK'))],
  ])('names no one %s', async (_, list) => {
    fake.services.groups.list.mockImplementation(list)
    await atEnd(CURRY)

    expect(document.querySelector('.who')!.textContent?.trim()).toBe(
      'Alle, mit denen du in einem Haushalt bist.',
    )
  })
})
