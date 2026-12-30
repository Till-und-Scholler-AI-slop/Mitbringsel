import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

import { useToastsStore } from '@/stores/toasts'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { RecipeDraft } from '@/services/recipeContent'
import { STEP_TEXT_MAX, STEPS_MAX } from '@/services/recipeEditor'
import type { RecipeContent } from '@/types/api'

import { ing, mountEditor, storedDraft } from './editorHarness'

// Splitting a pasted text into steps (#650): the card under the text, and the
// way back.

let fake: FakeStoresContext
let draft: RecipeDraft

beforeEach(() => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {})
  fake = createFakeStores()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

const LASAGNE: Partial<RecipeContent> = {
  title: 'Lasagne',
  steps: ['', 'Backen'],
  ingredients: [ing('Zimt', 1), ing('Tomaten', 1), ing('rote Linsen', 1), ing('Käse', 2)],
}
const TEXT = 'Linsen waschen\n\nTomaten zugeben\n\nMit Käse bestreuen'
const PARTS = TEXT.split('\n\n')

async function mountSteps(
  content: Partial<RecipeContent> = LASAGNE,
  { active = 0, locale = 'de' as 'de' | 'en' } = {},
) {
  draft = storedDraft(fake, content, { v: 1, screen: 'steps', active, line: '' })
  return (await mountEditor(fake, draft, locale, { withToasts: true })).wrapper
}

type Mounted = Awaited<ReturnType<typeof mountSteps>>

const field = (w: Mounted) => w.get<HTMLTextAreaElement>('textarea.text').element
const card = (w: Mounted) => w.find('.offer')
const says = (w: Mounted) =>
  card(w)
    .findAll('p')
    .map((p) => p.text())
const buttons = (w: Mounted) =>
  card(w)
    .findAll('button')
    .map((b) => b.text())
const heading = (w: Mounted) => w.get<HTMLElement>('h2.heading').element
const toasts = () => useToastsStore(fake.pinia).toasts
const undoButton = (w: Mounted) =>
  w.findAll<HTMLElement>('button').find((b) => b.text() === 'Rückgängig')

function event(type: string, init: Record<string, unknown> = {}) {
  return Object.assign(new Event(type, { bubbles: true }), init)
}

/** What the browser puts in: over the selection, as far as `maxlength` lets it. */
function insert(el: HTMLTextAreaElement, data: string) {
  const { value, selectionStart: from, selectionEnd: to } = el
  const room = el.maxLength - (value.length - (to - from))
  const taken = data.replaceAll('\r\n', '\n').slice(0, room)
  if (taken === '' && from === to) return
  el.value = value.slice(0, from) + taken + value.slice(to)
  el.setSelectionRange(from + taken.length, from + taken.length)
  el.dispatchEvent(event('input', { inputType: 'insertText' }))
}

async function paste(w: Mounted, data: string) {
  const el = field(w)
  el.focus()
  el.dispatchEvent(event('paste', { clipboardData: { getData: () => data } }))
  el.dispatchEvent(event('beforeinput', { inputType: 'insertFromPaste', data }))
  insert(el, data)
  await settle()
}

// usePastedSteps looks a task later whether a full field took anything.
async function settle() {
  await new Promise((resolve) => setTimeout(resolve))
  await flushPromises()
}

async function type(w: Mounted, text: string) {
  await w.get('textarea.text').setValue(text)
  await flushPromises()
}

/** `detail` 0 is a key, 1 a finger or a mouse. */
async function press(el: HTMLElement, detail = 1) {
  el.focus()
  el.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
  await flushPromises()
}
const pressIn = (w: Mounted, label: string, detail = 1) =>
  press(
    card(w)
      .findAll<HTMLElement>('button')
      .find((b) => b.text() === label)!.element,
    detail,
  )

async function stored(w: Mounted) {
  await w.get('.editor').trigger('focusout')
  return fake.stores.recipes.draft(draft.id)!.content
}
const placesIn = (c: RecipeContent) => c.ingredients.map((i) => `${i.name} ${i.step}`)

