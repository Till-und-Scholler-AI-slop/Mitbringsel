import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

import { useToastsStore } from '@/stores/toasts'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { RecipeDraft } from '@/services/recipeContent'
import type { RecipeContent } from '@/types/api'

import { ing, mountEditor, storedDraft } from './editorHarness'

// Moving an ingredient to another step while it is corrected (#651), and the
// folded steps that name their ingredients.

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
  steps: ['Linsen waschen', 'Tomaten zugeben', 'Béchamel rühren'],
  ingredients: [
    ing('Linsen', 1),
    ing('Butter', 1, { quantity: 50, unit: 'g' }),
    ing('Zwiebeln', 1, { quantity: 2 }),
    ing('Tomaten', 2),
  ],
}

async function mountSteps(
  content: Partial<RecipeContent> = LASAGNE,
  { active = 0, locale = 'de' as 'de' | 'en', withToasts = true } = {},
) {
  draft = storedDraft(fake, content, { v: 1, screen: 'steps', active, line: '' })
  return (await mountEditor(fake, draft, locale, { withToasts })).wrapper
}

type Mounted = Awaited<ReturnType<typeof mountSteps>>

const lineField = (w: Mounted) => w.get<HTMLInputElement>('input.line')
const rows = (w: Mounted) => w.findAll<HTMLElement>('.ingredients .edit')
const names = (w: Mounted) => w.findAll('.ingredients .name').map((n) => n.text())
const folded = (w: Mounted) => w.findAll('.steps .named').map((n) => n.text())
const targets = (w: Mounted) => w.findAll<HTMLElement>('.move button')
const pasteButton = (w: Mounted) =>
  w.findAll<HTMLElement>('button').find((b) => b.text() === 'Mehrere Zeilen einfügen')!
const toasts = () => useToastsStore(fake.pinia)
const steps = () =>
  fake.stores.recipes.draft(draft.id)!.content.ingredients.map((i) => `${i.name} ${i.step}`)

async function correct(w: Mounted, name: string) {
  await rows(w)[names(w).indexOf(name)]!.trigger('click')
}

/** `detail` 0 is a key, 1 a finger or a mouse. */
async function moveTo(w: Mounted, step: number, detail = 1) {
  const target = targets(w).find((b) => b.attributes('aria-label') === `Zu Schritt ${step}`)!
  target.element.focus()
  target.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
  await flushPromises()
}

async function store(w: Mounted) {
  await w.get('.editor').trigger('focusout')
}

