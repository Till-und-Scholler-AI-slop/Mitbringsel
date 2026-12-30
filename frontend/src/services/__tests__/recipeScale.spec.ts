import { describe, expect, it } from 'vitest'

import { createAppI18n, type Locale } from '@/i18n'
import type { IngredientUnit } from '@/types/api'

import { type LineFormat, parseIngredientLine } from '../ingredientLine'
import {
  exactQuantity,
  rangeText,
  readQuantityText,
  scaledAmount,
  scaledQuantityText,
  scaleQuantity,
} from '../recipeScale'

// The line format of a language as useLineFormat builds it from vue-i18n.
function formatFor(locale: 'de' | 'en'): LineFormat {
  const { t } = createAppI18n([locale], locale).global
  return {
    decimalSeparator: locale === 'de' ? ',' : '.',
    unitWord: (unit, count) => t(`ingredientUnits.${unit}`, count),
  }
}
const de = formatFor('de')
const en = formatFor('en')

describe('readQuantityText', () => {
  const units = ['g', 'kg', 'ml', 'l', 'pack', 'tsp', 'tbsp', 'pinch'] as const
  const others = ['bunch', 'can', 'clove', 'slice', null] as const

  it.each([
    ['German', de],
    ['English', en],
  ])('reads back every amount written in %s', (_language, format) => {
    for (const unit of [...units, ...others]) {
      for (const quantity of [0.001, 0.25, 0.333, 0.5, 1, 1.05, 1.667, 2, 12.345, 100_000]) {
        const text = scaledQuantityText({ quantity, unit }, 1, 1, format)
        const read = readQuantityText(text, format)
        expect(read?.unit, `reads ${text}`).toBe(unit)
        expect(read?.quantity).toBeCloseTo(quantity, 3)
      }
    }
  })

  it.each([
    '',
    ' 2 EL',
    '2 EL ',
    '2EL',
    '2  EL',
    '2 el',
    '1 Dosen',
    '2 Dose',
    '2 tbsp',
    '2 Stück',
    '2 Becher',
    '0,5 kg',
    '⅛ kg',
    '1.5 kg',
    '1.2 kg',
    '1,20 kg',
    '1/2 kg',
    '1,2½ kg',
    '2–3',
    '-2',
    '007',
    '0',
    'EL',
    'viel',
    '9'.repeat(400),
  ])('does not read %j in German', (text) => {
    expect(readQuantityText(text, de)).toBeNull()
  })
})