describe('RecipeEditor, splitting a pasted text', () => {
  it('offers to split a text with several steps and leaves it as it is until then', async () => {
    const wrapper = await mountSteps()
    expect(card(wrapper).exists()).toBe(false)

    await paste(wrapper, TEXT)

    expect(says(wrapper)).toEqual([
      '3 Absätze eingefügt',
      'Zutaten kommen zu dem Schritt, der sie nennt.',
    ])
    expect(buttons(wrapper)).toEqual(['In 3 Schritte teilen', 'So lassen'])
    expect(wrapper.get('.step p.sr-only[aria-live]').text()).toBe('3 Absätze eingefügt')
    expect(document.activeElement).toBe(field(wrapper))
    expect((await stored(wrapper)).steps).toEqual([TEXT, 'Backen'])
  })

  it('says it in English, without a word on ingredients if there are none', async () => {
    const wrapper = await mountSteps({ title: 'Lasagne', steps: [''] }, { locale: 'en' })

    await paste(wrapper, '1. Wash\n2. Cook')

    expect(says(wrapper)).toEqual(['Pasted 2 paragraphs'])
    expect(buttons(wrapper)).toEqual(['Split into 2 steps', 'Keep as is'])
    await pressIn(wrapper, 'Split into 2 steps')
    expect(toasts()).toMatchObject([{ text: 'Split into 2 steps', detail: null }])
  })

  it('makes a step of each part, with the ingredients it names', async () => {
    const wrapper = await mountSteps()
    await paste(wrapper, TEXT)

    await pressIn(wrapper, 'In 3 Schritte teilen')

    const content = await stored(wrapper)
    expect(content.steps).toEqual([...PARTS, 'Backen'])
    expect(placesIn(content)).toEqual(['Zimt 1', 'rote Linsen 1', 'Tomaten 2', 'Käse 4'])
    expect(card(wrapper).exists()).toBe(false)
    expect(field(wrapper).value).toBe(PARTS[0])
    expect(toasts()).toMatchObject([
      {
        text: 'In 3 Schritte geteilt',
        detail: '1 Zutat kommt im Text nicht vor, sie steht bei Schritt 1.',
        timed: false,
      },
    ])
    expect(document.activeElement).toBe(heading(wrapper))
  })

  it.each([
    [['Linsen'], 'Schau kurz, ob die Zutaten stimmen.'],
    [['Zimt', 'Anis'], '2 Zutaten kommen im Text nicht vor, sie stehen bei Schritt 2.'],
  ])('says what to check: %s', async (names, detail) => {
    const wrapper = await mountSteps(
      { title: 'x', steps: ['Vorher', ''], ingredients: names.map((name) => ing(name, 2)) },
      { active: 1 },
    )
    await paste(wrapper, TEXT)
    await pressIn(wrapper, 'In 3 Schritte teilen')

    expect(toasts()).toMatchObject([{ detail }])
  })

  it.each([
    [0, 'the text'],
    [1, 'the heading'],
  ])('takes all of it back, and gives the focus to its place (detail %i: %s)', async (detail) => {
    const wrapper = await mountSteps()
    await paste(wrapper, TEXT)
    const before = JSON.parse(JSON.stringify(await stored(wrapper)))

    await pressIn(wrapper, 'In 3 Schritte teilen', detail)
    const undo = undoButton(wrapper)!.element
    expect(document.activeElement === undo).toBe(detail === 0)
    // The Enter that split the text is up again.
    undo.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter', bubbles: true }))
    await press(undo, detail)

    expect(await stored(wrapper)).toEqual(before)
    expect(card(wrapper).exists()).toBe(false)
    expect(document.activeElement).toBe(detail === 0 ? field(wrapper) : heading(wrapper))
  })

  it('gives the focus to the text when the message is closed with a key', async () => {
    const wrapper = await mountSteps()
    await paste(wrapper, TEXT)
    await pressIn(wrapper, 'In 3 Schritte teilen', 0)

    await press(wrapper.get<HTMLElement>('.toast .close').element, 0)

    expect(toasts()).toEqual([])
    expect(document.activeElement).toBe(field(wrapper))
  })

  it('leaves the text with "So lassen"', async () => {
    const wrapper = await mountSteps()
    await paste(wrapper, TEXT)

    await pressIn(wrapper, 'So lassen')

    expect(card(wrapper).exists()).toBe(false)
    expect(field(wrapper).value).toBe(TEXT)
    expect(document.activeElement).toBe(field(wrapper))
    await type(wrapper, `${TEXT}\n\nEnde`)
    expect(card(wrapper).exists()).toBe(false)
  })

  it('splits the whole text of the step, not only what was pasted', async () => {
    const wrapper = await mountSteps({ title: 'x', steps: ['Ofen vorheizen\n\n'] })
    field(wrapper).setSelectionRange(16, 16)

    await paste(wrapper, 'a\n\nb')

    expect(buttons(wrapper)[0]).toBe('In 3 Schritte teilen')
  })

  it('counts again when the text changes, and goes with less than two parts', async () => {
    const wrapper = await mountSteps()
    await paste(wrapper, TEXT)

    await type(wrapper, 'a\n\nb')
    expect(says(wrapper)[0]).toBe('2 Absätze eingefügt')
    await type(wrapper, 'a')
    expect(card(wrapper).exists()).toBe(false)
    await type(wrapper, 'a\n\nb')
    expect(card(wrapper).exists()).toBe(false)
  })

  it('stays with its step when that is moved, and goes when another one is opened', async () => {
    const wrapper = await mountSteps({ title: 'x', steps: ['', 'Vorheizen\n\nBacken'] })
    await paste(wrapper, TEXT)

    await wrapper.get('[aria-label="Schritt nach unten schieben"]').trigger('click')
    await flushPromises()
    expect(card(wrapper).exists()).toBe(true)
    await wrapper.get('.steps button').trigger('click')
    await flushPromises()
    expect(card(wrapper).exists()).toBe(false)
  })

  it('offers nothing for one paragraph, for typing, or for what the browser brings back', async () => {
    const wrapper = await mountSteps()
    await paste(wrapper, 'Linsen waschen. Tomaten zugeben.')
    expect(card(wrapper).exists()).toBe(false)

    for (const text of ['a.', 'a.\n', 'a.\n\n', 'a.\n\nb']) await type(wrapper, text)
    expect(card(wrapper).exists()).toBe(false)

    field(wrapper).dispatchEvent(event('beforeinput', { inputType: 'historyUndo', data: null }))
    await type(wrapper, TEXT)
    expect(card(wrapper).exists()).toBe(false)
  })

  it('notices a text that comes without a paste event', async () => {
    const wrapper = await mountSteps()
    // Not even its data is known, as for a word being put together.
    await type(wrapper, TEXT)
    expect(buttons(wrapper)[0]).toBe('In 3 Schritte teilen')
  })
})

