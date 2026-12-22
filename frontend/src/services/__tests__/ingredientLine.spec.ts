import { describe, expect, it } from 'vitest'

import { createAppI18n } from '@/i18n'
import type { IngredientUnit } from '@/types/api'

import {
  formatQuantity,
  ingredientLine,
  ingredientLineProblem,
  type LineFormat,
  parseIngredientLine,
  parseIngredientLines,
  quantityText,
  readIngredientLines,
} from '../ingredientLine'
import type { DecimalSeparator } from '../quickAdd'

const ALL_UNITS: Record<IngredientUnit, true> = {
  piece: true,
  g: true,
  kg: true,
  ml: true,
  l: true,
  pack: true,
  tsp: true,
  tbsp: true,
  pinch: true,
  bunch: true,
  can: true,
  clove: true,
  slice: true,
}

// The line format of a language as the editor builds it from vue-i18n.
function formatFor(locale: 'de' | 'en'): LineFormat {
  const { t } = createAppI18n([locale], locale).global
  return {
    decimalSeparator: locale === 'de' ? ',' : '.',
    unitWord: (unit, count) => t(`ingredientUnits.${unit}`, count),
  }
}
const de = formatFor('de')
const en = formatFor('en')

describe('parseIngredientLine', () => {
  it.each<{
    name: string
    line: string
    sep?: DecimalSeparator
    want: Record<string, unknown> | null
  }>([
    { name: 'empty line', line: '   ', want: null },
    { name: 'only a name', line: 'Salz', want: { name: 'Salz', quantity: null, unit: null } },
    {
      name: 'a number without a unit counts pieces',
      line: '1 Zwiebel',
      want: { name: 'Zwiebel', quantity: 1, unit: 'piece' },
    },
    {
      name: 'German unit word',
      line: '2 EL Öl',
      want: { name: 'Öl', quantity: 2, unit: 'tbsp' },
    },
    {
      name: 'German plural unit word',
      line: '2 Zehen Knoblauch',
      want: { name: 'Knoblauch', quantity: 2, unit: 'clove' },
    },
    {
      name: 'English unit word',
      line: '2 tbsp oil',
      sep: '.',
      want: { name: 'oil', quantity: 2, unit: 'tbsp' },
    },
    {
      name: 'English plural unit word',
      line: '3 cloves garlic',
      sep: '.',
      want: { name: 'garlic', quantity: 3, unit: 'clove' },
    },
    {
      name: 'unit word with a dot',
      line: '1 Pck. Backpulver',
      want: { name: 'Backpulver', quantity: 1, unit: 'pack' },
    },
    {
      name: 'unit written in capitals',
      line: '500 ML Gemüsebrühe',
      want: { name: 'Gemüsebrühe', quantity: 500, unit: 'ml' },
    },
    {
      name: 'unit glued to the number',
      line: '250g rote Linsen',
      want: { name: 'rote Linsen', quantity: 250, unit: 'g' },
    },
    {
      name: 'other text glued to the number stays the name',
      line: '7Up',
      want: { name: '7Up', quantity: null, unit: null },
    },
    {
      name: 'a unit word alone is the name',
      line: '1 Prise',
      want: { name: 'Prise', quantity: 1, unit: 'piece' },
    },
    {
      name: 'decimal comma in German',
      line: '2,5 kg Kartoffeln',
      want: { name: 'Kartoffeln', quantity: 2.5, unit: 'kg' },
    },
    {
      name: 'decimal point in English',
      line: '2.5 kg potatoes',
      sep: '.',
      want: { name: 'potatoes', quantity: 2.5, unit: 'kg' },
    },
    {
      name: 'decimal point in German is read as well',
      line: '0.5 l Milch',
      want: { name: 'Milch', quantity: 0.5, unit: 'l' },
    },
    {
      name: 'decimal comma in English is read as well',
      line: '0,5 l milk',
      sep: '.',
      want: { name: 'milk', quantity: 0.5, unit: 'l' },
    },
    {
      name: 'thousands point in German',
      line: '1.000 g Mehl',
      want: { name: 'Mehl', quantity: 1000, unit: 'g' },
    },
    {
      name: 'thousands comma in English',
      line: '1,000 g flour',
      sep: '.',
      want: { name: 'flour', quantity: 1000, unit: 'g' },
    },
    {
      name: 'a leading 0 before three digits is a decimal point in German',
      line: '0.250 kg Mehl',
      want: { name: 'Mehl', quantity: 0.25, unit: 'kg' },
    },
    {
      name: 'a leading 0 before three digits is a decimal comma in English',
      line: '0,250 kg flour',
      sep: '.',
      want: { name: 'flour', quantity: 0.25, unit: 'kg' },
    },
    {
      name: 'four digits before the other sign are no thousands',
      line: '1250.500 g Mehl',
      want: { name: 'Mehl', quantity: 1250.5, unit: 'g' },
    },
    {
      name: 'a slash fraction',
      line: '1/2 TL Salz',
      want: { name: 'Salz', quantity: 0.5, unit: 'tsp' },
    },
    {
      name: 'a whole number and a slash fraction',
      line: '1 1/2 Dosen Tomaten',
      want: { name: 'Tomaten', quantity: 1.5, unit: 'can' },
    },
    {
      name: 'a fraction glyph',
      line: '½ Bund Petersilie',
      want: { name: 'Petersilie', quantity: 0.5, unit: 'bunch' },
    },
    {
      name: 'a whole number with a fraction glyph',
      line: '1¾ l Wasser',
      want: { name: 'Wasser', quantity: 1.75, unit: 'l' },
    },
    {
      name: 'a third keeps three decimals, like an item',
      line: '1/3 l Sahne',
      want: { name: 'Sahne', quantity: 0.333, unit: 'l' },
    },
    {
      name: 'a range keeps the first value and writes the range into the note',
      line: '2-3 Zwiebeln',
      want: { name: 'Zwiebeln', quantity: 2, unit: 'piece', note: '2–3' },
    },
    {
      name: 'a range before an existing note',
      line: '200 – 250 ml Sahne, kalt',
      want: { name: 'Sahne', quantity: 200, unit: 'ml', note: '200–250, kalt' },
    },
    {
      name: 'a range between glyph fractions',
      line: '1½-2½ Dosen Mais',
      want: { name: 'Mais', quantity: 1.5, unit: 'can', note: '1½–2½' },
    },
    {
      name: 'a range between slash fractions',
      line: '1/2-3/4 TL Salz',
      want: { name: 'Salz', quantity: 0.5, unit: 'tsp', note: '1/2–3/4' },
    },
    {
      name: 'a range between whole numbers with slash fractions',
      line: '1 1/2 - 2 1/2 EL Öl, mild',
      want: { name: 'Öl', quantity: 1.5, unit: 'tbsp', note: '1 1/2–2 1/2, mild' },
    },
    {
      name: 'a range with an en dash and a fraction only at the end',
      line: '2 – 3 ½ cups flour',
      sep: '.',
      want: { name: 'cups flour', quantity: 2, unit: 'piece', note: '2–3 ½' },
    },
    {
      name: 'a unit glued to the fraction at the end of a range',
      line: '¼–½TL Zimt',
      want: { name: 'Zimt', quantity: 0.25, unit: 'tsp', note: '¼–½' },
    },
    {
      name: 'a range from a fraction to a plain number',
      line: '1/2-1 TL Salz',
      want: { name: 'Salz', quantity: 0.5, unit: 'tsp', note: '1/2–1' },
    },
    {
      name: 'a falling range of plain numbers',
      line: '3-2 Eier',
      want: { name: 'Eier', quantity: 3, unit: 'piece', note: '3–2' },
    },
    {
      name: 'a fraction below the start is no end of a range',
      line: '3-2 1/2 Zitronen',
      want: { name: '1/2 Zitronen', quantity: 3, unit: 'piece', note: '3–2' },
    },
    {
      name: 'a slash fraction that belongs to the next word',
      line: '2-3 1/2-Liter-Flaschen Wasser',
      want: { name: '1/2-Liter-Flaschen Wasser', quantity: 2, unit: 'piece', note: '2–3' },
    },
    {
      name: 'a glyph fraction that belongs to the next word',
      line: '2-3 ½-Liter-Flaschen Wasser',
      want: { name: '½-Liter-Flaschen Wasser', quantity: 2, unit: 'piece', note: '2–3' },
    },
    {
      name: 'a size after the comma stays a note',
      line: '2 Steaks, 2–3½ cm dick',
      want: { name: 'Steaks', quantity: 2, unit: 'piece', note: '2–3½ cm dick' },
    },
    {
      name: 'a note after a comma',
      line: '1 Ingwer, daumengroß',
      want: { name: 'Ingwer', quantity: 1, unit: 'piece', note: 'daumengroß', optional: false },
    },
    {
      name: 'optional at the end',
      line: '1 Limette, optional',
      want: { name: 'Limette', quantity: 1, unit: 'piece', note: null, optional: true },
    },
    {
      name: 'optional in brackets after a note',
      line: 'Koriander, frisch (optional)',
      want: { name: 'Koriander', quantity: null, note: 'frisch', optional: true },
    },
    {
      name: 'a heading is not an ingredient',
      line: 'Für den Teig:',
      want: null,
    },
    { name: 'a number alone is not an ingredient', line: '2', want: null },
    {
      name: 'a line of only Go white space (NEL) is empty',
      line: '\u0085 \u0085',
      want: null,
    },
    {
      name: 'NEL around name and note is trimmed like on the server',
      line: '\u00852 Eier\u0085,\u0085 groß\u0085',
      want: { name: 'Eier', quantity: 2, unit: 'piece', note: 'groß' },
    },
    { name: 'a NUL character is dropped', line: '1 Zwie\u0000bel', want: { name: 'Zwiebel' } },
    { name: 'a line of only NUL is empty', line: '\u0000', want: null },
    {
      name: 'a unit word in decomposed form (NFD)',
      line: '2 Teelöffel Zucker'.normalize('NFD'),
      want: { name: 'Zucker', quantity: 2, unit: 'tsp' },
    },
    { name: 'only a note is not an ingredient', line: ', fein gehackt', want: null },
    {
      name: 'a quantity of 0 stays part of the name',
      line: '0 g Zucker',
      want: { name: '0 g Zucker', quantity: null, unit: null },
    },
    {
      name: 'the largest quantity',
      line: '100000 g Mehl',
      want: { name: 'Mehl', quantity: 100000, unit: 'g' },
    },
    {
      name: 'a quantity above the limit stays part of the name',
      line: '100001 g Mehl',
      want: { name: '100001 g Mehl', quantity: null, unit: null },
    },
  ])('$name', ({ line, sep, want }) => {
    const got = parseIngredientLine(line, sep ?? ',')

    // Only the fields the case lists; null stays null.
    const compared =
      got === null
        ? null
        : Object.fromEntries(Object.keys(want ?? {}).map((k) => [k, got[k as keyof typeof got]]))
    expect(compared).toEqual(want)
  })

  it.each([
    // American for 2¾ and 1½, not a range that falls.
    '2-3/4 cups flour',
    '1-1/2 cups flour',
    '1-½ TL Salz',
    '1/2-1/2 TL Salz',
    '1/2-1/0 TL Salz',
    '7-Up',
    '2026-12-22 Brot',
    '24.12.-26.12. Kekse',
    '1/2-3/4/2026 Brot',
  ])('leaves "%s" the name as written', (line) => {
    expect(parseIngredientLine(line, ',')).toMatchObject({ name: line, quantity: null, note: null })
  })

  it('always fills every field it knows', () => {
    expect(parseIngredientLine('Salz', ',')).toEqual({
      name: 'Salz',
      quantity: null,
      unit: null,
      note: null,
      optional: false,
    })
  })

  it.each(Object.keys(ALL_UNITS) as IngredientUnit[])(
    'reads back the words of %s in both languages',
    (unit) => {
      for (const format of [de, en]) {
        for (const quantity of [1, 2] as const) {
          const word = format.unitWord(unit, quantity)
          const got = parseIngredientLine(`${quantity} ${word} Test`, format.decimalSeparator)
          expect(got, `${word}`).toMatchObject({ name: 'Test', quantity, unit })
        }
      }
    },
  )
})

