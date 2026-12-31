import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import {
  createMemoryHistory,
  createRouter,
  createWebHistory,
  RouterView,
  type Router,
} from 'vue-router'

import AppToasts from '@/components/layout/AppToasts.vue'
import { DRAFT_SAVE_DELAY_MS } from '@/composables/useRecipeDraft'
import { createAppI18n } from '@/i18n'
import { START_BEHIND } from '@/router/overlayReturn'
import { emptyRecipeContent, type RecipeDraft } from '@/services/recipeContent'
import { INGREDIENTS_MAX, STEPS_MAX } from '@/services/recipeEditor'
import { useToastsStore } from '@/stores/toasts'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { RecipeContent, RecipeIngredientInput } from '@/types/api'

import RecipeEditor from '../RecipeEditor.vue'

const STUB = { template: '<p />' }

let fake: FakeStoresContext
let router: Router
let draft: RecipeDraft

beforeEach(() => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  // Not in jsdom; the editor scrolls to the top for the end.
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  fake = createFakeStores()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

function ing(name: string, step: number, more: Partial<RecipeIngredientInput> = {}) {
  return {
    name,
    quantity: null,
    unit: null,
    note: null,
    optional: false,
    section: null,
    step,
    ...more,
  }
}

/** A draft in the store, as if written before and stored on this device. */
function storedDraft(content: Partial<RecipeContent>, editor: unknown = null): RecipeDraft {
  // Started a minute ago, so the first change is later.
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(Date.now() - 60 * 1000)
  const started = fake.stores.recipes.startNew()
  vi.useRealTimers()
  fake.stores.recipes.updateDraft(started.id, { ...emptyRecipeContent(), ...content }, editor)
  return fake.stores.recipes.draft(started.id)!
}

/**
 * The editor at its route, opened from the list. `web` uses the browser's
 * history (jsdom), which knows `state.back` as the app's does.
 */
async function mountEditor(start: RecipeDraft, locale: 'de' | 'en' = 'de', web = false) {
  draft = start
  router = createRouter({
    history: web ? createWebHistory() : createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: STUB },
      { path: '/recipes', name: 'recipes', component: STUB },
      { path: '/recipes/:id', name: 'recipe', component: STUB },
      {
        path: '/recipes/:id/edit',
        name: 'recipe-edit',
        component: defineComponent({ setup: () => () => h(RecipeEditor, { draft }) }),
      },
      {
        path: '/settings/general',
        name: 'settings-general',
        component: STUB,
        meta: { overlay: START_BEHIND },
      },
    ],
  })
  await router.push('/recipes')
  await router.push({ name: 'recipe-edit', params: { id: start.id } })
  const wrapper = mount(defineComponent({ setup: () => () => h(RouterView) }), {
    global: { plugins: [createAppI18n([locale], null), router, fake.pinia] },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

type Mounted = Awaited<ReturnType<typeof mountEditor>>

const content = () => fake.stores.recipes.draft(draft.id)?.content
const lineField = (w: Mounted) => w.get<HTMLInputElement>('input.line')
const footerLabel = (w: Mounted) => w.get('.footer .next').text()
const rowNames = (w: Mounted) => w.findAll('.ingredients .name').map((n) => n.text())
const button = (w: Mounted, label: string) => w.get(`button[aria-label="${label}"]`)
const leaveSheet = () => document.querySelector<HTMLDialogElement>('dialog[open]')
const errorText = (w: Mounted) => w.find('[role="alert"]').text()
const openHeading = (w: Mounted) => w.get('.step h2').text()
const toasts = () => useToastsStore(fake.pinia)

async function typeLine(w: Mounted, text: string) {
  await lineField(w).setValue(text)
  await lineField(w).trigger('keydown', { key: 'Enter' })
}

function paste(w: Mounted, text: string) {
  const event = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent
  Object.defineProperty(event, 'clipboardData', { value: { getData: () => text } })
  lineField(w).element.dispatchEvent(event)
  return event
}

describe('RecipeEditor, steps', () => {
  it('starts a new recipe at step 1 with the name card open', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())

    expect(wrapper.get('h1').text()).toBe('Neues Rezept')
    expect(wrapper.get('.status').text()).toBe('Noch nichts gespeichert')
    expect(wrapper.find('input.title').exists()).toBe(true)
    expect(wrapper.get('.step h2').text()).toBe('Schritt 1')
    expect(wrapper.get('textarea').attributes('placeholder')).toBe('Was machst du zuerst?')
    // One step: no tools to move or delete it.
    expect(wrapper.find('.tool').exists()).toBe(false)
    expect(footerLabel(wrapper)).toBe('Nächster Schritt')
  })

  it('adds an ingredient by Enter, says so and keeps the focus in the field', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())
    lineField(wrapper).element.focus()

    await typeLine(wrapper, '2 Zehen Knoblauch, fein')
    // Stored at once when the field loses the focus.
    await lineField(wrapper).trigger('focusout')

    expect(content()!.ingredients[0]).toEqual(
      ing('Knoblauch', 1, { quantity: 2, unit: 'clove', note: 'fein' }),
    )
    expect(lineField(wrapper).element.value).toBe('')
    expect(document.activeElement).toBe(lineField(wrapper).element)
    expect(wrapper.get('.ingredients .quantity').text()).toBe('2 Zehen')
    expect(wrapper.text()).toContain('Knoblauch hinzugefügt')
    expect(wrapper.get('.need').text()).toBe('Dafür brauchst du · 1')
  })

  it('keeps a line that names no ingredient in the field and says why', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())

    await typeLine(wrapper, 'Für den Teig:')

    expect(lineField(wrapper).element.value).toBe('Für den Teig:')
    expect(lineField(wrapper).attributes('aria-invalid')).toBe('true')
    expect(wrapper.get('[role="alert"]').text()).toBe('In dieser Zeile steht keine Zutat.')
  })

  it('adds every pasted line as an ingredient of the open step', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())

    const event = paste(wrapper, '250 g rote Linsen\n\n1 Dose Kokosmilch\n')
    await flushPromises()

    expect(event.defaultPrevented).toBe(true)
    expect(rowNames(wrapper)).toEqual(['rote Linsen', 'Kokosmilch'])
    expect(wrapper.text()).toContain('2 Zutaten hinzugefügt')
  })

  it('lets one pasted line go into the field as typed', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())

    expect(paste(wrapper, '1 Zwiebel\n').defaultPrevented).toBe(false)
  })

  it('corrects a tapped ingredient in its place', async () => {
    const wrapper = await mountEditor(
      storedDraft({ steps: [''], ingredients: [ing('Zwiebel', 1), ing('Öl', 1)] }),
    )

    await wrapper.findAll('.ingredients .edit')[0]!.trigger('click')
    expect(lineField(wrapper).element.value).toBe('Zwiebel')
    expect(wrapper.find('.row--correcting').exists()).toBe(true)
    await typeLine(wrapper, '2 rote Zwiebeln')
    await lineField(wrapper).trigger('focusout')

    expect(rowNames(wrapper)).toEqual(['rote Zwiebeln', 'Öl'])
    expect(content()!.ingredients.map((i) => [i.name, i.quantity])).toEqual([
      ['rote Zwiebeln', 2],
      ['Öl', null],
    ])
    expect(wrapper.find('.row--correcting').exists()).toBe(false)
  })

  it('renders each ingredient as a direct child row of the list', async () => {
    // The rows share the columns of the list by subgrid, which needs the
    // rows to be its direct children; a wrapper in between breaks them.
    const wrapper = await mountEditor(
      storedDraft({ steps: [''], ingredients: [ing('Zwiebel', 1), ing('Öl', 1), ing('Salz', 1)] }),
    )

    expect(wrapper.findAll('ul.ingredients > li.row')).toHaveLength(3)
  })

  it('keeps the ingredient and the text when the correction names none', async () => {
    const wrapper = await mountEditor(storedDraft({ steps: [''], ingredients: [ing('Salz', 1)] }))

    await wrapper.get('.ingredients .edit').trigger('click')
    await typeLine(wrapper, '2')

    expect(rowNames(wrapper)).toEqual(['Salz'])
    expect(lineField(wrapper).element.value).toBe('2')
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)
  })

  it('moves a step up and down, keeps the focus on the arrow and says where it is', async () => {
    const wrapper = await mountEditor(
      storedDraft(
        { steps: ['A', 'B', 'C'], ingredients: [ing('b', 2)] },
        { v: 1, screen: 'steps', active: 1, line: '' },
      ),
    )
    const up = button(wrapper, 'Schritt nach oben schieben')
    ;(up.element as HTMLButtonElement).focus()

    await up.trigger('click')

    expect(wrapper.get('.step h2').text()).toBe('Schritt 1')
    expect(wrapper.get('.step [aria-live]').text()).toBe('Jetzt Schritt 1')
    expect(document.activeElement).toBe(up.element)
    expect(up.attributes('aria-disabled')).toBe('true')
    await up.trigger('click')
    expect(wrapper.get('.step h2').text()).toBe('Schritt 1')

    await button(wrapper, 'Schritt nach unten schieben').trigger('click')
    await button(wrapper, 'Schritt nach unten schieben').trigger('click')
    expect(wrapper.get('.step h2').text()).toBe('Schritt 3')
    expect(wrapper.get('.step [aria-live]').text()).toBe('Jetzt Schritt 3')
    expect(wrapper.findAll('.steps .row .first').map((r) => r.text())).toEqual(['A', 'C'])
  })

  it('deletes the open step with its ingredients and opens the one before', async () => {
    const wrapper = await mountEditor(
      storedDraft(
        { steps: ['A', 'B'], ingredients: [ing('a', 1), ing('b', 2)] },
        { v: 1, screen: 'steps', active: 1, line: '' },
      ),
    )

    await button(wrapper, 'Schritt löschen').trigger('click')
    await flushPromises()

    expect(wrapper.get('.step h2').text()).toBe('Schritt 1')
    expect(rowNames(wrapper)).toEqual(['a'])
    expect(toasts().toasts).toMatchObject([
      { text: 'Schritt 2 gelöscht', actionLabel: 'Rückgängig' },
    ])
  })

  it.each([
    ['a key', 0, () => document.querySelector('.toast .action')],
    ['a finger or a mouse', 1, () => document.querySelector('.step textarea')],
  ])('has the focus in the right place after deleting a step with %s', async (_, detail, place) => {
    const wrapper = await mountEditor(
      storedDraft({ steps: ['A', 'B', 'C'] }, { v: 1, screen: 'steps', active: 2, line: '' }),
    )
    mount(AppToasts, {
      global: { plugins: [createAppI18n(['de'], null), fake.pinia] },
      attachTo: document.body,
    })
    const remove = button(wrapper, 'Schritt löschen').element as HTMLElement
    remove.focus()
    remove.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
    await flushPromises()

    expect(place()).not.toBeNull()
    expect(document.activeElement).toBe(place())
  })

  it('puts a deleted step back by undo, keeping what was written since', async () => {
    const wrapper = await mountEditor(
      storedDraft(
        { steps: ['A', 'B', 'C'], ingredients: [ing('a', 1), ing('b', 2), ing('c', 3)] },
        { v: 1, screen: 'steps', active: 0, line: '' },
      ),
    )
    await button(wrapper, 'Schritt löschen').trigger('click')
    await flushPromises()
    expect(openHeading(wrapper)).toBe('Schritt 1')
    await wrapper.get('textarea').setValue('B2')

    toasts().runAction(toasts().toasts[0]!.id)
    await flushPromises()

    // The open step stays open; it is step 2 now.
    expect(openHeading(wrapper)).toBe('Schritt 2')
    expect(wrapper.get('textarea').element.value).toBe('B2')
    await wrapper.get('.editor').trigger('focusout')
    expect(content()?.steps).toEqual(['A', 'B2', 'C'])
    expect(content()?.ingredients.map((i) => [i.name, i.step])).toEqual([
      ['a', 1],
      ['b', 2],
      ['c', 3],
    ])
  })

  it.each([
    ['is folded again', STEPS_MAX - 1, 'Schritt 3 öffnen'],
    // No room for it any more: the step that is open.
    ['does not fit any more', STEPS_MAX, null],
  ])('says where the focus goes after undo if the step %s', async (_, count, label) => {
    const wrapper = await mountEditor(
      storedDraft({ steps: ['A', 'B', 'C'] }, { v: 1, screen: 'steps', active: 2, line: '' }),
    )
    await button(wrapper, 'Schritt löschen').trigger('click')
    const [toast] = toasts().toasts
    // Steps written since.
    while (label === null && content()!.steps!.length < count) {
      await wrapper.get('.footer .next').trigger('click')
      await flushPromises()
      await wrapper.get('textarea').setValue('Mehr')
      await wrapper.get('.editor').trigger('focusout')
    }

    toasts().runAction(toast!.id)
    await flushPromises()

    const target = toast!.focusAfterAction!()
    expect(target).toBe(
      label === null ? wrapper.get('textarea').element : button(wrapper, label).element,
    )
  })

  it('takes the undo of a deleted step away once the steps view closes', async () => {
    const wrapper = await mountEditor(
      storedDraft({ steps: ['A', 'B'] }, { v: 1, screen: 'steps', active: 1, line: '' }),
    )
    await button(wrapper, 'Schritt löschen').trigger('click')
    expect(toasts().toasts).toHaveLength(1)

    await wrapper.get('.finish').trigger('click')
    await flushPromises()

    expect(toasts().toasts).toEqual([])
  })

  it('goes to the next step, adds one at the end and offers the end after an empty one', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())

    // An empty only step: nothing to go on from.
    await wrapper.get('.footer .next').trigger('click')
    expect(wrapper.get('.step h2').text()).toBe('Schritt 1')

    await wrapper.get('textarea').setValue('Zwiebeln würfeln')
    expect(footerLabel(wrapper)).toBe('Nächster Schritt')
    await wrapper.get('.footer .next').trigger('click')
    await flushPromises()

    expect(wrapper.get('.step h2').text()).toBe('Schritt 2')
    expect(wrapper.get('textarea').attributes('placeholder')).toBe('Und dann?')
    expect(document.activeElement).toBe(wrapper.get('textarea').element)
    // The name card folds once a later step is open.
    expect(wrapper.find('input.title').exists()).toBe(false)
    expect(wrapper.get('.folded').text()).toContain('Ohne Namen')
    expect(footerLabel(wrapper)).toBe('Zum Schluss')

    await wrapper.get('textarea').setValue('Anbraten')
    expect(footerLabel(wrapper)).toBe('Nächster Schritt')
  })

  it('opens a folded step by its row', async () => {
    const wrapper = await mountEditor(
      storedDraft(
        { steps: ['Zwiebeln würfeln', 'B'], ingredients: [ing('Zwiebel', 1)] },
        { v: 1, screen: 'steps', active: 1, line: '' },
      ),
    )
    const row = button(wrapper, 'Schritt 1 öffnen')
    expect(row.text()).toContain('Zwiebeln würfeln')
    expect(row.text()).toContain('1 Zutat')

    await row.trigger('click')

    expect(wrapper.get('.step h2').text()).toBe('Schritt 1')
    expect(rowNames(wrapper)).toEqual(['Zwiebel'])
  })

  it('goes to the end without empty steps and back to the steps', async () => {
    const wrapper = await mountEditor(
      storedDraft(
        { title: 'Linsencurry', steps: ['A', ''] },
        { v: 1, screen: 'steps', active: 1, line: '' },
      ),
    )

    await wrapper.get('.footer .next').trigger('click')
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Zum Schluss')
    expect(wrapper.find('.footer .next').exists()).toBe(false)
    expect(wrapper.get('.footer .save').text()).toBe('Speichern')
    expect(wrapper.get('.end h2').text()).toBe('Linsencurry')
    expect(wrapper.get('.summary').text()).toBe('für 4 Portionen · 1 Schritt')
    expect(content()?.steps).toEqual(['A'])
    expect(fake.stores.recipes.draft(draft.id)?.editor).toMatchObject({ screen: 'end' })

    await button(wrapper, 'Zurück zu den Schritten').trigger('click')
    expect(wrapper.get('.step h2').text()).toBe('Schritt 1')
  })

  it('changes the servings within 1 and 100', async () => {
    const wrapper = await mountEditor(storedDraft({ servings: 99 }))
    const more = button(wrapper, 'Eine Portion mehr')

    await more.trigger('click')
    await more.trigger('click')
    wrapper.get('.editor').element.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))

    expect(content()?.servings).toBe(100)
  })
})

