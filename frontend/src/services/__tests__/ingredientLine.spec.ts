import { describe, expect, it } from 'vitest'

import { createAppI18n } from '@/i18n'
import type { IngredientUnit } from '@/types/api'

import {
  formatQuantity,
  ingredientLine,
  ingredientLineProblem,
  type LineFormat,
  noteRange,
  parseIngredientLine,
  parseIngredientLines,
  quantityText,
  readIngredientLines,
} from '../ingredientLine'
import { ITEM_QUANTITY_MAX } from '../itemForm'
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

  // Notations of recipe pages (#457), typed or pasted. Without `sep` a line
  // reads the same in German and English.
  it.each<{
    line: string
    sep?: DecimalSeparator
    want: [quantity: number | null, unit: IngredientUnit | null, name: string, note?: string]
  }>([
    // The ending is left open, because the page does not know the quantity.
    { line: '2 Zwiebel(n)', want: [2, 'piece', 'Zwiebeln'] },
    { line: '1 Zwiebel(n)', want: [1, 'piece', 'Zwiebel'] },
    { line: '½ Zwiebel(n), rot', want: [0.5, 'piece', 'Zwiebel', 'rot'] },
    { line: '1-2 Zwiebel(n)', want: [1, 'piece', 'Zwiebeln', '1–2'] },
    { line: '1 Stück Karotte(n)', want: [1, 'piece', 'Karotte'] },
    { line: '4 Ei(er), Größe M', want: [4, 'piece', 'Eier', 'Größe M'] },
    { line: '1 Ei(er), Größe M', want: [1, 'piece', 'Ei', 'Größe M'] },
    { line: '3 große Karotte/n', want: [3, 'piece', 'große Karotten'] },
    { line: '300 g Lasagneplatte(n)', want: [300, 'g', 'Lasagneplatten'] },
    { line: '1 kg Kartoffel(n)', want: [1, 'kg', 'Kartoffeln'] },
    { line: 'Olive(n)', want: [null, null, 'Oliven'] },
    { line: '2 egg(s)', want: [2, 'piece', 'eggs'] },
    { line: '3 Zehe/n Knoblauch', want: [3, 'clove', 'Knoblauch'] },
    { line: '1 Prise(n) Salz', want: [1, 'pinch', 'Salz'] },
    { line: '1 Packung(en) Vanillezucker', want: [1, 'pack', 'Vanillezucker'] },
    { line: '4 Stück(e) Tomate(n)', want: [4, 'piece', 'Tomaten'] },
    { line: '2 Zehe(n)', want: [2, 'piece', 'Zehen'] },
    // Not an ending.
    { line: '1 l Milch (fettarm)', want: [1, 'l', 'Milch (fettarm)'] },
    { line: '2 Dosen Mais/Erbsen', want: [2, 'can', 'Mais/Erbsen'] },
    { line: '2 Vitamin(e)drinks', want: [2, 'piece', 'Vitamin(e)drinks'] },
    { line: 'example.com/en.html', want: [null, null, 'example.com/en.html'] },
    { line: '1 kg / 2 lb beef', want: [1, 'kg', '/ 2 lb beef'] },
    // Short unit words.
    { line: '1 Pkt. Vanillezucker', want: [1, 'pack', 'Vanillezucker'] },
    { line: '2 Pckg. Backpulver', want: [2, 'pack', 'Backpulver'] },
    { line: '1 Packg. Hefe', want: [1, 'pack', 'Hefe'] },
    { line: '1 Pr. Salz', want: [1, 'pinch', 'Salz'] },
    { line: '1 Msp. Zimt', want: [1, 'piece', 'Msp. Zimt'] },
    // Thirds and eighths, and the fraction slash U+2044.
    { line: '⅓ TL Muskat', want: [0.333, 'tsp', 'Muskat'] },
    { line: '1 ⅔ Dosen Mais', want: [1.667, 'can', 'Mais'] },
    { line: '⅛ l Milch', want: [0.125, 'l', 'Milch'] },
    { line: '1⅜ l Milch', want: [1.375, 'l', 'Milch'] },
    { line: '⅝ l Milch', want: [0.625, 'l', 'Milch'] },
    { line: '⅞ l Milch', want: [0.875, 'l', 'Milch'] },
    { line: '⅓–½ TL Zimt', want: [0.333, 'tsp', 'Zimt', '⅓–½'] },
    { line: '1\u20442 TL Salz', want: [0.5, 'tsp', 'Salz'] },
    // About so much.
    { line: 'ca. 200 g Feta', want: [200, 'g', 'Feta', 'ca.'] },
    { line: 'Ca. 200 g Feta, zerbröselt', want: [200, 'g', 'Feta', 'ca., zerbröselt'] },
    { line: 'ca.200g Feta', want: [200, 'g', 'Feta', 'ca.'] },
    { line: 'etwa 2-3 Zwiebel(n)', want: [2, 'piece', 'Zwiebeln', '2–3, etwa'] },
    { line: 'about ½ l milk', want: [0.5, 'l', 'milk', 'about'] },
    { line: 'ca. eine Handvoll Rucola', want: [null, null, 'ca. eine Handvoll Rucola'] },
    { line: '1 Zwiebel, ca. 200 g', want: [1, 'piece', 'Zwiebel', 'ca. 200 g'] },
    { line: 'Cayennepfeffer', want: [null, null, 'Cayennepfeffer'] },
    // American for 1½, only in English.
    { line: '1-1/2 cups flour', sep: '.', want: [1.5, 'piece', 'cups flour'] },
    { line: '1–3/4 tsp salt', sep: '.', want: [1.75, 'tsp', 'salt'] },
    { line: '1-½ tsp salt', sep: '.', want: [1.5, 'tsp', 'salt'] },
    { line: 'about 1-1/2 tsp salt', sep: '.', want: [1.5, 'tsp', 'salt', 'about'] },
    { line: '1-1/2-2 tsp salt', sep: '.', want: [1.5, 'tsp', 'salt', '1 1/2–2'] },
    { line: '1-1/2 tsp salt', sep: ',', want: [null, null, '1-1/2 tsp salt'] },
    // Still ranges in English, or part of the name.
    { line: '1/2-3/4 tsp salt', sep: '.', want: [0.5, 'tsp', 'salt', '1/2–3/4'] },
    { line: '1-1 1/2 tsp salt', sep: '.', want: [1, 'tsp', 'salt', '1–1 1/2'] },
    { line: '1-3/2 tsp salt', sep: '.', want: [1, 'tsp', 'salt', '1–3/2'] },
    { line: '2-3/4-inch steaks', sep: '.', want: [null, null, '2-3/4-inch steaks'] },
    { line: '1-1/2 inch ginger', sep: '.', want: [null, null, '1-1/2 inch ginger'] },
    { line: '1-1/2 to 2 tsp salt', sep: '.', want: [null, null, '1-1/2 to 2 tsp salt'] },
    { line: '1-1/0 tsp salt', sep: '.', want: [null, null, '1-1/0 tsp salt'] },
    { line: '1-1/2/2026 bread', sep: '.', want: [null, null, '1-1/2/2026 bread'] },
    // Stay as they were.
    { line: '7Up', want: [null, null, '7Up'] },
    { line: '1 x 400g tin tomatoes', want: [1, 'piece', 'x 400g tin tomatoes'] },
    { line: '10-12 Lasagneblätter', want: [10, 'piece', 'Lasagneblätter', '10–12'] },
    { line: '2 leicht geh. EL Mehl', want: [2, 'piece', 'leicht geh. EL Mehl'] },
    // Check boxes and headings only count when pasting.
    { line: '▢ 250 g rote Linsen', want: [null, null, '▢ 250 g rote Linsen'] },
    { line: 'Für die Béchamel', want: [null, null, 'Für die Béchamel'] },
  ])('reads $line', ({ line, sep, want: [quantity, unit, name, note = null] }) => {
    for (const [format, own] of [
      [de, ','],
      [en, '.'],
    ] as const) {
      if (sep && sep !== own) continue
      const got = parseIngredientLine(line, own)
      expect(got).toEqual({ name, quantity, unit, note, optional: false })
      // The line that the editor writes back into the field reads the same.
      expect(parseIngredientLine(ingredientLine(got!, format), own)).toEqual(got)
    }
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
    { name: 'open endings', line: `1 ${'a(n'.repeat(30_000)}` },
    { name: 'letters', line: `1 ${'a'.repeat(100_000)}1` },
    { name: 'spaces after ca.', line: `ca.${' '.repeat(100_000)}` },
    { name: 'zeros in a range', line: `1-1,${'0'.repeat(100_000)}1 g Mehl` },
    { name: 'no-break spaces in a range', line: `1-2${'\u00a0'.repeat(100_000)}1/x` },
  ])('$name', ({ line }) => {
    const start = performance.now()
    parseIngredientLine(line, ',')
    expect(performance.now() - start).toBeLessThan(200)
  })

  it.each([
    { name: 'open brackets', line: `Für ${'('.repeat(100_000)}` },
    { name: 'words', line: `Für ${'rote '.repeat(20_000)}x1` },
    { name: 'spaces in a heading', line: `Für den${' '.repeat(100_000)}Teig 1` },
  ])('$name when pasting', ({ line }) => {
    const start = performance.now()
    readIngredientLines(line, ',')
    expect(performance.now() - start).toBeLessThan(200)
  })
})

