import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { emptyRecipeContent } from '@/services/recipeContent'
import type { RecipeContent, RecipeIngredientInput } from '@/types/api'

import IngredientSlip from '../IngredientSlip.vue'

function ing(name: string, step: number | null, more: Partial<RecipeIngredientInput> = {}) {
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

function mountSlip(
  content: Partial<RecipeContent>,
  opts: { heading?: boolean; locale?: 'de' | 'en'; recipeLocale?: 'de' | 'en' } = {},
) {
  return mount(IngredientSlip, {
    props: {
      content: { ...emptyRecipeContent(), ...content },
      recipeLocale: opts.recipeLocale ?? opts.locale ?? 'de',
      heading: opts.heading,
    },
    global: { plugins: [createAppI18n([opts.locale ?? 'de'], null)] },
  })
}

const rows = (w: ReturnType<typeof mountSlip>) =>
  w
    .findAll('.row')
    .map((r) => [r.get('.quantity').text(), r.get('.name').text().replace(/\s+/g, ' ')])

describe('IngredientSlip', () => {
  it('makes its steps h4 under its own heading', () => {
    const wrapper = mountSlip({ steps: ['A'], ingredients: [ing('Öl', 1)] }, { heading: true })

    expect(wrapper.get('.title').element.tagName).toBe('H3')
    expect(wrapper.get('.step').element.tagName).toBe('H4')
  })

  it('lists the ingredients under the first step that needs them and adds the same ones up', () => {
    const wrapper = mountSlip({
      servings: 2,
      steps: ['A', 'B', 'C'],
      ingredients: [
        ing('Zwiebel', 1, { quantity: 1 }),
        ing('Kokosmilch', 1, { quantity: 0.5, unit: 'can', note: 'gekühlt' }),
        ing('Linsen', 2, { quantity: 250, unit: 'g' }),
        ing('Zwiebel', 3, { quantity: 2 }),
        ing('Salz', 3, { optional: true }),
      ],
    })

    expect(wrapper.findAll('.step').map((s) => s.text())).toEqual([
      'Schritt 1',
      'Schritt 2',
      'Schritt 3',
    ])
    expect(rows(wrapper)).toEqual([
      ['3', 'Zwiebel · auch Schritt 3'],
      ['½ Dose', 'Kokosmilch gekühlt'],
      ['250 g', 'Linsen'],
      ['', 'Salz optional'],
    ])
    expect(wrapper.get('.tally [aria-hidden="true"]').text()).toBe('4 · für 2')
    expect(wrapper.get('.tally .sr-only').text()).toBe('4 Zutaten, für 2 Portionen')
    // Without `heading` the sheet (h2) names the slip, and the steps are h3.
    expect(wrapper.find('.title').exists()).toBe(false)
    expect(wrapper.findAll('.step').map((s) => s.element.tagName)).toEqual(['H3', 'H3', 'H3'])
  })

  it('names every other step that needs the same ingredient', () => {
    const wrapper = mountSlip({
      steps: ['A', 'B', 'C'],
      ingredients: [ing('Öl', 1), ing('Öl', 2), ing('Öl', 3), ing('Salz', 1), ing('Salz', 3)],
    })

    expect(rows(wrapper)).toEqual([
      ['', 'Öl · auch Schritte 2, 3'],
      ['', 'Salz · auch Schritt 3'],
    ])
  })

  it('joins the note and "optional" as the reading page does (#400)', () => {
    const wrapper = mountSlip({
      steps: ['A', 'B'],
      ingredients: [
        ing('Brühe', 1, { note: 'heiß', optional: true }),
        ing('Brühe', 2, { note: 'heiß', optional: true }),
      ],
    })

    expect(rows(wrapper)).toEqual([['', 'Brühe heiß, optional · auch Schritt 2']])
  })

  it.each([
    { locale: 'de' as const, want: ['0,3 l', '1,2 kg'] },
    { locale: 'en' as const, want: ['0.3 l', '1.2 kg'] },
  ])('writes quantities with the decimal sign of $locale', ({ locale, want }) => {
    const wrapper = mountSlip(
      {
        steps: ['A'],
        ingredients: [
          ing('Milch', 1, { quantity: 0.3, unit: 'l' }),
          ing('Mehl', 1, { quantity: 1.2, unit: 'kg' }),
        ],
      },
      { locale },
    )

    expect(rows(wrapper).map(([quantity]) => quantity)).toEqual(want)
  })

  it.each<{
    name: string
    locale?: 'de' | 'en'
    lines: Partial<RecipeIngredientInput>[]
    want: string
  }>([
    { name: 'one third', lines: [{ quantity: 0.333, unit: 'l' }], want: '⅓ l' },
    {
      name: 'two thirds twice',
      lines: [
        { quantity: 0.667, unit: 'l' },
        { quantity: 0.667, unit: 'l' },
      ],
      want: '1⅓ l',
    },
    {
      name: 'the word of the unit by the sum',
      lines: [
        { quantity: 1, unit: 'can' },
        { quantity: 0.667, unit: 'can' },
      ],
      want: '1⅔ Dosen',
    },
    { name: 'without a unit', lines: [{ quantity: 0.333 }], want: '⅓' },
    { name: 'in English', locale: 'en', lines: [{ quantity: 0.333, unit: 'can' }], want: '⅓ can' },
    { name: 'but not 0.33', lines: [{ quantity: 0.33, unit: 'l' }], want: '0,33 l' },
    { name: 'an eighth (#668)', lines: [{ quantity: 0.125, unit: 'l' }], want: '⅛ l' },
    {
      name: 'an eighth in a range (#668)',
      lines: [{ quantity: 0.125, unit: 'l', note: '⅛–¼' }],
      want: '⅛–¼ l',
    },
  ])('writes fractions as the recipe view does: $name (#601)', ({ locale, lines, want }) => {
    const wrapper = mountSlip(
      {
        steps: lines.map(() => 'A'),
        ingredients: lines.map((more, i) => ing('Zutat', i + 1, more)),
      },
      { locale },
    )

    expect(rows(wrapper).map(([quantity]) => quantity)).toEqual([want])
  })

  // The text of a row is all a screen reader gets, so the range is not in it twice.
  it.each<{
    name: string
    locale?: 'de' | 'en'
    recipeLocale?: 'de' | 'en'
    lines: Partial<RecipeIngredientInput>[]
    want: [quantity: string, name: string]
  }>([
    {
      name: 'the same range twice',
      lines: [
        { quantity: 2, unit: 'piece', note: '2–3' },
        { quantity: 2, unit: 'piece', note: '2–3' },
      ],
      want: ['4–6', 'Zutat · auch Schritt 2'],
    },
    {
      name: 'one range with a note',
      lines: [{ quantity: 2, unit: 'tbsp', note: '2-3, mild', optional: true }],
      want: ['2–3 EL', 'Zutat mild, optional'],
    },
    {
      name: 'the word of the unit by the end',
      lines: [
        { quantity: 0.5, unit: 'can', note: '½–1' },
        { quantity: 0.25, unit: 'can' },
      ],
      want: ['¾–1¼ Dosen', 'Zutat · auch Schritt 2'],
    },
    {
      name: 'thirds as in the recipe view',
      lines: [{ quantity: 0.333, unit: 'l', note: '1/3–2/3' }],
      want: ['⅓–⅔ l', 'Zutat'],
    },
    {
      name: 'a German recipe in the English app',
      locale: 'en',
      recipeLocale: 'de',
      lines: [
        { quantity: 1, unit: 'kg', note: '1–1,2' },
        { quantity: 1, unit: 'kg', note: '1–1,250' },
      ],
      want: ['2–2.45 kg', 'Zutat · also step 2'],
    },
    {
      name: 'an English recipe in the German app',
      locale: 'de',
      recipeLocale: 'en',
      lines: [{ quantity: 500, unit: 'g', note: '500–1,250' }],
      want: ['500–1250 g', 'Zutat'],
    },
  ])('shows a range as the amount: $name (#576)', ({ locale, recipeLocale, lines, want }) => {
    const wrapper = mountSlip(
      {
        steps: lines.map(() => 'A'),
        ingredients: lines.map((more, i) => ing('Zutat', i + 1, more)),
      },
      { locale, recipeLocale },
    )

    expect(rows(wrapper)).toEqual([want])
  })

  it('asks for a step by its index when "ändern" is tapped', async () => {
    const wrapper = mountSlip({ steps: ['A', 'B'], ingredients: [ing('Öl', 2)] })

    await wrapper.get('button[aria-label="Zutaten von Schritt 2 ändern"]').trigger('click')

    expect(wrapper.emitted('change')).toEqual([[1]])
  })

  it('names itself with `heading` and says when it is empty', () => {
    const wrapper = mountSlip({}, { heading: true })

    expect(wrapper.get('h3').text()).toBe('Dein Zutaten-Zettel')
    expect(wrapper.get('.tally .sr-only').text()).toBe('keine Zutaten, für 4 Portionen')
    expect(wrapper.get('.empty').text()).toContain('Noch leer.')
    expect(wrapper.find('.row').exists()).toBe(false)
  })

  it('shows ingredients without a step without a step heading', () => {
    const wrapper = mountSlip({
      steps: [''],
      ingredients: [ing('Mehl', null, { quantity: 500, unit: 'g' })],
    })

    expect(wrapper.find('.step').exists()).toBe(false)
    expect(rows(wrapper)).toEqual([['500 g', 'Mehl']])
  })

  it('speaks English', () => {
    const wrapper = mountSlip(
      {
        steps: ['A', 'B'],
        ingredients: [
          ing('oil', 1, { quantity: 1.5, unit: 'tbsp' }),
          ing('oil', 2, { quantity: 1, unit: 'tbsp' }),
        ],
      },
      { locale: 'en' },
    )

    expect(rows(wrapper)).toEqual([['2½ tbsp', 'oil · also step 2']])
    expect(wrapper.get('.tally [aria-hidden="true"]').text()).toBe('1 · serves 4')
  })
})