describe('parseIngredientLine with long pasted lines', () => {
  // Long runs of commas or white space must not make the parser slow (no
  // regex with quadratic time). 100000 characters took about 9 s before.
  it.each([
    { name: 'commas', line: `1 Zwiebel${','.repeat(100_000)}x` },
    { name: 'spaces', line: `1 Zwiebel${' '.repeat(100_000)}x` },
    { name: 'NEL', line: `1 Zwiebel${'\u0085'.repeat(100_000)}x` },
    { name: 'digits', line: `${'1'.repeat(100_000)} g Mehl` },
    { name: 'digits at the end of a range', line: `1-${'1'.repeat(100_000)}/x` },
    { name: 'NEL in a range', line: `1${'\u0085'.repeat(100_000)}-2 1/x` },
    { name: 'no-break spaces in a range', line: `1-2${'\u00a0'.repeat(100_000)}1/x` },
  ])('$name', ({ line }) => {
    const start = performance.now()
    parseIngredientLine(line, ',')
    expect(performance.now() - start).toBeLessThan(200)
  })
})

describe('parseIngredientLines', () => {
  it('reads one ingredient per line and skips empty lines and headings', () => {
    const got = parseIngredientLines(
      '2 EL gelbe Currypaste\r\n\nFür die Soße:\n250 g rote Linsen\n1 Dose Kokosmilch\n',
      ',',
    )

    expect(got.map((i) => i.name)).toEqual(['gelbe Currypaste', 'rote Linsen', 'Kokosmilch'])
  })

  it.each<{ line: string; sep: DecimalSeparator; want: [number | null, string] | null }>([
    { line: '- 2 Eier', sep: ',', want: [2, 'Eier'] },
    { line: '– 2 Eier', sep: ',', want: [2, 'Eier'] },
    { line: '• 200 g Mehl', sep: ',', want: [200, 'Mehl'] },
    { line: '* 1 Prise Salz', sep: ',', want: [1, 'Salz'] },
    { line: '· 1 Zwiebel', sep: ',', want: [1, 'Zwiebel'] },
    { line: '1. 200 g Mehl', sep: ',', want: [200, 'Mehl'] },
    { line: '12) 2 Eier', sep: ',', want: [2, 'Eier'] },
    { line: '  -   Butter', sep: ',', want: [null, 'Butter'] },
    { line: '1.5 kg Kartoffeln', sep: '.', want: [1.5, 'Kartoffeln'] },
    { line: '1,5 kg Kartoffeln', sep: ',', want: [1.5, 'Kartoffeln'] },
    { line: '2) ', sep: ',', want: null },
    { line: '- ', sep: ',', want: null },
    { line: '-', sep: ',', want: null },
    { line: '•', sep: ',', want: null },
    { line: '- Zutaten:', sep: ',', want: null },
  ])('reads "$line" without its list sign', ({ line, sep, want }) => {
    const got = parseIngredientLines(line, sep)

    expect(got.map((i) => [i.quantity, i.name])).toEqual(want ? [want] : [])
  })

  it('numbers the lines it reads as they stand in the text, empty ones too', () => {
    const got = readIngredientLines('Für den Teig:\n- 200 g Mehl\n\n1. 2 Eier', ',')

    expect(got.map((r) => [r.line, r.fields.name])).toEqual([
      [2, 'Mehl'],
      [4, 'Eier'],
    ])
  })
})