describe('scaleQuantity', () => {
  it.each<{
    name: string
    quantity: number | null
    unit: IngredientUnit | null
    from: number
    to: number
    want: number | null
  }>([
    { name: 'no quantity', quantity: null, unit: null, from: 4, to: 3, want: null },
    { name: 'doubles', quantity: 2, unit: 'tbsp', from: 2, to: 4, want: 4 },
    { name: 'a half', quantity: 2, unit: 'clove', from: 4, to: 3, want: 1.5 },
    { name: 'a quarter', quantity: 1, unit: 'can', from: 4, to: 1, want: 0.25 },
    { name: 'a third has 2 decimals', quantity: 1, unit: 'piece', from: 3, to: 4, want: 1.33 },
    { name: 'without a unit', quantity: 5, unit: null, from: 7, to: 3, want: 2.14 },
    { name: 'a stored third times 3', quantity: 0.333, unit: 'l', from: 1, to: 3, want: 1 },
    { name: 'a stored third times 100', quantity: 0.333, unit: 'l', from: 1, to: 100, want: 33.33 },
    { name: 'stored two thirds times 3', quantity: 0.667, unit: 'l', from: 1, to: 3, want: 2 },

    { name: 'g above 10', quantity: 500, unit: 'g', from: 4, to: 3, want: 375 },
    { name: 'g above 10 rounded', quantity: 100, unit: 'g', from: 3, to: 1, want: 33 },
    { name: 'g rounded up', quantity: 25, unit: 'g', from: 2, to: 1, want: 13 },
    { name: 'ml above 10 rounded', quantity: 250, unit: 'ml', from: 6, to: 1, want: 42 },
    { name: 'g of exactly 10', quantity: 20, unit: 'g', from: 2, to: 1, want: 10 },
    { name: 'g just above 10', quantity: 20.5, unit: 'g', from: 2, to: 1, want: 10 },
    { name: 'g just below 10', quantity: 19, unit: 'g', from: 2, to: 1, want: 9.5 },
    { name: 'g rounded up to 10', quantity: 19.995, unit: 'g', from: 2, to: 1, want: 10 },
    { name: 'ml below 10', quantity: 10, unit: 'ml', from: 8, to: 1, want: 1.25 },
    { name: 'kg above 10 keeps decimals', quantity: 25, unit: 'kg', from: 2, to: 1, want: 12.5 },
    { name: 'l above 10 keeps decimals', quantity: 25, unit: 'l', from: 2, to: 1, want: 12.5 },

    { name: 'no floating point noise', quantity: 0.1, unit: 'kg', from: 1, to: 3, want: 0.3 },
    // 0.205 * 5 * 100 is 102.49999999999999.
    { name: 'a tie rounds up', quantity: 0.205, unit: 'kg', from: 1, to: 5, want: 1.03 },
    { name: 'tiny', quantity: 0.001, unit: 'kg', from: 100, to: 1, want: 0.01 },
    { name: 'tiny g', quantity: 0.01, unit: 'g', from: 100, to: 1, want: 0.01 },
    { name: 'huge', quantity: 100_000, unit: 'g', from: 1, to: 100, want: 10_000_000 },
    { name: '100 servings to 1', quantity: 100_000, unit: 'g', from: 100, to: 1, want: 1000 },
  ])('$name: $quantity $unit from $from to $to', ({ quantity, unit, from, to, want }) => {
    expect(scaleQuantity(quantity, unit, from, to)).toBe(want)
  })

  it.each([1, 4, 100])('gives the quantity as entered for the same %i servings', (servings) => {
    for (const quantity of [0.0001, 0.333, 1.005, 12.345, 100_000]) {
      expect(scaleQuantity(quantity, 'g', servings, servings)).toBe(quantity)
    }
  })
})

describe('exactQuantity', () => {
  it.each([
    { quantity: 0.333, want: 1 / 3 },
    { quantity: 1.667, want: 5 / 3 },
    { quantity: 0.33, want: 0.33 },
    { quantity: 0.25, want: 0.25 },
    { quantity: 3, want: 3 },
  ])('$quantity', ({ quantity, want }) => {
    expect(exactQuantity(quantity)).toBe(want)
  })
})