describe('RecipeEditor, slip and paste', () => {
  const openSheet = () => document.querySelector<HTMLDialogElement>('dialog[open]')
  const pasteField = (w: Mounted) => w.get<HTMLTextAreaElement>('textarea.lines')
  const countText = (w: Mounted) => w.get('dialog .count').text()
  const slipButton = (w: Mounted) => w.get('.footer button[aria-haspopup="dialog"]')

  async function openPaste(w: Mounted) {
    await w.get('.step button[aria-haspopup="dialog"]').trigger('click')
    await flushPromises()
  }

  it('shows the slip from the bar and opens a step from it', async () => {
    const wrapper = await mountEditor(
      storedDraft(
        {
          steps: ['A', 'B'],
          ingredients: [ing('Zwiebel', 1), ing('Linsen', 2), ing('Zwiebel', 2)],
        },
        { v: 1, screen: 'steps', active: 1, line: '' },
      ),
    )
    const slipButton = wrapper.get('.footer button[aria-haspopup="dialog"]')
    expect(slipButton.text()).toBe('Zettel · 2 Zutaten')
    expect(slipButton.get('.sr-only').text()).toBe('Zutaten')

    await slipButton.trigger('click')
    await flushPromises()
    expect(openSheet()?.querySelector('h2')?.textContent).toBe('Dein Zutaten-Zettel')
    expect(
      [...openSheet()!.querySelectorAll('.row .name')].map((n) =>
        n.textContent?.trim().replace(/\s+/g, ' '),
      ),
    ).toEqual(['Zwiebel · auch Schritt 2', 'Linsen'])

    await button(wrapper, 'Zutaten von Schritt 1 ändern').trigger('click')
    await flushPromises()

    expect(openSheet()).toBeNull()
    expect(wrapper.get('.step h2').text()).toBe('Schritt 1')
    expect(document.activeElement).toBe(wrapper.get('.step textarea').element)
  })

  it('adds pasted lines from the sheet to the open step and keeps them at once', async () => {
    const start = storedDraft({ steps: ['A', 'B'] }, { v: 1, screen: 'steps', active: 1, line: '' })
    vi.useFakeTimers()
    const wrapper = await mountEditor(start)
    const update = vi.spyOn(fake.stores.recipes, 'updateDraft')

    await openPaste(wrapper)
    expect(openSheet()?.querySelector('h2')?.textContent).toBe('Mehrere Zeilen einfügen')
    expect(countText(wrapper)).toBe('Noch keine Zeile erkannt.')
    // The focus starts in the field, not on the close button.
    expect(pasteField(wrapper).attributes('autofocus')).toBeDefined()

    await pasteField(wrapper).setValue('2 EL gelbe Currypaste\n\n250 g rote Linsen')
    expect(countText(wrapper)).toBe('2 Zutaten erkannt.')

    await wrapper.get('dialog .add').trigger('click')
    await flushPromises()

    // Stored without waiting for the delay of typing.
    expect(update).toHaveBeenCalledTimes(1)
    expect(openSheet()).toBeNull()
    expect(rowNames(wrapper)).toEqual(['gelbe Currypaste', 'rote Linsen'])
    expect(wrapper.text()).toContain('2 Zutaten hinzugefügt')
    expect(content()?.ingredients.map((i) => [i.name, i.step])).toEqual([
      ['gelbe Currypaste', 2],
      ['rote Linsen', 2],
    ])
  })

  it('drops list signs and headings of pasted lines', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())

    await openPaste(wrapper)
    await pasteField(wrapper).setValue('- 2 Eier\n1. 200 g Mehl\nZutaten:\n• 3 Zwiebeln\n- ')
    expect(countText(wrapper)).toBe('3 Zutaten erkannt.')
    await wrapper.get('dialog .add').trigger('click')
    await flushPromises()

    expect(content()?.ingredients.map((i) => [i.quantity, i.unit, i.name])).toEqual([
      [2, 'piece', 'Eier'],
      [200, 'g', 'Mehl'],
      [3, 'piece', 'Zwiebeln'],
    ])
  })

  it('reads pasted lines in English with a decimal point', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew(), 'en')

    await openPaste(wrapper)
    await pasteField(wrapper).setValue('1.5 kg potatoes\n0.5 l milk')
    expect(countText(wrapper)).toBe('2 ingredients recognized.')
    expect(wrapper.get('dialog .add').text()).toBe('Add to step 1')
    await wrapper.get('dialog .add').trigger('click')
    await flushPromises()

    expect(content()?.ingredients.map((i) => [i.quantity, i.unit, i.name])).toEqual([
      [1.5, 'kg', 'potatoes'],
      [0.5, 'l', 'milk'],
    ])
  })

  it('names the line that does not fit, adds nothing and stays open', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())

    await openPaste(wrapper)
    await pasteField(wrapper).setValue(`1 Zwiebel\n\n${'x'.repeat(101)}`)
    await wrapper.get('dialog .add').trigger('click')
    await flushPromises()

    expect(openSheet()).not.toBeNull()
    expect(wrapper.get('dialog [role="alert"]').text()).toBe(
      'Zeile 3: Der Name einer Zutat darf höchstens 100 Zeichen haben.',
    )
    expect(countText(wrapper)).toBe('2 Zutaten erkannt.')
    expect(pasteField(wrapper).attributes('aria-invalid')).toBe('true')
    expect(wrapper.find('.ingredients').exists()).toBe(false)
  })

  it('says how many still fit, next to the count, and when the recipe is full', async () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => ing(`z${i}`, 1))
    const wrapper = await mountEditor(
      storedDraft({ steps: [''], ingredients: many(INGREDIENTS_MAX - 2) }),
    )

    await openPaste(wrapper)
    await pasteField(wrapper).setValue('1 Zwiebel\n2 Möhren\n1 Lauch\n1 Sellerie')
    await wrapper.get('dialog .add').trigger('click')

    expect(wrapper.get('dialog [role="alert"]').text()).toBe('Es passen nur noch 2 Zutaten dazu.')
    expect(countText(wrapper)).toBe('4 Zutaten erkannt.')
    expect(content()?.ingredients).toHaveLength(INGREDIENTS_MAX - 2)

    await pasteField(wrapper).setValue('1 Zwiebel\n2 Möhren')
    await wrapper.get('dialog .add').trigger('click')
    await openPaste(wrapper)
    await pasteField(wrapper).setValue('1 Lauch\n1 Sellerie')
    await wrapper.get('dialog .add').trigger('click')

    expect(wrapper.get('dialog [role="alert"]').text()).toBe(
      'Mehr als 100 Zutaten hat ein Rezept nicht.',
    )
    expect(content()?.ingredients).toHaveLength(INGREDIENTS_MAX)
  })

  it('says when no pasted line names an ingredient', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())

    await openPaste(wrapper)
    await wrapper.get('dialog .add').trigger('click')
    expect(wrapper.get('dialog [role="alert"]').text()).toBe('In keiner Zeile steht eine Zutat.')
    expect(countText(wrapper)).toBe('')

    await pasteField(wrapper).setValue('Für den Teig:')
    expect(countText(wrapper)).toBe('Noch keine Zeile erkannt.')
    await wrapper.get('dialog .add').trigger('click')
    expect(wrapper.get('dialog [role="alert"]').text()).toBe('In keiner Zeile steht eine Zutat.')
    expect(openSheet()).not.toBeNull()
  })

  it('keeps the text when the sheet closes, until its ingredients were added', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())

    await openPaste(wrapper)
    await pasteField(wrapper).setValue(`1 Zwiebel\n${'x'.repeat(101)}`)
    await wrapper.get('dialog .add').trigger('click')
    openSheet()!.querySelector<HTMLButtonElement>('button[aria-label="Schließen"]')!.click()
    await flushPromises()
    expect(openSheet()).toBeNull()

    await openPaste(wrapper)
    expect(pasteField(wrapper).element.value).toBe(`1 Zwiebel\n${'x'.repeat(101)}`)
    // A message of before does not come back with it.
    expect(wrapper.find('dialog [role="alert"]').exists()).toBe(false)

    await pasteField(wrapper).setValue('1 Zwiebel\n2 Möhren')
    await wrapper.get('dialog .add').trigger('click')
    await flushPromises()
    await openPaste(wrapper)
    expect(pasteField(wrapper).element.value).toBe('')
  })

  it('shows the slip at the end and goes from there to a step', async () => {
    const wrapper = await mountEditor(
      storedDraft(
        { title: 'Curry', steps: ['A', 'B'], ingredients: [ing('Öl', 2)] },
        { v: 1, screen: 'end', active: 0, line: '' },
      ),
    )

    expect(wrapper.get('.end h3').text()).toBe('Dein Zutaten-Zettel')
    await button(wrapper, 'Zutaten von Schritt 2 ändern').trigger('click')
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Neues Rezept')
    expect(wrapper.get('.step h2').text()).toBe('Schritt 2')
    expect(fake.stores.recipes.draft(draft.id)?.editor).toMatchObject({
      screen: 'steps',
      active: 1,
    })
  })

  it('adds a new line after "ändern" of the step whose ingredient is being corrected', async () => {
    const wrapper = await mountEditor(
      storedDraft({ steps: ['A'], ingredients: [ing('Zwiebel', 1), ing('Öl', 1)] }),
    )

    await button(wrapper, 'Zwiebel, zum Korrigieren antippen').trigger('click')
    expect(lineField(wrapper).element.value).toBe('Zwiebel')
    await slipButton(wrapper).trigger('click')
    await button(wrapper, 'Zutaten von Schritt 1 ändern').trigger('click')
    await flushPromises()

    expect(openSheet()).toBeNull()
    expect(lineField(wrapper).element.value).toBe('')
    await typeLine(wrapper, '2 Knoblauchzehen')

    expect(rowNames(wrapper)).toEqual(['Zwiebel', 'Öl', 'Knoblauchzehen'])
  })

  it('closes the slip but stays in the step when the typed line names no ingredient', async () => {
    const wrapper = await mountEditor(
      storedDraft(
        { steps: ['A', 'B'], ingredients: [ing('Öl', 1)] },
        { v: 1, screen: 'steps', active: 1, line: 'Für die Soße:' },
      ),
    )

    await slipButton(wrapper).trigger('click')
    await button(wrapper, 'Zutaten von Schritt 1 ändern').trigger('click')
    await flushPromises()

    expect(openSheet()).toBeNull()
    expect(openHeading(wrapper)).toBe('Schritt 2')
    expect(errorText(wrapper)).toBe('In dieser Zeile steht keine Zutat.')
    expect(lineField(wrapper).element.value).toBe('Für die Soße:')
  })

  it('opens the right step from the slip after a step was moved', async () => {
    const wrapper = await mountEditor(
      storedDraft(
        { steps: ['A', 'B'], ingredients: [ing('Öl', 1), ing('Salz', 2)] },
        { v: 1, screen: 'steps', active: 1, line: '' },
      ),
    )

    await button(wrapper, 'Schritt nach oben schieben').trigger('click')
    await slipButton(wrapper).trigger('click')
    await flushPromises()
    expect([...openSheet()!.querySelectorAll('.step')].map((h) => h.textContent?.trim())).toEqual([
      'Schritt 1',
      'Schritt 2',
    ])
    await button(wrapper, 'Zutaten von Schritt 2 ändern').trigger('click')
    await flushPromises()

    expect(openHeading(wrapper)).toBe('Schritt 2')
    expect(wrapper.get<HTMLTextAreaElement>('.step textarea').element.value).toBe('A')
    expect(rowNames(wrapper)).toEqual(['Öl'])
  })
})