describe('formatQuantity', () => {
  it.each<{ quantity: number; sep: DecimalSeparator; want: string }>([
    { quantity: 2, sep: ',', want: '2' },
    { quantity: 0.5, sep: ',', want: '½' },
    { quantity: 0.25, sep: ',', want: '¼' },
    { quantity: 1.75, sep: ',', want: '1¾' },
    { quantity: 2.5, sep: '.', want: '2½' },
    { quantity: 1.2, sep: ',', want: '1,2' },
    { quantity: 1.2, sep: '.', want: '1.2' },
    { quantity: 0.333, sep: ',', want: '0,333' },
    { quantity: 1000, sep: ',', want: '1000' },
    { quantity: 0.9999, sep: ',', want: '1' },
  ])('$quantity with "$sep" is $want', ({ quantity, sep, want }) => {
    expect(formatQuantity(quantity, sep)).toBe(want)
  })
})

describe('quantityText', () => {
  it.each<{
    name: string
    format: LineFormat
    quantity: number | null
    unit: IngredientUnit | null
    want: string
  }>([
    { name: 'nothing without a quantity', format: de, quantity: null, unit: null, want: '' },
    { name: 'pieces show the number only', format: de, quantity: 2, unit: 'piece', want: '2' },
    { name: 'a quantity without a unit', format: de, quantity: 2, unit: null, want: '2' },
    { name: 'German singular', format: de, quantity: 1, unit: 'can', want: '1 Dose' },
    { name: 'German plural', format: de, quantity: 2, unit: 'can', want: '2 Dosen' },
    { name: 'half takes the singular', format: de, quantity: 0.5, unit: 'can', want: '½ Dose' },
    { name: 'German short unit', format: de, quantity: 2, unit: 'tbsp', want: '2 EL' },
    { name: 'English plural', format: en, quantity: 1.5, unit: 'clove', want: '1½ cloves' },
  ])('$name', ({ format, quantity, unit, want }) => {
    expect(quantityText({ quantity, unit }, format)).toBe(want)
  })
})