describe('RecipeEditor, pasting more than a step holds', () => {
  const LONG = [1, 2, 3].map((n) => `Teil ${n} ${'x'.repeat(900)}`)

  it('says that the end is missing and brings it back by splitting', async () => {
    const wrapper = await mountSteps()

    await paste(wrapper, LONG.join('\r\n\r\n'))

    expect(field(wrapper).value).toHaveLength(STEP_TEXT_MAX)
    expect(says(wrapper)).toEqual([
      'Zu lang für einen Schritt',
      'Hier fehlt das Ende. In 3 Schritte geteilt passt alles.',
      'Zutaten kommen zu dem Schritt, der sie nennt.',
    ])
    expect(wrapper.get('.step p.sr-only[aria-live]').text()).toBe(
      'Zu lang für einen Schritt. Hier fehlt das Ende. In 3 Schritte geteilt passt alles.',
    )
    const before = JSON.parse(JSON.stringify(await stored(wrapper)))
    await pressIn(wrapper, 'In 3 Schritte teilen')
    expect((await stored(wrapper)).steps).toEqual([...LONG, 'Backen'])
    await press(undoButton(wrapper)!.element)
    expect(await stored(wrapper)).toEqual(before)
  })

  it('keeps what stands around the pasted text', async () => {
    const wrapper = await mountSteps({ title: 'x', steps: ['Anfang\n\nalt\n\nSchluss'] })
    field(wrapper).setSelectionRange(8, 11)

    await paste(wrapper, LONG.join('\n\n'))
    await pressIn(wrapper, 'In 5 Schritte teilen')

    expect((await stored(wrapper)).steps).toEqual(['Anfang', ...LONG, 'Schluss'])
  })

  it('ends with the first change and comes back with the next paste', async () => {
    const wrapper = await mountSteps()
    await paste(wrapper, LONG.join('\n\n'))

    await type(wrapper, field(wrapper).value.slice(0, -1))
    expect(card(wrapper).exists()).toBe(false)
    field(wrapper).select()
    await paste(wrapper, LONG.join('\n\n'))
    expect(says(wrapper)[0]).toBe('Zu lang für einen Schritt')
  })

  it('says it too if the field was full already and took nothing', async () => {
    const wrapper = await mountSteps({ title: 'x', steps: ['x'.repeat(STEP_TEXT_MAX)] })

    await paste(wrapper, 'noch etwas')

    expect(says(wrapper)[0]).toBe('Zu lang für einen Schritt')
  })

  it('says it for a text without a paste event', async () => {
    const wrapper = await mountSteps()
    const data = LONG.join('\n\n')

    field(wrapper).dispatchEvent(event('beforeinput', { inputType: 'insertText', data }))
    insert(field(wrapper), data)
    await settle()

    await pressIn(wrapper, 'In 3 Schritte teilen')
    expect((await stored(wrapper)).steps).toEqual([...LONG, 'Backen'])
  })

  it.each([
    ['one long paragraph', 'y'.repeat(STEP_TEXT_MAX + 1)],
    ['a long one among others', `a\n\n${'y'.repeat(STEP_TEXT_MAX + 1)}\n\nb`],
  ])('does not split %s, and says that its end is missing', async (_, text) => {
    const wrapper = await mountSteps()

    await paste(wrapper, text)

    expect(says(wrapper)).toEqual([
      'Zu lang für einen Schritt',
      'Hier fehlt das Ende. Ein Schritt hat höchstens 2000 Zeichen.',
    ])
    expect(buttons(wrapper)).toEqual(['OK'])
  })

  it('does not promise the end if the field took something else', async () => {
    const wrapper = await mountSteps()
    const el = field(wrapper)
    el.dispatchEvent(event('beforeinput', { inputType: 'insertFromDrop', data: LONG.join('\n\n') }))
    await type(wrapper, `anders ${LONG.join('\n\n')}`.slice(0, STEP_TEXT_MAX))

    expect(buttons(wrapper)).toEqual(['OK'])
  })
})