describe('RecipeEditor, storing the draft', () => {
  it('stores typing 400 ms after the last key, and at once when a field loses the focus', async () => {
    vi.useFakeTimers()
    const wrapper = await mountEditor(fake.stores.recipes.startNew())
    const update = vi.spyOn(fake.stores.recipes, 'updateDraft')

    await wrapper.get('input.title').setValue('Linsen')
    vi.advanceTimersByTime(DRAFT_SAVE_DELAY_MS - 1)
    expect(update).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(update).toHaveBeenCalledTimes(1)

    await wrapper.get('input.title').setValue('Linsencurry')
    await wrapper.get('input.title').trigger('focusout')
    expect(update).toHaveBeenCalledTimes(2)
    expect(content()?.title).toBe('Linsencurry')
  })

  it('says when the draft was kept, and offline that it stays on the device', async () => {
    const wrapper = await mountEditor(storedDraft({ title: 'Linsencurry' }))
    expect(wrapper.get('.status').text()).toMatch(/^Entwurf gesichert · \d\d:\d\d$/)
    expect(wrapper.find('.offline').exists()).toBe(false)

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    await flushPromises()

    expect(wrapper.get('.status').text()).toBe('Offline · Entwurf bleibt auf diesem Gerät')
    expect(wrapper.get('.offline').text()).toContain('Du bist offline')
  })

  /**
   * The editor of a draft last changed 11 minutes before `now` (local time).
   * The clock stays at `now` until afterEach, as the notice names the day.
   */
  async function mountOlderDraft(now: Date) {
    const older = storedDraft(
      { title: 'Linsencurry', steps: ['A', 'B', 'C', ''] },
      { v: 1, screen: 'steps', active: 3, line: '1 Prise' },
    )
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(now)
    return mountEditor({
      ...older,
      updatedAt: new Date(now.getTime() - 11 * 60 * 1000).toISOString(),
    })
  }

  it('opens an older draft where the user was, with a notice', async () => {
    const wrapper = await mountOlderDraft(new Date(2026, 11, 9, 12, 0))

    expect(wrapper.get('[role="status"]').text()).toContain('Entwurf von heute, 11:49')
    expect(wrapper.get('[role="status"]').text()).toContain('Du warst bei Schritt 4.')
    expect(wrapper.get('.step h2').text()).toBe('Schritt 4')
    expect(lineField(wrapper).element.value).toBe('1 Prise')
  })

  it('names yesterday for a draft from just before midnight', async () => {
    const wrapper = await mountOlderDraft(new Date(2026, 11, 9, 0, 4))

    expect(wrapper.get('[role="status"]').text()).toContain('Entwurf von gestern, 23:53')
  })

  it('shows no notice for a draft of a few minutes ago', async () => {
    const wrapper = await mountEditor(storedDraft({ title: 'Linsencurry' }))

    expect(wrapper.find('.notice').exists()).toBe(false)
  })
})

