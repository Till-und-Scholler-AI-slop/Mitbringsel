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

async function paste(w: Mounted, data: string, clipboard = data) {
  const el = field(w)
  el.focus()
  el.dispatchEvent(event('paste', { clipboardData: { getData: () => clipboard } }))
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

  it.each([
    ['a finger', 1],
    ['a key', 0],
  ])('says it again after "Rückgängig" with %s, and brings the end back', async (_, detail) => {
    const wrapper = await mountSteps()
    await paste(wrapper, LONG.join('\n\n'))
    const said = says(wrapper)
    // The region holds the same text before: only a change is spoken.
    const region = wrapper.get('.step p.sr-only[aria-live]').element
    let spoken: (string | null)[] = []
    const observer = new MutationObserver(() => spoken.push(region.textContent))
    observer.observe(region, { childList: true, characterData: true, subtree: true })
    // Twice, as the card that came back can be used and undone as well.
    for (let round = 0; round < 2; round++) {
      await pressIn(wrapper, 'In 3 Schritte teilen', detail)
      expect(card(wrapper).exists()).toBe(false)
      spoken = []

      await press(undoButton(wrapper)!.element, detail)
      await settle()

      expect(field(wrapper).value).toHaveLength(STEP_TEXT_MAX)
      expect(says(wrapper)).toEqual(said)
      expect(spoken.at(-1)).toBe(said.slice(0, 2).join('. '))
      expect(document.activeElement).toBe(detail === 0 ? field(wrapper) : heading(wrapper))
    }
    observer.disconnect()

    await pressIn(wrapper, 'In 3 Schritte teilen')
    expect((await stored(wrapper)).steps).toEqual([...LONG, 'Backen'])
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

describe('RecipeEditor, pasting into a text that lacks its end', () => {
  // Every word is another one, as the place of the cut is known by its words.
  const words = (n: number) => Array.from({ length: 170 }, (_, i) => `w${n}${100 + i}`).join(' ')
  const LONG = [1, 2, 3].map((n) => `Teil ${n} ${words(n)}`.slice(0, 860))
  const ALL = LONG.join('\n\n')
  const ENDS_MISSING = [
    'Zu lang für einen Schritt',
    'Hier fehlt das Ende. Ein Schritt hat höchstens 2000 Zeichen.',
  ]

  async function mountCut(content: Partial<RecipeContent> = { title: 'x', steps: ['', 'Ende'] }) {
    const wrapper = await mountSteps(content)
    await paste(wrapper, ALL)
    expect(field(wrapper).value).toHaveLength(STEP_TEXT_MAX)
    return wrapper
  }

  it('keeps the missing end when more is pasted after it', async () => {
    const wrapper = await mountCut()

    await paste(wrapper, '\n\nZweiter A\n\nZweiter B')
    expect(says(wrapper)[1]).toBe('Hier fehlt das Ende. In 5 Schritte geteilt passt alles.')
    await paste(wrapper, '\n\nDritter')

    await pressIn(wrapper, 'In 6 Schritte teilen')
    expect((await stored(wrapper)).steps).toEqual([
      ...LONG,
      'Zweiter A',
      'Zweiter B',
      'Dritter',
      'Ende',
    ])
  })

  it.each<[string, (w: Mounted) => Promise<unknown> | void]>([
    ['at once', () => {}],
    ['after "So lassen"', (w) => pressIn(w, 'So lassen')],
    [
      'after "Rückgängig"',
      async (w) => {
        await pressIn(w, 'In 3 Schritte teilen')
        await press(undoButton(w)!.element)
      },
    ],
    [
      'after another step was open',
      async (w) => {
        await w.get('.steps button').trigger('click')
        await flushPromises()
        await w.get('.steps button').trigger('click')
        await flushPromises()
      },
    ],
  ])('takes the same text once more as the same text, %s', async (_, act) => {
    const wrapper = await mountCut()
    await act(wrapper)
    const el = field(wrapper)
    el.setSelectionRange(el.value.length, el.value.length)

    await paste(wrapper, ALL)

    await pressIn(wrapper, 'In 3 Schritte teilen')
    expect((await stored(wrapper)).steps).toEqual([...LONG, 'Ende'])
  })

  it.each<[string, (el: HTMLTextAreaElement, w: Mounted) => Promise<void> | void, string]>([
    ['over a selection', (el) => el.setSelectionRange(0, 4), 'a\n\nb\n\n'],
    ['at the start', (el) => el.setSelectionRange(0, 0), 'a\n\nb'],
    ['after the first change', (el, w) => type(w, el.value.slice(0, -1)), '\n\na\n\nb'],
    // It fits, but the end is still not there.
    ['over a longer selection', (el) => el.setSelectionRange(0, 400), 'a\n\nb\n\n'],
  ])('says that the end is missing when pasting %s', async (_, prepare, data) => {
    const wrapper = await mountCut()
    await prepare(field(wrapper), wrapper)

    await paste(wrapper, data)

    expect(says(wrapper)).toEqual(ENDS_MISSING)
    expect(buttons(wrapper)).toEqual(['OK'])
  })

  it('says it again, and in view, if the card was there already', async () => {
    const wrapper = await mountCut()
    // The first paste has scrolled by then.
    await settle()
    const scroll = vi.fn()
    card(wrapper).element.scrollIntoView = scroll
    field(wrapper).setSelectionRange(0, 4)

    await paste(wrapper, 'Der erste Teil')

    expect(wrapper.get('.step p.sr-only[aria-live]').text()).toBe(ENDS_MISSING.join('. '))
    await settle()
    expect(scroll).toHaveBeenCalledOnce()
  })

  it('does not promise the end of a full text from before it was opened', async () => {
    const wrapper = await mountSteps({ title: 'x', steps: [ALL.slice(0, STEP_TEXT_MAX)] })
    await paste(wrapper, '\n\na\n\nb')
    expect(says(wrapper)).toEqual(ENDS_MISSING)
  })

  it('forgets the end once all of the text is replaced, or the browser took the paste back', async () => {
    const wrapper = await mountCut({ title: 'x', steps: ['Anfang\n\n'] })
    field(wrapper).select()
    await paste(wrapper, TEXT)
    expect(says(wrapper)[0]).toBe('3 Absätze eingefügt')

    await type(wrapper, 'Anfang\n\n')
    await paste(wrapper, ALL)
    field(wrapper).dispatchEvent(event('beforeinput', { inputType: 'historyUndo', data: null }))
    await type(wrapper, 'Anfang\n\n')
    await paste(wrapper, ALL)
    expect(buttons(wrapper)[0]).toBe('In 4 Schritte teilen')
  })

  it('offers to split again once the place of the cut was changed by hand', async () => {
    const wrapper = await mountCut()
    await type(wrapper, `${LONG[0]}\n\n`)
    await paste(wrapper, 'a\n\nb')
    expect(buttons(wrapper)[0]).toBe('In 3 Schritte teilen')
  })

  it('says it for a word in progress that becomes a long text', async () => {
    const wrapper = await mountSteps()
    const el = field(wrapper)
    await type(wrapper, 'Lin')
    el.dispatchEvent(event('beforeinput', { inputType: 'insertCompositionText', data: ALL }))
    await type(wrapper, ALL.slice(0, STEP_TEXT_MAX))
    expect(says(wrapper)).toEqual(ENDS_MISSING)

    // And it stays known, also for a text that fits.
    el.setSelectionRange(0, 400)
    await paste(wrapper, 'a\n\nb\n\n')
    expect(says(wrapper)).toEqual(ENDS_MISSING)
  })

  it('takes the text from the input if the clipboard tells nothing', async () => {
    const wrapper = await mountSteps()
    await paste(wrapper, ALL, '')
    expect(buttons(wrapper)[0]).toBe('In 3 Schritte teilen')
  })

  it('says that the end is missing if neither tells anything', async () => {
    const wrapper = await mountSteps()
    const el = field(wrapper)
    el.dispatchEvent(event('paste', { clipboardData: { getData: () => '' } }))
    el.dispatchEvent(event('beforeinput', { inputType: 'insertFromPaste', data: null }))
    insert(el, ALL)
    await settle()
    expect(says(wrapper)).toEqual(ENDS_MISSING)
  })

  it('does not count white space at the end as missing', async () => {
    const wrapper = await mountSteps({ title: 'x', steps: [''] })
    const text = `a\n\n${'x'.repeat(STEP_TEXT_MAX - 4)}`
    await paste(wrapper, `${text}\n\n`)
    expect(says(wrapper)).toEqual(['2 Absätze eingefügt'])
    await pressIn(wrapper, 'So lassen')
    await paste(wrapper, '\n')
    expect(card(wrapper).exists()).toBe(false)
  })

  it('knows the end of a text with other line breaks', async () => {
    const wrapper = await mountSteps({ title: 'x', steps: ['', 'Ende'] })
    await paste(wrapper, LONG.join('\u2028\u2028'))
    await pressIn(wrapper, 'In 3 Schritte teilen')
    expect((await stored(wrapper)).steps).toEqual([...LONG, 'Ende'])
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

  it('stays when Ctrl+Z finds nothing to undo', async () => {
    const wrapper = await split()
    const el = field(wrapper)
    el.dispatchEvent(event('beforeinput', { inputType: 'historyUndo', data: null }))
    el.dispatchEvent(event('input', { inputType: 'historyUndo' }))
    await flushPromises()
    expect(toasts()).toHaveLength(1)

    el.value = 'was anderes'
    el.dispatchEvent(event('input', { inputType: 'historyUndo' }))
    await flushPromises()
    expect(toasts()).toEqual([])
  })

  it('takes a word in progress along when the button does not take the focus', async () => {
    const wrapper = await mountSteps()
    await paste(wrapper, TEXT)
    const el = field(wrapper)
    el.addEventListener('blur', () => el.dispatchEvent(event('compositionend')), { once: true })
    el.dispatchEvent(event('compositionstart'))
    el.value = `${TEXT}n`

    card(wrapper)
      .get('button')
      .element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
    await flushPromises()

    expect((await stored(wrapper)).steps).toEqual([PARTS[0], PARTS[1], `${PARTS[2]}n`, 'Backen'])
    expect(toasts()).toHaveLength(1)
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