describe('RecipeEditor, splitting without enough room', () => {
  const steps = (count: number) => ['', ...Array<string>(count - 1).fill('x')]

  it.each([
    [
      STEPS_MAX - 1,
      'Ein Rezept hat höchstens 50 Schritte, 1 ist noch frei. Der Text bleibt zusammen.',
    ],
    [STEPS_MAX, 'Ein Rezept hat höchstens 50 Schritte. Der Text bleibt zusammen.'],
  ])('explains it with %i steps', async (count, text) => {
    const wrapper = await mountSteps({ title: 'x', steps: steps(count) })

    await paste(wrapper, TEXT)

    expect(says(wrapper)).toEqual(['3 Absätze, aber zu wenig Platz', text])
    expect(buttons(wrapper)).toEqual(['OK'])
    await pressIn(wrapper, 'OK')
    expect(card(wrapper).exists()).toBe(false)
    expect(document.activeElement).toBe(field(wrapper))
    expect((await stored(wrapper)).steps![0]).toBe(TEXT)
  })

  it('splits as far as the limit allows', async () => {
    const wrapper = await mountSteps({ title: 'x', steps: steps(STEPS_MAX - 2) })
    await paste(wrapper, TEXT)
    await pressIn(wrapper, 'In 3 Schritte teilen')
    expect((await stored(wrapper)).steps).toHaveLength(STEPS_MAX)
  })

  it('says that the end is missing as well if it is', async () => {
    const wrapper = await mountSteps({ title: 'x', steps: steps(STEPS_MAX) })
    await paste(wrapper, `${'x'.repeat(1500)}\n\n${'y'.repeat(1500)}`)
    expect(says(wrapper)).toEqual([
      'Zu lang für einen Schritt',
      'Hier fehlt das Ende. Zum Teilen ist zu wenig Platz: Ein Rezept hat höchstens 50 Schritte.',
    ])
  })
})