describe('RecipeEditor, leaving', () => {
  it('leaves without a question and throws the draft away when nothing was written', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())

    await button(wrapper, 'Schließen').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('recipes')
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
  })

  it('asks before leaving a written draft, and goes on writing when the sheet closes', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())
    await wrapper.get('input.title').setValue('Linsencurry')

    await button(wrapper, 'Schließen').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(leaveSheet()?.textContent).toContain('Noch nicht gespeichert')
    expect(leaveSheet()?.textContent).toContain(
      'Dein Entwurf „Linsencurry“ bleibt auf diesem Gerät.',
    )
    // Stored before asking, so it is there whatever happens next.
    expect(content()?.title).toBe('Linsencurry')

    await wrapper.get('.continue').trigger('click')
    await flushPromises()
    expect(leaveSheet()).toBeNull()
    expect(router.currentRoute.value.name).toBe('recipe-edit')
  })

  it('keeps the draft and leaves', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())
    await wrapper.get('textarea').setValue('Zwiebeln würfeln')
    await button(wrapper, 'Schließen').trigger('click')
    await flushPromises()

    await wrapper.get('.keep').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipes'))

    expect(content()?.steps).toEqual(['Zwiebeln würfeln'])
  })

  it('throws the draft away and leaves', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())
    await typeLine(wrapper, '1 Zwiebel')
    await router.push('/')
    await flushPromises()

    await wrapper.get('.discard').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
  })

  it('counts a line typed into the field as written', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())
    await lineField(wrapper).setValue('1 Zwie')

    await router.push('/')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(leaveSheet()).not.toBeNull()
  })

  it('asks nothing when a window such as the settings opens over it', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())
    await wrapper.get('input.title').setValue('Linsencurry')

    await router.push('/settings/general')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('settings-general')
    expect(leaveSheet()).toBeNull()
    expect(content()?.title).toBe('Linsencurry')
  })
})