describe('RecipeEditor, moving an ingredient to another step', () => {
  it('offers the numbers of the other steps while an ingredient is corrected', async () => {
    const wrapper = await mountSteps(LASAGNE, { active: 1 })
    expect(wrapper.find('.move').exists()).toBe(false)
    expect(pasteButton(wrapper).isVisible()).toBe(true)

    await correct(wrapper, 'Tomaten')

    const group = wrapper.get('.move')
    expect(group.attributes('role')).toBe('group')
    expect(document.getElementById(group.attributes('aria-labelledby')!)?.textContent).toBe(
      'In einen anderen Schritt',
    )
    expect(targets(wrapper).map((b) => b.attributes('aria-label'))).toEqual([
      'Zu Schritt 1',
      'Zu Schritt 3',
    ])
    expect(pasteButton(wrapper).isVisible()).toBe(false)
  })

  it('does not offer them with only one step', async () => {
    const wrapper = await mountSteps({ steps: ['A'], ingredients: [ing('Linsen', 1)] })

    await correct(wrapper, 'Linsen')

    expect(wrapper.find('.move').exists()).toBe(false)
    expect(pasteButton(wrapper).isVisible()).toBe(true)
  })

  it('takes them away with the ingredient', async () => {
    const wrapper = await mountSteps()
    await correct(wrapper, 'Butter')

    await wrapper.get('button[aria-label="Butter entfernen"]').trigger('click')

    expect(wrapper.find('.move').exists()).toBe(false)
  })

  it('scrolls the field and the numbers into view together', async () => {
    const seen: string[] = []
    const scroll = vi.fn(function (this: Element) {
      seen.push(this.querySelector('.line') && this.querySelector('.move') ? 'both' : 'other')
    })
    Object.defineProperty(Element.prototype, 'scrollIntoView', {
      value: scroll,
      configurable: true,
    })
    try {
      const wrapper = await mountSteps()

      await correct(wrapper, 'Butter')

      expect(seen).toEqual(['both'])
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView
    }
  })

  it('moves it to the end of the step at once and says only that', async () => {
    const wrapper = await mountSteps(LASAGNE, { withToasts: false })
    await correct(wrapper, 'Butter')

    await moveTo(wrapper, 2)

    expect(names(wrapper)).toEqual(['Linsen', 'Zwiebeln'])
    expect(folded(wrapper)).toEqual(['2 Zutaten: Tomaten, Butter', 'ohne Zutaten'])
    expect(wrapper.get('.step h2').text()).toBe('Schritt 1')
    expect(wrapper.find('.move').exists()).toBe(false)
    expect(lineField(wrapper).element.value).toBe('')
    expect(toasts().toasts).toMatchObject([
      { text: 'Butter: jetzt bei Schritt 2', actionLabel: 'Rückgängig', timed: true },
    ])
    expect(wrapper.text()).not.toContain('korrigiert')
    await store(wrapper)
    expect(steps()).toEqual(['Linsen 1', 'Zwiebeln 1', 'Tomaten 2', 'Butter 2'])
  })

  it('takes what was corrected with it', async () => {
    const wrapper = await mountSteps()
    await correct(wrapper, 'Butter')
    await lineField(wrapper).setValue('60 g braune Butter')

    await moveTo(wrapper, 3)
    await store(wrapper)

    expect(fake.stores.recipes.draft(draft.id)!.content.ingredients.at(-1)).toMatchObject({
      name: 'braune Butter',
      quantity: 60,
      unit: 'g',
      step: 3,
    })
    expect(toasts().toasts[0]!.text).toBe('braune Butter: jetzt bei Schritt 3')
  })

  it('says it in English, also right for a plural', async () => {
    const wrapper = await mountSteps(LASAGNE, { locale: 'en' })
    await correct(wrapper, 'Zwiebeln')

    await targets(wrapper)[0]!.trigger('click')

    expect(toasts().toasts[0]!.text).toBe('Zwiebeln: now at step 2')
  })

  it('moves an ingredient as it is if its line was not touched', async () => {
    // Read as a line again, the name would become an amount.
    const odd = ing('2 g Safran', 1, { section: 'Soße' })
    const wrapper = await mountSteps({ steps: ['A', 'B'], ingredients: [odd] })
    await correct(wrapper, '2 g Safran')

    await moveTo(wrapper, 2)
    await store(wrapper)

    expect(fake.stores.recipes.draft(draft.id)!.content.ingredients).toEqual([{ ...odd, step: 2 }])
  })

  it.each([['2'], ['']])('leaves everything as it is when the line is "%s"', async (line) => {
    const wrapper = await mountSteps()
    await correct(wrapper, 'Butter')
    await lineField(wrapper).setValue(line)

    await moveTo(wrapper, 2)

    expect(names(wrapper)).toEqual(['Linsen', 'Butter', 'Zwiebeln'])
    expect(lineField(wrapper).element.value).toBe(line)
    expect(wrapper.find('.move').exists()).toBe(true)
    expect(wrapper.get('.step [role="alert"]').text()).toBe('In dieser Zeile steht keine Zutat.')
    expect(document.activeElement).toBe(lineField(wrapper).element)
    expect(toasts().toasts).toEqual([])
  })

  it.each([
    ['the row that takes its place', 'Butter', () => 'Zwiebeln'],
    ['the row before after the last one', 'Zwiebeln', () => 'Butter'],
  ])('puts the focus on %s', async (_, name, want) => {
    const wrapper = await mountSteps()
    await correct(wrapper, name)

    await moveTo(wrapper, 2)

    expect(document.activeElement).toBe(rows(wrapper)[names(wrapper).indexOf(want())]!.element)
  })

  it('puts the focus into the field when no ingredient is left', async () => {
    const wrapper = await mountSteps(LASAGNE, { active: 1 })
    await correct(wrapper, 'Tomaten')

    await moveTo(wrapper, 1)

    expect(document.activeElement).toBe(lineField(wrapper).element)
  })

  it('does not press the next row with an Enter that is still held', async () => {
    const wrapper = await mountSteps()
    await correct(wrapper, 'Butter')
    await moveTo(wrapper, 2, 0)

    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true })
    document.activeElement!.dispatchEvent(held)

    expect(held.defaultPrevented).toBe(true)
  })

  it.each([
    ['its row', 0, (w: Mounted) => rows(w)[1]!.element],
    [
      'the folded step it is back in',
      2,
      () => document.querySelector('button[aria-label="Schritt 1 öffnen"]'),
    ],
  ])('puts it back in its old place by undo, with the focus on %s', async (_, open, place) => {
    const wrapper = await mountSteps()
    await correct(wrapper, 'Butter')
    await moveTo(wrapper, 2)
    if (open > 0) {
      await wrapper.get(`button[aria-label="Schritt ${open} öffnen"]`).trigger('click')
      await flushPromises()
    }

    const undo = wrapper.get<HTMLElement>('.toast .action')
    undo.element.focus()
    undo.element.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 0 }))
    await flushPromises()

    expect(document.activeElement).toBe(place(wrapper))
    await store(wrapper)
    expect(fake.stores.recipes.draft(draft.id)!.content.ingredients).toEqual(LASAGNE.ingredients)
    expect(toasts().toasts).toEqual([])
  })

  it.each([
    ['a text is typed', (w: Mounted) => w.get('textarea').setValue('Linsen kochen')],
    ['an ingredient is removed', (w: Mounted) => w.get('.ingredients .remove').trigger('click')],
    ['another one is corrected', (w: Mounted) => correct(w, 'Linsen')],
    ['the steps view closes', (w: Mounted) => w.get('button.finish').trigger('click')],
  ])('takes the undo away once %s', async (_, goOn) => {
    const wrapper = await mountSteps()
    await correct(wrapper, 'Butter')
    await moveTo(wrapper, 2)
    expect(toasts().toasts).toHaveLength(1)

    await goOn(wrapper)
    await flushPromises()

    expect(toasts().toasts).toEqual([])
  })

  it('offers only the last move to be undone', async () => {
    const wrapper = await mountSteps()
    await correct(wrapper, 'Butter')
    await moveTo(wrapper, 2)
    await correct(wrapper, 'Linsen')
    await moveTo(wrapper, 3)

    expect(toasts().toasts.map((toast) => toast.text)).toEqual(['Linsen: jetzt bei Schritt 3'])
    toasts().runAction(toasts().toasts[0]!.id)
    await store(wrapper)
    expect(steps()).toEqual(['Linsen 1', 'Zwiebeln 1', 'Tomaten 2', 'Butter 2'])
  })

  it('cancels by Escape on a number, with the focus back in the field', async () => {
    const wrapper = await mountSteps()
    await correct(wrapper, 'Butter')
    targets(wrapper)[0]!.element.focus()

    await targets(wrapper)[0]!.trigger('keydown', { key: 'Escape' })

    expect(wrapper.find('.move').exists()).toBe(false)
    expect(names(wrapper)).toEqual(['Linsen', 'Butter', 'Zwiebeln'])
    expect(lineField(wrapper).element.value).toBe('')
    expect(document.activeElement).toBe(lineField(wrapper).element)
  })

  it('keeps the text of the sheet for several lines while an ingredient is corrected', async () => {
    const wrapper = await mountSteps()
    await pasteButton(wrapper).trigger('click')
    await wrapper.get('dialog textarea.lines').setValue('1 EL Öl')
    await wrapper.get('dialog button[aria-label="Schließen"]').trigger('click')

    await correct(wrapper, 'Butter')
    await moveTo(wrapper, 2)
    await pasteButton(wrapper).trigger('click')

    expect(wrapper.get<HTMLTextAreaElement>('dialog textarea.lines').element.value).toBe('1 EL Öl')
  })
})

describe('RecipeEditor, folded steps', () => {
  const content = {
    steps: ['A', 'B', 'C', 'D'],
    ingredients: [ing('Butter', 2), ing('Mehl', 3), ing('Milch', 3, { quantity: 500 })],
  }

  it.each([
    ['de' as const, ['1 Zutat: Butter', '2 Zutaten: Mehl, Milch', 'ohne Zutaten']],
    ['en' as const, ['1 ingredient: Butter', '2 ingredients: Mehl, Milch', 'no ingredients']],
  ])('name their ingredients (%s)', async (locale, want) => {
    const wrapper = await mountSteps(content, { locale })

    expect(folded(wrapper)).toEqual(want)
  })
})