describe('ingredientLine', () => {
  it('writes quantity, unit, name, note and optional', () => {
    expect(
      ingredientLine(
        { name: 'Ingwer', quantity: 20, unit: 'g', note: 'frisch', optional: true },
        de,
      ),
    ).toBe('20 g Ingwer, frisch, optional')
  })

  it('leaves out what is empty', () => {
    expect(ingredientLine({ name: 'Salz' }, de)).toBe('Salz')
  })

  // A line the editor writes back into the field (tap to correct) gives the
  // same ingredient again, and the same line.
  it.each<{ locale: 'de' | 'en'; line: string }>([
    { locale: 'de', line: '1 Zwiebel' },
    { locale: 'de', line: '2 Zehen Knoblauch' },
    { locale: 'de', line: '1 Ingwer, daumengroß' },
    { locale: 'de', line: '1½ Dosen Kokosmilch' },
    { locale: 'de', line: '2,4 kg Kartoffeln, festkochend' },
    { locale: 'de', line: '½ TL Salz, optional' },
    { locale: 'de', line: '2 Zwiebeln, 2–3' },
    { locale: 'de', line: '1½ Dosen Mais, 1½–2½' },
    { locale: 'de', line: '½ TL Salz, 1/2–3/4, fein' },
    { locale: 'de', line: '0,333 l Sahne' },
    { locale: 'de', line: 'Pfeffer' },
    { locale: 'en', line: '2.4 kg potatoes' },
    { locale: 'en', line: '3 cloves garlic, crushed' },
    { locale: 'en', line: '1 pinch salt, optional' },
    { locale: 'en', line: '¾ cup milk' },
  ])('round trip in $locale: $line', ({ locale, line }) => {
    const format = locale === 'de' ? de : en
    const first = parseIngredientLine(line, format.decimalSeparator)
    expect(first).not.toBeNull()

    const written = ingredientLine(first!, format)
    const second = parseIngredientLine(written, format.decimalSeparator)

    expect(written).toBe(line)
    expect(second).toEqual(first)
  })
})