describe('RecipeEditor, a typed line', () => {
  it('goes with the step on "Nächster Schritt"', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())
    await wrapper.get('textarea').setValue('Zwiebeln würfeln')
    await lineField(wrapper).setValue('1 Zwiebel')

    await wrapper.get('.footer .next').trigger('click')
    await flushPromises()

    expect(openHeading(wrapper)).toBe('Schritt 2')
    expect(lineField(wrapper).element.value).toBe('')
    expect(button(wrapper, 'Schritt 1 öffnen').text()).toContain('1 Zutat')
    await wrapper.get('.editor').trigger('focusout')
    expect(content()?.ingredients).toEqual([ing('Zwiebel', 1, { quantity: 1, unit: 'piece' })])
  })

  it('goes with the step when another step opens by its row', async () => {
    const wrapper = await mountEditor(
      storedDraft({ steps: ['A', 'B'] }, { v: 1, screen: 'steps', active: 1, line: '' }),
    )
    await lineField(wrapper).setValue('200 g Mehl')

    await button(wrapper, 'Schritt 1 öffnen').trigger('click')

    expect(openHeading(wrapper)).toBe('Schritt 1')
    expect(button(wrapper, 'Schritt 2 öffnen').text()).toContain('1 Zutat')
  })

  it('goes with the step to the end', async () => {
    const wrapper = await mountEditor(storedDraft({ title: 'Brot', steps: ['Kneten'] }))
    await lineField(wrapper).setValue('500 g Mehl')

    await wrapper.get('.finish').trigger('click')
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Zum Schluss')
    expect(content()?.ingredients.map((i) => i.name)).toEqual(['Mehl'])
  })

  it('keeps the user in the step when it names no ingredient', async () => {
    const wrapper = await mountEditor(
      storedDraft({ steps: ['A', 'B'] }, { v: 1, screen: 'steps', active: 1, line: '' }),
    )
    await lineField(wrapper).setValue('Für den Teig:')

    await wrapper.get('.footer .next').trigger('click')
    await button(wrapper, 'Schritt 1 öffnen').trigger('click')
    await wrapper.get('.finish').trigger('click')
    await flushPromises()

    expect(openHeading(wrapper)).toBe('Schritt 2')
    expect(lineField(wrapper).element.value).toBe('Für den Teig:')
    expect(errorText(wrapper)).toBe('In dieser Zeile steht keine Zutat.')
    expect(document.activeElement).toBe(lineField(wrapper).element)
  })

  it('is added before a tapped ingredient goes into the field to be corrected', async () => {
    const wrapper = await mountEditor(
      storedDraft({ steps: [''], ingredients: [ing('Zwiebel', 1)] }),
    )
    await lineField(wrapper).setValue('200 g Mehl')

    await wrapper.get('.ingredients .edit').trigger('click')

    expect(rowNames(wrapper)).toEqual(['Zwiebel', 'Mehl'])
    expect(lineField(wrapper).element.value).toBe('Zwiebel')
    expect(wrapper.find('.row--correcting').exists()).toBe(true)
  })

  it('stays, and no correction starts, when it names no ingredient', async () => {
    const wrapper = await mountEditor(
      storedDraft({ steps: [''], ingredients: [ing('Zwiebel', 1)] }),
    )
    await lineField(wrapper).setValue('Für den Teig:')

    await wrapper.get('.ingredients .edit').trigger('click')

    expect(lineField(wrapper).element.value).toBe('Für den Teig:')
    expect(wrapper.find('.row--correcting').exists()).toBe(false)
    expect(errorText(wrapper)).toBe('In dieser Zeile steht keine Zutat.')
  })
})