describe('scaledQuantityText', () => {
  it.each<{
    name: string
    format?: LineFormat
    quantity: number | null
    unit: IngredientUnit | null
    from: number
    to: number
    want: string
  }>([
    { name: 'no quantity', quantity: null, unit: null, from: 4, to: 3, want: '' },
    { name: 'no quantity, same servings', quantity: null, unit: null, from: 4, to: 4, want: '' },

    { name: 'one third', quantity: 1, unit: 'can', from: 3, to: 1, want: '⅓ Dose' },
    { name: 'two thirds', quantity: 1, unit: 'can', from: 3, to: 2, want: '⅔ Dose' },
    { name: 'one and a third', quantity: 1, unit: 'can', from: 3, to: 4, want: '1⅓ Dosen' },
    { name: 'pieces with a third', quantity: 1, unit: 'piece', from: 3, to: 4, want: '1⅓' },
    { name: 'a third without a unit', quantity: 1, unit: null, from: 3, to: 5, want: '1⅔' },
    { name: 'a stored third', quantity: 0.333, unit: 'tsp', from: 1, to: 4, want: '1⅓ TL' },
    { name: 'a stored third halved', quantity: 0.667, unit: 'tsp', from: 2, to: 1, want: '⅓ TL' },
    { name: '0.33 is no third', quantity: 0.11, unit: 'kg', from: 1, to: 3, want: '0,33 kg' },
    // For the notes on the list, unlike scaledAmount.
    { name: 'an eighth', quantity: 0.125, unit: 'l', from: 4, to: 4, want: '0,125 l' },
    { name: 'half of a quarter', quantity: 0.25, unit: 'l', from: 4, to: 2, want: '0,13 l' },
    { name: 'sixths stay decimal', quantity: 1, unit: 'can', from: 6, to: 1, want: '0,17 Dose' },
    { name: 'g below 10', quantity: 10, unit: 'g', from: 3, to: 1, want: '3⅓ g' },
    { name: 'g just below 10', quantity: 19.992, unit: 'g', from: 2, to: 1, want: '10 g' },
    { name: 'g from 10 on', quantity: 100, unit: 'g', from: 3, to: 1, want: '33 g' },
    { name: 'ml from 10 on', quantity: 200, unit: 'ml', from: 3, to: 1, want: '67 ml' },
    { name: 'huge thirds', quantity: 100_000, unit: 'kg', from: 3, to: 100, want: '3333333⅓ kg' },

    { name: 'a quarter', quantity: 1, unit: 'can', from: 4, to: 1, want: '¼ Dose' },
    { name: 'three quarters', quantity: 1, unit: 'can', from: 4, to: 3, want: '¾ Dose' },
    { name: 'one and a half', quantity: 2, unit: 'clove', from: 4, to: 3, want: '1½ Zehen' },

    { name: 'singular to plural', quantity: 1, unit: 'can', from: 4, to: 8, want: '2 Dosen' },
    { name: 'plural to singular', quantity: 2, unit: 'can', from: 4, to: 2, want: '1 Dose' },
    { name: 'three thirds', quantity: 0.333, unit: 'can', from: 1, to: 3, want: '1 Dose' },
    // 1.0033 and 0.995 read "1", so the word is the singular.
    { name: 'shown as 1', quantity: 3.01, unit: 'can', from: 3, to: 1, want: '1 Dose' },
    { name: 'rounded up to 1', quantity: 1.99, unit: 'can', from: 2, to: 1, want: '1 Dose' },

    { name: 'German decimal', quantity: 1, unit: 'kg', from: 5, to: 6, want: '1,2 kg' },
    {
      name: 'English decimal',
      format: en,
      quantity: 1,
      unit: 'kg',
      from: 5,
      to: 6,
      want: '1.2 kg',
    },
    {
      name: 'English plural with a third',
      format: en,
      quantity: 1,
      unit: 'clove',
      from: 3,
      to: 4,
      want: '1⅓ cloves',
    },

    { name: 'tiny', quantity: 0.001, unit: 'kg', from: 100, to: 1, want: '0,01 kg' },
    { name: 'huge', quantity: 100_000, unit: 'g', from: 1, to: 100, want: '10000000 g' },

    { name: 'same servings', quantity: 1.5, unit: 'can', from: 4, to: 4, want: '1½ Dosen' },
    { name: 'same, 3 decimals', quantity: 12.345, unit: 'g', from: 4, to: 4, want: '12,345 g' },
    { name: 'same, a third', quantity: 0.333, unit: 'can', from: 3, to: 3, want: '⅓ Dose' },
    { name: 'same, two thirds', quantity: 0.667, unit: null, from: 3, to: 3, want: '⅔' },
    {
      name: 'same, one and a third',
      quantity: 1.333,
      unit: 'can',
      from: 3,
      to: 3,
      want: '1⅓ Dosen',
    },
    { name: 'same, g from 10 on', quantity: 33.333, unit: 'g', from: 3, to: 3, want: '33⅓ g' },
    { name: 'same, 0.33 is no third', quantity: 0.33, unit: 'l', from: 3, to: 3, want: '0,33 l' },
    {
      name: 'same, 0.334 is no third',
      quantity: 0.334,
      unit: 'l',
      from: 3,
      to: 3,
      want: '0,334 l',
    },
    {
      name: 'same, 0.666 is no third',
      quantity: 0.666,
      unit: 'l',
      from: 3,
      to: 3,
      want: '0,666 l',
    },
    { name: 'same, shown as 0.334', quantity: 0.3338, unit: 'l', from: 3, to: 3, want: '0,334 l' },
    { name: 'same, tiny', quantity: 0.0001, unit: 'kg', from: 4, to: 4, want: '0,001 kg' },
    { name: 'same, shown as 1', quantity: 1.0001, unit: 'can', from: 4, to: 4, want: '1 Dose' },
  ])(
    '$name: $quantity $unit from $from to $to is "$want"',
    ({ format, quantity, unit, from, to, want }) => {
      expect(scaledQuantityText({ quantity, unit }, from, to, format ?? de)).toBe(want)
    },
  )

  const WORDS: Record<IngredientUnit, { one: string; more: string }> = {
    piece: { one: '⅓', more: '1⅓' },
    g: { one: '⅓ g', more: '1⅓ g' },
    kg: { one: '⅓ kg', more: '1⅓ kg' },
    ml: { one: '⅓ ml', more: '1⅓ ml' },
    l: { one: '⅓ l', more: '1⅓ l' },
    pack: { one: '⅓ Packung', more: '1⅓ Packungen' },
    tsp: { one: '⅓ TL', more: '1⅓ TL' },
    tbsp: { one: '⅓ EL', more: '1⅓ EL' },
    pinch: { one: '⅓ Prise', more: '1⅓ Prisen' },
    bunch: { one: '⅓ Bund', more: '1⅓ Bund' },
    can: { one: '⅓ Dose', more: '1⅓ Dosen' },
    clove: { one: '⅓ Zehe', more: '1⅓ Zehen' },
    slice: { one: '⅓ Scheibe', more: '1⅓ Scheiben' },
  }
  it.each(Object.keys(WORDS) as IngredientUnit[])('writes thirds of %s', (unit) => {
    expect(scaledQuantityText({ quantity: 1, unit }, 3, 1, de)).toBe(WORDS[unit].one)
    expect(scaledQuantityText({ quantity: 1, unit }, 3, 4, de)).toBe(WORDS[unit].more)
    // "1/3" and "1 1/3" as the parser stores them, at the recipe's servings.
    expect(scaledQuantityText({ quantity: 0.333, unit }, 4, 4, de)).toBe(WORDS[unit].one)
    expect(scaledQuantityText({ quantity: 1.333, unit }, 4, 4, de)).toBe(WORDS[unit].more)
  })

  it('never reads as 0 and never shows more than 2 decimals', () => {
    for (const unit of Object.keys(WORDS) as IngredientUnit[]) {
      for (const quantity of [0.001, 0.05, 0.333, 1, 7, 9.999, 1234.567]) {
        for (const [from, to] of [
          [1, 100],
          [100, 1],
          [7, 3],
          [3, 7],
        ] as const) {
          const text = scaledQuantityText({ quantity, unit }, from, to, de)
          expect(text, `${quantity} ${unit} ${from}→${to}`).toMatch(
            /^(?!0( |$))(\d+(,\d{1,2})?|\d*[½¼¾⅓⅔])( \p{L}+)?$/u,
          )
        }
      }
    }
  })
})