describe('RecipeEditor, the message after splitting', () => {
  async function split() {
    const wrapper = await mountSteps()
    await paste(wrapper, TEXT)
    await pressIn(wrapper, 'In 3 Schritte teilen')
    expect(toasts()).toHaveLength(1)
    return wrapper
  }

  it('stays without an end of its own', async () => {
    const wrapper = await mountSteps()
    await paste(wrapper, TEXT)
    vi.useFakeTimers()
    await pressIn(wrapper, 'In 3 Schritte teilen')
    vi.advanceTimersByTime(60 * 1000)
    expect(toasts()).toHaveLength(1)
  })

  it.each<[string, (w: Mounted) => Promise<void>]>([
    ['the text is changed', (w) => type(w, 'neu')],
    ['something is typed in the ingredient field', (w) => w.get('input.line').setValue('2 E')],
    ['an ingredient is corrected', (w) => w.get('.ingredients .edit').trigger('click')],
    ['another step is opened', (w) => w.get('.steps .named').trigger('click')],
    ['a step is deleted', (w) => w.get('[aria-label="Schritt löschen"]').trigger('click')],
  ])('ends when %s', async (_, act) => {
    const wrapper = await split()
    await act(wrapper)
    await flushPromises()
    expect(toasts().filter((toast) => toast.text === 'In 3 Schritte geteilt')).toEqual([])
  })

  it('ends when the editor is left', async () => {
    const wrapper = await split()
    wrapper.unmount()
    expect(toasts()).toEqual([])
  })

  it('takes a running correction over first', async () => {
    const wrapper = await mountSteps()
    await paste(wrapper, TEXT)
    await wrapper.findAll('.ingredients .edit')[1]!.trigger('click')
    await wrapper.get('input.line').setValue('500 g Tomaten')

    await pressIn(wrapper, 'In 3 Schritte teilen')

    const content = await stored(wrapper)
    expect(placesIn(content)).toEqual(['Zimt 1', 'rote Linsen 1', 'Tomaten 2', 'Käse 4'])
    expect(content.ingredients[2]!.quantity).toBe(500)
    expect(wrapper.get<HTMLInputElement>('input.line').element.value).toBe('')
  })

  it('keeps the text together while the corrected line names no ingredient', async () => {
    const wrapper = await mountSteps()
    await paste(wrapper, TEXT)
    await wrapper.findAll('.ingredients .edit')[1]!.trigger('click')
    await wrapper.get('input.line').setValue('')

    await pressIn(wrapper, 'In 3 Schritte teilen')

    expect((await stored(wrapper)).steps).toHaveLength(2)
    expect(card(wrapper).exists()).toBe(true)
    expect(document.activeElement).toBe(wrapper.get('input.line').element)
  })
})