describe('RecipeEditor, corrections', () => {
  it('ends a correction by Escape and keeps the ingredient', async () => {
    const wrapper = await mountEditor(storedDraft({ steps: [''], ingredients: [ing('Salz', 1)] }))
    await wrapper.get('.ingredients .edit').trigger('click')
    await lineField(wrapper).setValue('2 TL Zucker')

    await lineField(wrapper).trigger('keydown', { key: 'Escape' })

    expect(lineField(wrapper).element.value).toBe('')
    expect(wrapper.find('.row--correcting').exists()).toBe(false)
    expect(rowNames(wrapper)).toEqual(['Salz'])
  })

  it('does not store the line of a running correction, so a reload adds nothing twice', async () => {
    const wrapper = await mountEditor(
      storedDraft(
        { steps: [''], ingredients: [ing('Salz', 1)] },
        { v: 1, screen: 'steps', active: 0, line: '' },
      ),
    )
    await wrapper.get('.ingredients .edit').trigger('click')
    await lineField(wrapper).setValue('1 Prise Salz')
    await wrapper.get('textarea').setValue('Salzen')
    await wrapper.get('.editor').trigger('focusout')
    wrapper.unmount()

    const stored = fake.stores.recipes.draft(draft.id)!
    expect(stored.content.steps).toEqual(['Salzen'])
    expect(stored.editor).toMatchObject({ line: '' })
    const again = await mountEditor(stored)
    expect(lineField(again).element.value).toBe('')
    expect(rowNames(again)).toEqual(['Salz'])
  })
})