// The recipe's language need not fit the text of a range: a copy takes the
// language of who copies, and the app's may change (#497).
describe('parseIngredientLine writes a range that every language reads alike', () => {
  it.each<{ line: string; sep: DecimalSeparator; note: string; end: number }>([
    { line: '1–1,250 kg Mehl', sep: ',', note: '1–1,25', end: 1.25 },
    { line: '1-1.250 kg flour', sep: '.', note: '1–1.25', end: 1.25 },
    { line: '500–1.000 g Mehl', sep: ',', note: '500–1000', end: 1000 },
    { line: '500-1,000 g flour', sep: '.', note: '500–1000', end: 1000 },
    { line: '1.000–1.500 g Mehl', sep: ',', note: '1000–1500', end: 1500 },
    { line: '1,500–2,000 kg Mehl', sep: ',', note: '1,5–2', end: 2 },
    { line: '0,250–0,500 kg Mehl', sep: ',', note: '0,25–0,5', end: 0.5 },
    { line: '1,5–2,5 kg Mehl', sep: ',', note: '1,5–2,5', end: 2.5 },
    { line: '10–100 g Mehl', sep: ',', note: '10–100', end: 100 },
    // Without its zero it would look like 1125 in English.
    { line: '1–1,1250 kg Mehl', sep: ',', note: '1–1,1250', end: 1.125 },
  ])('$line', ({ line, sep, note, end }) => {
    const got = parseIngredientLine(line, sep)!

    expect(got.note).toBe(note)
    for (const recipeSeparator of [',', '.'] as const) {
      expect(noteRange(got.note, got.quantity!, recipeSeparator)?.end).toBe(end)
    }
  })

  it('leaves three real decimals, which stay open', () => {
    expect(parseIngredientLine('1–1,125 kg Mehl', ',')!.note).toBe('1–1,125')
  })

  it('leaves a range that is in the note already', () => {
    expect(parseIngredientLine('1 kg Mehl, 1–1,250', ',')!.note).toBe('1–1,250')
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
    { line: '▪ 2 Eier', sep: ',', want: [2, 'Eier'] },
    // Check boxes of recipe pages and notes.
    { line: '▢ 250 g rote Linsen', sep: ',', want: [250, 'rote Linsen'] },
    { line: '▢250 g rote Linsen', sep: ',', want: [250, 'rote Linsen'] },
    { line: '▢\u00a01 Zwiebel(n)', sep: ',', want: [1, 'Zwiebel'] },
    { line: '☑\uFE0F 2 Eier', sep: ',', want: [2, 'Eier'] },
    { line: '[ ] 2 Eier', sep: ',', want: [2, 'Eier'] },
    { line: '- [x] 2 Eier', sep: ',', want: [2, 'Eier'] },
    { line: '▢', sep: ',', want: null },
    { line: '▢ Salz', sep: ',', want: [null, 'Salz'] },
  ])('reads "$line" without its list sign', ({ line, sep, want }) => {
    const got = parseIngredientLines(line, sep)

    expect(got.map((i) => [i.quantity, i.name])).toEqual(want ? [want] : [])
  })

  it.each([
    'Für die Béchamel',
    'Für den Teig',
    'Für den Teig'.normalize('NFD'),
    'FÜR DEN TEIG',
    'Für die helle Soße',
    'Für Teig und Streusel',
    'Für den Teig & die Füllung',
    'Für die Béchamel (alternativ gekaufte)',
    '▢ Für den Belag',
    'Zum Bestreuen',
    'Außerdem',
    'Zutaten',
    'Zutaten für 4 Personen',
    'Zutaten für den Teig',
    'For the sauce',
    'For the cheese sauce',
    'For the Filling and the topping',
    'Ingredients',
  ])('skips the heading "%s"', (line) => {
    expect(parseIngredientLines(line, ',')).toEqual([])
  })

  it.each([
    'Für die Form Butter',
    'Für die Form etwas Butter',
    'Für die Form weiche Butter',
    'Für den Teig, kalt',
    'Zum Bestreuen Puderzucker',
    'Außerdem Salz',
    'Fett für die Form',
    'Butter for the pan',
    'Forelle',
    'Cashew-Sauce',
    'Zutatenmix',
  ])('keeps "%s", which may name an ingredient', (line) => {
    expect(parseIngredientLines(line, ',')).toHaveLength(1)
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
    { quantity: 0.333, sep: ',', want: '⅓' },
    { quantity: 0.667, sep: '.', want: '⅔' },
    { quantity: 1.333, sep: ',', want: '1⅓' },
    // Near a third, but not what "1/3" is stored as.
    { quantity: 0.334, sep: ',', want: '0,334' },
    { quantity: 0.33, sep: '.', want: '0.33' },
    // The recipe and the slip keep the decimals of an eighth (docs/design.md).
    { quantity: 0.125, sep: ',', want: '0,125' },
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
    { name: 'a third', format: de, quantity: 0.333, unit: 'tsp', want: '⅓ TL' },
    { name: 'more than one, a third', format: de, quantity: 1.333, unit: 'can', want: '1⅓ Dosen' },
    { name: 'two thirds in English', format: en, quantity: 0.667, unit: 'can', want: '⅔ can' },
    { name: 'an eighth', format: de, quantity: 0.125, unit: 'l', want: '⅛ l' },
    { name: 'an eighth in English', format: en, quantity: 0.125, unit: null, want: '⅛' },
    { name: 'an eighth above one', format: de, quantity: 1.125, unit: 'l', want: '1,125 l' },
    { name: 'three eighths', format: de, quantity: 0.375, unit: 'l', want: '0,375 l' },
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
    { locale: 'de', line: '⅓ l Sahne' },
    { locale: 'de', line: '1⅔ Dosen Mais, 1⅔–2, optional' },
    { locale: 'de', line: '⅛ l Milch' },
    { locale: 'de', line: '1,125 l Milch' },
    { locale: 'de', line: 'Pfeffer' },
    { locale: 'en', line: '2.4 kg potatoes' },
    { locale: 'en', line: '3 cloves garlic, crushed' },
    { locale: 'en', line: '1 pinch salt, optional' },
    { locale: 'en', line: '¾ cup milk' },
    { locale: 'en', line: '⅛ tsp nutmeg' },
    { locale: 'en', line: '1.125 l milk' },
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

describe('ingredientLine for every quantity the app stores', () => {
  // Three decimals, up to ITEM_QUANTITY_MAX. The text is the whole number and
  // then its part, so each part next to numbers of every length stands for all.
  const WHOLES = [0, 1, 2, 9, 10, 99, 999, 1000, 12_345, ITEM_QUANTITY_MAX - 1]

  it.each([
    ['German', de],
    ['English', en],
  ])('reads back as the same quantity in %s', (_, format) => {
    const wrong: string[] = []
    const check = (quantity: number, unit: IngredientUnit) => {
      const line = ingredientLine({ name: 'Salz', quantity, unit }, format)
      const read = parseIngredientLine(line, format.decimalSeparator)
      if (read?.quantity !== quantity || read.unit !== unit || read.name !== 'Salz') {
        wrong.push(`${quantity}: ${line}`)
      }
    }

    for (const whole of WHOLES) {
      for (let part = whole === 0 ? 1 : 0; part < 1000; part++) {
        const quantity = (whole * 1000 + part) / 1000
        check(quantity, 'l')
        check(quantity, 'piece')
      }
    }
    check(ITEM_QUANTITY_MAX, 'l')

    expect(wrong).toEqual([])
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