describe('scaledAmount', () => {
  it.each<{
    name: string
    format?: LineFormat
    /** The language of the recipe. */
    locale?: Locale
    quantity: number | null
    unit?: IngredientUnit | null
    note: string | null
    from?: number
    to?: number
    want: [text: string, note: string | null]
  }>([
    { name: 'no range', quantity: 2, unit: 'tbsp', note: 'heiß', want: ['4 EL', 'heiß'] },
    { name: 'no note', quantity: 2, note: null, want: ['4', null] },
    { name: 'an empty note', quantity: 2, note: '', want: ['4', null] },
    { name: 'no quantity', quantity: null, note: '2–3', want: ['', '2–3'] },

    { name: 'a range', quantity: 2, note: '2–3', want: ['4–6', null] },
    { name: 'a range as entered', quantity: 2, note: '2–3', from: 4, to: 4, want: ['2–3', null] },
    { name: 'a range with a note', quantity: 2, note: '2–3, geschält', want: ['4–6', 'geschält'] },
    { name: 'a hyphen', quantity: 2, note: '2 - 3,mild', want: ['4–6', 'mild'] },
    { name: 'with a unit', quantity: 2, unit: 'tbsp', note: '2–3', want: ['4–6 EL', null] },
    {
      name: 'plural by the end',
      quantity: 0.5,
      unit: 'can',
      note: '½–1',
      want: ['1–2 Dosen', null],
    },
    {
      name: 'singular by the end',
      quantity: 1,
      unit: 'can',
      note: '1–2',
      from: 4,
      to: 2,
      want: ['½–1 Dose', null],
    },
    { name: 'whole numbers', quantity: 2, note: '2–3', from: 3, to: 5, want: ['3–5', null] },
    { name: 'without a unit', quantity: 2, unit: null, note: '2–3', to: 3, want: ['3–5', null] },
    { name: 'as entered', quantity: 1.5, note: '1½–2,5', from: 4, to: 4, want: ['1½–2½', null] },
    { name: 'thirds below 1', quantity: 1, note: '1–2', from: 3, to: 2, want: ['⅔–1', null] },
    { name: 'both below 1', quantity: 1, note: '1–2', from: 3, to: 1, want: ['⅓–⅔', null] },
    { name: 'both become 1', quantity: 3, note: '3–4', from: 3, to: 1, want: ['1', null] },
    {
      name: 'one can',
      quantity: 3,
      unit: 'can',
      note: '3–4, klein',
      from: 3,
      to: 1,
      want: ['1 Dose', 'klein'],
    },
    {
      name: 'thirds of a spoon',
      quantity: 1,
      unit: 'tbsp',
      note: '1–2',
      from: 3,
      to: 4,
      want: ['1⅓–2⅔ EL', null],
    },
    {
      name: 'decimals of a kilo',
      quantity: 1,
      unit: 'kg',
      note: '1–1,5',
      from: 5,
      to: 6,
      want: ['1,2–1,8 kg', null],
    },
    { name: 'a fraction', quantity: 1.5, note: '1 1/2–2', want: ['3–4', null] },
    { name: 'a fraction at the end', quantity: 2, note: '2–3 1/2', want: ['4–7', null] },
    { name: 'both fractions', quantity: 1.5, note: '1½-2½, mild', want: ['3–5', 'mild'] },
    {
      name: 'g across 10',
      quantity: 15,
      unit: 'g',
      note: '15–25',
      from: 4,
      to: 2,
      want: ['7½–13 g', null],
    },
    {
      name: 'both round to one',
      quantity: 100,
      unit: 'g',
      note: '100–101',
      from: 9,
      to: 1,
      want: ['11 g', null],
    },
    { name: 'decimals', quantity: 2.5, unit: 'kg', note: '2,5–3', want: ['5–6 kg', null] },
    {
      name: 'decimals of the other language',
      format: en,
      locale: 'en',
      quantity: 1.2,
      unit: 'kg',
      note: '1,2–1,4',
      want: ['2.4–2.8 kg', null],
    },
    {
      name: 'thousands of the other language',
      format: en,
      locale: 'en',
      quantity: 1000,
      unit: 'g',
      note: '1.000–1.500',
      want: ['2000–3000 g', null],
    },

    // Read in the language of the recipe, written in that of the app (#473).
    {
      name: 'three decimals of a German recipe in the English app',
      format: en,
      quantity: 1,
      unit: 'kg',
      note: '1–1,250',
      want: ['2–2½ kg', null],
    },
    {
      name: 'three decimals of an English recipe in the German app',
      locale: 'en',
      quantity: 1,
      unit: 'kg',
      note: '1–1.250',
      want: ['2–2½ kg', null],
    },
    {
      name: 'thousands only at the end, German recipe in the English app',
      format: en,
      quantity: 500,
      unit: 'g',
      note: '500–1.000',
      want: ['1000–2000 g', null],
    },
    {
      name: 'thousands only at the end, English recipe in the German app',
      locale: 'en',
      quantity: 500,
      unit: 'g',
      note: '500–1,000',
      want: ['1000–2000 g', null],
    },
    {
      name: 'thousands of a German recipe in the English app',
      format: en,
      quantity: 1000,
      unit: 'g',
      note: '1.000–1.500, gesiebt',
      want: ['2000–3000 g', 'gesiebt'],
    },
    {
      name: 'a fraction of a German recipe in the English app',
      format: en,
      quantity: 1.5,
      unit: 'l',
      note: '1½–2,125',
      from: 4,
      to: 4,
      want: ['1½–2.125 l', null],
    },
    {
      name: 'the same servings, German recipe in the English app',
      format: en,
      quantity: 1.125,
      unit: 'kg',
      note: '1,125–1,250',
      from: 4,
      to: 4,
      want: ['1.125–1¼ kg', null],
    },
    {
      // The start tells: 1.250 is not 1250, so the sign is the English one.
      name: 'a German recipe with English numbers',
      quantity: 1.25,
      unit: 'kg',
      note: '1.250–1.500',
      want: ['2½–3 kg', null],
    },

    { name: 'another first value', quantity: 2, note: '3–4', want: ['4', '3–4'] },
    { name: 'a size', quantity: 2, note: '2–3 cm dick', want: ['4', '2–3 cm dick'] },
    { name: 'a decimal size', quantity: 2, note: '2–3,5 cm dick', want: ['4', '2–3,5 cm dick'] },
    { name: 'a size after it', quantity: 2, note: '2–3, 5 cm dick', want: ['4–6', '5 cm dick'] },
    { name: 'a range later on', quantity: 2, note: 'etwa 2–3', want: ['4', 'etwa 2–3'] },
    { name: 'a fractional size', quantity: 2, note: '2–3½ cm dick', want: ['4', '2–3½ cm dick'] },
    { name: 'a fraction below the start', quantity: 2, note: '2-3/4', want: ['4', '2-3/4'] },
    { name: 'an end of 0', quantity: 2, note: '2–0', want: ['4', '2–0'] },
  ])(
    '$name: $quantity, "$note"',
    ({ format = de, locale = 'de', quantity, unit = 'piece', note, from = 2, to = 4, want }) => {
      const ingredient = { quantity, unit, note }
      const { text, note: rest } = scaledAmount(ingredient, from, to, format, locale)
      expect([text, rest]).toEqual(want)
    },
  )

  it.each<{
    name: string
    format?: LineFormat
    quantity: number
    unit?: IngredientUnit | null
    note?: string
    from?: number
    to?: number
    want: string
  }>([
    { name: 'as entered', quantity: 0.125, want: '⅛ l' },
    { name: 'in English', format: en, quantity: 0.125, unit: 'can', want: '⅛ can' },
    { name: 'the singular', quantity: 0.125, unit: 'can', want: '⅛ Dose' },
    { name: 'without a unit', quantity: 0.125, unit: null, want: '⅛' },
    { name: 'more decimals than shown', quantity: 0.1254, want: '⅛ l' },
    { name: 'half of ¼', quantity: 0.25, to: 2, want: '⅛ l' },
    { name: 'a third of a stored ⅜', quantity: 0.375, from: 3, to: 1, want: '⅛ l' },
    { name: '⅜ of a stored ⅓', quantity: 0.333, from: 8, to: 3, want: '⅛ l' },
    { name: '¾ of a stored sixth', quantity: 0.167, to: 3, want: '⅛ l' },
    { name: 'below 10 g', quantity: 1, unit: 'g', from: 8, to: 1, want: '⅛ g' },
    { name: 'not 0.13', quantity: 0.13, want: '0,13 l' },
    { name: 'not 0.126', quantity: 0.126, want: '0,126 l' },
    { name: 'not a scaled 0.13', quantity: 0.26, to: 2, want: '0,13 l' },
    { name: 'twice is ¼', quantity: 0.125, to: 8, want: '¼ l' },
    { name: 'not above one', quantity: 1.125, want: '1,125 l' },
    { name: 'not above one, scaled', quantity: 2.25, to: 2, want: '1,13 l' },
    { name: 'not ⅜', quantity: 0.375, want: '0,375 l' },
    { name: 'not ⅝', quantity: 0.625, want: '0,625 l' },
    { name: 'not ⅞', quantity: 0.875, want: '0,875 l' },
    { name: 'the start of a range', quantity: 0.125, note: '⅛–¼', want: '⅛–¼ l' },
    { name: 'the end of a range', quantity: 0.1, note: '0,1–1/8', want: '0,1–⅛ l' },
    { name: 'a scaled range', quantity: 0.25, note: '¼–½', to: 2, want: '⅛–¼ l' },
    { name: 'a range of cans', quantity: 0.25, unit: 'can', note: '¼–3', to: 2, want: '⅛–2 Dosen' },
  ])(
    'writes a single eighth as a fraction: $name (#668)',
    ({ format = de, quantity, unit = 'l', note = null, from = 4, to = 4, want }) => {
      const { text } = scaledAmount({ quantity, unit, note }, from, to, format, 'de')
      expect(text).toBe(want)
    },
  )

  it.each<IngredientUnit>(['piece', 'clove', 'slice', 'can', 'pack', 'bunch', 'pinch'])(
    'rounds only a range of %s to whole numbers',
    (unit) => {
      const range = scaledAmount({ quantity: 2, unit, note: '2–3' }, 3, 5, de, 'de')
      expect(range.text).toMatch(/^3–5( |$)/)
      const single = scaledAmount({ quantity: 2, unit, note: null }, 3, 5, de, 'de')
      expect(single.text).toMatch(/^3⅓( |$)/)
    },
  )

  it.each([
    ['1 Stück Ingwer, 1-1,5 cm dick', '2', '1-1,5 cm dick'],
    ['2 Steaks, 2–3,5 cm dick', '4', '2–3,5 cm dick'],
    ['2-3 Äpfel, geschält', '4–6', 'geschält'],
    ['1/2 - 1 Dose Mais', '1–2 Dosen', null],
    ['1.000-1.500 g Mehl', '2000–3000 g', null],
    ['1½-2½ Dosen Mais', '3–5 Dosen', null],
    ['1/2-3/4 TL Salz', '1–1½ TL', null],
    ['1/3 – 2/3 l Milch', '⅔–1⅓ l', null],
    ['1 1/2 - 2 1/2 EL Öl, mild', '3–5 EL', 'mild'],
    ['2-3 1/2-Liter-Flaschen Wasser', '4–6', null],
  ])('reads the range of the line "%s"', (line, text, note) => {
    expect(scaledAmount(parseIngredientLine(line, ',')!, 2, 4, de, 'de')).toEqual({ text, note })
  })

  it.each([
    ['1½-2½ Dosen Mais', 4, '1½–2½ Dosen'],
    ['1/3-2/3 l Milch', 4, '⅓–⅔ l'],
    // Cans are counted, so a scaled range of them is whole from 1 on.
    ['1½-2½ Dosen Mais', 3, '1–2 Dosen'],
    ['1/2-3/4 TL Salz', 2, '¼–0,38 TL'],
  ])('shows "%s", written for 4, for %i as "%s"', (line, to, text) => {
    expect(scaledAmount(parseIngredientLine(line, ',')!, 4, to, de, 'de').text).toBe(text)
  })
})

describe('rangeText', () => {
  it.each<{ start: number; end: number; unit: IngredientUnit | null; want: string }>([
    { start: 0.125, end: 0.25, unit: 'l', want: '⅛–¼ l' },
    { start: 0.1, end: 0.125, unit: 'l', want: '0,1–⅛ l' },
    { start: 0.125, end: 0.125, unit: 'can', want: '⅛ Dose' },
    { start: 2, end: 2, unit: 'can', want: '2 Dosen' },
    { start: 1.125, end: 1.375, unit: 'l', want: '1,125–1,375 l' },
  ])('$start to $end is "$want"', ({ start, end, unit, want }) => {
    expect(rangeText(start, end, unit, de)).toBe(want)
  })
})