describe('RecipeEditor, limits', () => {
  const many = (n: number) => Array.from({ length: n }, (_, i) => ing(`z${i}`, 1))

  it('adds no ingredient past 100', async () => {
    const wrapper = await mountEditor(
      storedDraft({ steps: [''], ingredients: many(INGREDIENTS_MAX) }),
    )

    await typeLine(wrapper, '1 Zwiebel')

    expect(errorText(wrapper)).toBe('Mehr als 100 Zutaten hat ein Rezept nicht.')
    expect(lineField(wrapper).element.value).toBe('1 Zwiebel')
  })

  it('says how many pasted lines still fit, and adds none of them', async () => {
    const wrapper = await mountEditor(
      storedDraft({ steps: [''], ingredients: many(INGREDIENTS_MAX - 2) }),
    )

    paste(wrapper, '1 Zwiebel\n2 Möhren\n1 Lauch')
    await flushPromises()

    expect(errorText(wrapper)).toBe('Es passen nur noch 2 Zutaten dazu.')
    expect(rowNames(wrapper)).toHaveLength(INGREDIENTS_MAX - 2)
  })

  it('keeps a line whose name or note is too long in the field', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())

    await typeLine(wrapper, 'x'.repeat(101))
    expect(errorText(wrapper)).toBe('Der Name einer Zutat darf höchstens 100 Zeichen haben.')

    await typeLine(wrapper, `Salz, ${'x'.repeat(201)}`)
    expect(errorText(wrapper)).toBe('Die Notiz einer Zutat darf höchstens 200 Zeichen haben.')
    expect(wrapper.find('.ingredients').exists()).toBe(false)
  })

  it('says why the last of 50 steps goes on to the end', async () => {
    const steps = Array.from({ length: STEPS_MAX }, (_, i) => `S${i + 1}`)
    const wrapper = await mountEditor(
      storedDraft({ steps }, { v: 1, screen: 'steps', active: STEPS_MAX - 1, line: '' }),
    )

    expect(footerLabel(wrapper)).toBe('Zum Schluss')
    expect(wrapper.get('.full').text()).toBe('Mehr als 50 Schritte hat ein Rezept nicht.')

    await button(wrapper, 'Schritt 49 öffnen').trigger('click')
    expect(wrapper.find('.full').exists()).toBe(false)
  })
})