describe('ingredientLine of a range', () => {
  // The editor writes the start as the quantity and the range as the note.
  it.each([
    ['1½-2½ Dosen Mais', '1½ Dosen Mais, 1½–2½'],
    ['1/2-3/4 TL Salz', '½ TL Salz, 1/2–3/4'],
    ['1 1/2 - 2 1/2 EL Öl, mild', '1½ EL Öl, 1 1/2–2 1/2, mild'],
  ])('writes "%s" back as "%s"', (line, want) => {
    const first = parseIngredientLine(line, ',')!
    const written = ingredientLine(first, de)

    expect(written).toBe(want)
    expect(parseIngredientLine(written, ',')).toEqual(first)
  })
})

describe('ingredientLineProblem', () => {
  it.each<{ name: string; line: string; want: string | null }>([
    { name: 'a usual line', line: '2 EL Öl, kalt gepresst', want: null },
    { name: 'a name of 100 characters', line: `2 g ${'ä'.repeat(100)}`, want: null },
    { name: 'a name of 101 characters', line: `2 g ${'ä'.repeat(101)}`, want: 'nameTooLong' },
    { name: 'an emoji counts once', line: `${'🍋'.repeat(100)}`, want: null },
    { name: 'a note of 200 characters', line: `Salz, ${'ä'.repeat(200)}`, want: null },
    { name: 'a note of 201 characters', line: `Salz, ${'ä'.repeat(201)}`, want: 'noteTooLong' },
  ])('$name', ({ line, want }) => {
    expect(ingredientLineProblem(parseIngredientLine(line, ',')!)).toBe(want)
  })
})