describe('RecipeEditor, opening again', () => {
  it('opens step 1 when the stored step is not there', async () => {
    const wrapper = await mountEditor(
      storedDraft({ steps: ['A', 'B'] }, { v: 1, screen: 'steps', active: 5, line: '' }),
    )

    expect(openHeading(wrapper)).toBe('Schritt 1')
  })

  it('shows no notice for an older draft left at the end', async () => {
    const older = storedDraft(
      { title: 'Linsencurry', steps: ['A', 'B'] },
      { v: 1, screen: 'end', active: 0, line: '' },
    )
    const wrapper = await mountEditor({
      ...older,
      updatedAt: new Date(Date.now() - 11 * 60 * 1000).toISOString(),
    })

    await button(wrapper, 'Zurück zu den Schritten').trigger('click')

    expect(openHeading(wrapper)).toBe('Schritt 1')
    expect(wrapper.find('.notice').exists()).toBe(false)
  })

  it('gives a folded step and the folded name their text as description', async () => {
    const wrapper = await mountEditor(
      storedDraft(
        { title: 'Linsencurry', steps: ['Zwiebeln würfeln', 'B'], ingredients: [ing('a', 1)] },
        { v: 1, screen: 'steps', active: 1, line: '' },
      ),
    )
    const described = (label: string) =>
      button(wrapper, label)
        .attributes('aria-describedby')!
        .split(' ')
        .map((id) => document.getElementById(id)?.textContent)

    expect(described('Schritt 1 öffnen')).toEqual(['Zwiebeln würfeln', '1 Zutat: a'])
    expect(described('Name und Portionen ändern')).toEqual(['Linsencurry', 'für 4 Portionen'])
  })
})

describe('RecipeEditor, leaving more ways', () => {
  it('throws a stored draft without input away, without a question', async () => {
    const wrapper = await mountEditor(storedDraft({}))

    await button(wrapper, 'Schließen').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('recipes')
    expect(fake.stores.recipes.draft(draft.id)).toBeNull()
  })

  it('throws a draft without input away when the editor goes without its guard', async () => {
    const empty = await mountEditor(fake.stores.recipes.startNew())
    const emptyId = draft.id
    await router.push('/settings/general')
    empty.unmount()
    // Once the device is read: another tab may have stored a newer one.
    await flushPromises()
    expect(fake.stores.recipes.draft(emptyId)).toBeNull()

    const written = await mountEditor(fake.stores.recipes.startNew())
    await written.get('input.title').setValue('Linsencurry')
    written.unmount()
    expect(fake.stores.recipes.draft(draft.id)?.content.title).toBe('Linsencurry')
  })

  it('replaces its history entry when the draft is kept on the way elsewhere', async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew())
    await wrapper.get('input.title').setValue('Linsencurry')
    await router.push('/')
    await flushPromises()

    await wrapper.get('.keep').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')

    router.back()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('recipes')
  })

  it("asks on the browser's back, stays on Weiterschreiben and goes back on Behalten", async () => {
    const wrapper = await mountEditor(fake.stores.recipes.startNew(), 'de', true)
    await wrapper.get('input.title').setValue('Linsencurry')

    router.back()
    await vi.waitFor(() => expect(leaveSheet()).not.toBeNull())
    await wrapper.get('.continue').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('recipe-edit')
    expect(leaveSheet()).toBeNull()

    router.back()
    await vi.waitFor(() => expect(leaveSheet()).not.toBeNull())
    const length = window.history.length
    await wrapper.get('.keep').trigger('click')
    await vi.waitFor(() => expect(router.currentRoute.value.name).toBe('recipes'))

    // Went back: no new entry, the editor is ahead.
    expect(window.history.length).toBe(length)
    expect(window.history.state.forward).toBe(`/recipes/${draft.id}/edit`)
  })
})
