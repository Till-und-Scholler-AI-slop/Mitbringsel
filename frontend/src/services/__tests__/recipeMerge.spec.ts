import { describe, expect, it } from 'vitest'

import { createAppI18n } from '@/i18n'
import { seededRandom } from '@/test/random'
import type { IngredientUnit, Unit } from '@/types/api'

import { readIngredientLines } from '../ingredientLine'
import { ITEM_NOTE_MAX_LENGTH, ITEM_QUANTITY_MAX, UNITS, validateItemName } from '../itemForm'
import { nameLength } from '../names'
import {
  type MergeItem,
  type MergeRecipe,
  type MergeRow,
  type MergeText,
  type Need,
  type NeedIngredient,
  needsOf,
  mergeNeeds,
  type NewItemFields,
} from '../recipeMerge'

// The texts of a language, as the sheet will build them from vue-i18n.
function textFor(locale: 'de' | 'en'): MergeText {
  const { t } = createAppI18n([locale], locale).global
  return {
    decimalSeparator: locale === 'de' ? ',' : '.',
    unitWord: (unit, count) => t(`ingredientUnits.${unit}`, count),
    share: (amount, title) => t('recipes.merge.share', { amount, title }),
  }
}
const de = textFor('de')
const en = textFor('en')

const lasagne: MergeRecipe = { id: 'lasagne', title: 'Lasagne' }
const same = { from: 4, to: 4 }

function ing(
  name: string,
  quantity: number | null = null,
  unit: IngredientUnit | null = null,
  more: Partial<NeedIngredient> = {},
): NeedIngredient {
  return { name, quantity, unit, note: null, optional: false, ...more }
}

function open(
  name: string,
  quantity: number | null = null,
  unit: Unit | null = null,
  more: Partial<MergeItem> = {},
): MergeItem {
  return { id: `${name}-id`, name, quantity, unit, note: null, ...more }
}

function fields(
  name: string,
  quantity: number | null = null,
  unit: Unit | null = null,
  note: string | null = null,
): NewItemFields {
  return { name, quantity, unit, note }
}

function merge(
  items: MergeItem[],
  ingredients: NeedIngredient[],
  { servings = same, recipe = lasagne, text = de } = {},
): MergeRow[] {
  return mergeNeeds(needsOf(ingredients, servings, text, 'de'), items, recipe, text)
}

// Rows without their need, for comparing.
function results(rows: MergeRow[]) {
  return rows.map((row) => {
    const { need, ...result } = row
    expect(need).toBeDefined()
    return result
  })
}

describe('the examples of the plan', () => {
  it.each<{
    name: string
    items: MergeItem[]
    ingredients: NeedIngredient[]
    want: ReturnType<typeof results>
  }>([
    {
      name: 'Mehl 500 g + 200 g Mehl',
      items: [open('Mehl', 500, 'g')],
      ingredients: [ing('Mehl', 200, 'g')],
      want: [
        {
          kind: 'update',
          itemId: 'Mehl-id',
          quantity: 700,
          unit: 'g',
          note: { from: null, to: '200 g für Lasagne' },
          fallback: fields('Mehl', 200, 'g'),
        },
      ],
    },
    {
      name: 'Mehl 1 kg, „Type 405“ + 200 g Mehl',
      items: [open('Mehl', 1, 'kg', { note: 'Type 405' })],
      ingredients: [ing('Mehl', 200, 'g')],
      want: [
        {
          kind: 'update',
          itemId: 'Mehl-id',
          quantity: 1.2,
          unit: 'kg',
          note: { from: 'Type 405', to: 'Type 405 · 200 g für Lasagne' },
          fallback: fields('Mehl', 200, 'g'),
        },
      ],
    },
    {
      name: 'Eier 6 + 3 Eier',
      items: [open('Eier', 6)],
      ingredients: [ing('Eier', 3, 'piece')],
      want: [
        {
          kind: 'update',
          itemId: 'Eier-id',
          quantity: 9,
          unit: null,
          note: { from: null, to: '3 für Lasagne' },
          fallback: fields('Eier', 3, 'piece'),
        },
      ],
    },
    {
      name: 'Butter 250 g + 100 g (Teig), 50 g (Füllung), 1 EL (Form)',
      items: [open('Butter', 250, 'g')],
      ingredients: [
        ing('Butter', 100, 'g', { note: 'Teig' }),
        ing('Butter', 50, 'g', { note: 'Füllung' }),
        ing('Butter', 1, 'tbsp', { note: 'Form' }),
      ],
      want: [
        {
          kind: 'update',
          itemId: 'Butter-id',
          quantity: 400,
          unit: 'g',
          note: { from: null, to: '150 g + 1 EL für Lasagne' },
          fallback: fields('Butter', 150, 'g', '+ 1 EL'),
        },
      ],
    },
    {
      // The row has no recipeId: the item stays "Aus Rezept: Pizza".
      name: 'Mehl 300 g, aus „Pizza“ + 200 g Mehl',
      items: [open('Mehl', 300, 'g', { recipeId: 'pizza' })],
      ingredients: [ing('Mehl', 200, 'g')],
      want: [
        {
          kind: 'update',
          itemId: 'Mehl-id',
          quantity: 500,
          unit: 'g',
          note: { from: null, to: '200 g für Lasagne' },
          fallback: fields('Mehl', 200, 'g'),
        },
      ],
    },
    {
      name: 'nothing + 200 g Mehl',
      items: [],
      ingredients: [ing('Mehl', 200, 'g')],
      want: [{ kind: 'create', item: fields('Mehl', 200, 'g'), beside: null }],
    },
    {
      name: 'nothing + 2 EL Öl',
      items: [],
      ingredients: [ing('Öl', 2, 'tbsp')],
      want: [{ kind: 'create', item: fields('Öl', null, null, '2 EL'), beside: null }],
    },
    {
      name: 'Mehl 1 Packung + 200 g Mehl',
      items: [open('Mehl', 1, 'pack')],
      ingredients: [ing('Mehl', 200, 'g')],
      want: [{ kind: 'create', item: fields('Mehl', 200, 'g'), beside: 'Mehl' }],
    },
    {
      name: 'Mehl, ohne Menge + 200 g Mehl',
      items: [open('Mehl')],
      ingredients: [ing('Mehl', 200, 'g')],
      want: [{ kind: 'create', item: fields('Mehl', 200, 'g'), beside: 'Mehl' }],
    },
    {
      name: 'Salz 500 g + Salz',
      items: [open('Salz', 500, 'g')],
      ingredients: [ing('Salz')],
      want: [{ kind: 'covered', itemId: 'Salz-id', item: fields('Salz') }],
    },
    {
      // Checked items are no open items, so the caller does not pass them.
      name: 'Milch 1 l, abgehakt + 200 ml Milch',
      items: [],
      ingredients: [ing('Milch', 200, 'ml')],
      want: [{ kind: 'create', item: fields('Milch', 200, 'ml'), beside: null }],
    },
  ])('$name', ({ items, ingredients, want }) => {
    expect(results(merge(items, ingredients))).toEqual(want)
  })
})

describe('needsOf', () => {
  const need = (name: string, more: Partial<Need> = {}): Need => ({
    name,
    optional: false,
    quantity: null,
    unit: null,
    rest: null,
    restIsBought: false,
    onlyPinches: false,
    ...more,
  })

  it.each<{
    name: string
    ingredients: NeedIngredient[]
    servings?: { from: number; to: number }
    want: Need[]
  }>([
    { name: 'nothing', ingredients: [], want: [] },
    { name: 'no amount', ingredients: [ing('Salz')], want: [need('Salz')] },
    {
      name: 'fields left out',
      ingredients: [{ name: 'Salz' }, { name: 'Eier', quantity: 2 }],
      want: [need('Salz'), need('Eier', { quantity: 2 })],
    },
    {
      name: 'the same name in other case, spaces and notes',
      ingredients: [ing(' Rote  Paprika', 1, 'piece', { note: 'fein' }), ing('rote paprika', 2)],
      want: [need('Rote  Paprika', { quantity: 3, unit: 'piece' })],
    },
    {
      name: 'accents and plurals are other names',
      ingredients: [ing('Creme'), ing('Crème'), ing('Zwiebel', 1), ing('Zwiebeln', 1)],
      want: [
        need('Creme'),
        need('Crème'),
        need('Zwiebel', { quantity: 1 }),
        need('Zwiebeln', { quantity: 1 }),
      ],
    },
    {
      name: 'the order of the recipe',
      ingredients: [ing('Öl', 1, 'tbsp'), ing('Mehl', 1, 'kg'), ing('Öl', 100, 'ml')],
      want: [
        need('Öl', { quantity: 100, unit: 'ml', rest: '1 EL' }),
        need('Mehl', { quantity: 1, unit: 'kg' }),
      ],
    },
    {
      name: 'kg and g in the smaller unit',
      ingredients: [ing('Mehl', 1, 'kg'), ing('Mehl', 5, 'g')],
      want: [need('Mehl', { quantity: 1005, unit: 'g' })],
    },
    {
      name: 'different units in whole g and ml from 10 on',
      ingredients: [
        ing('Milch', 0.333, 'l'),
        ing('Milch', 50, 'ml'),
        ing('Mehl', 12.5, 'g'),
        ing('Mehl', 1, 'kg'),
        ing('Hefe', 0.002, 'kg'),
        ing('Hefe', 1.5, 'g'),
      ],
      want: [
        need('Milch', { quantity: 383, unit: 'ml' }),
        need('Mehl', { quantity: 1013, unit: 'g' }),
        need('Hefe', { quantity: 3.5, unit: 'g' }),
      ],
    },
    {
      name: 'one unit as entered',
      ingredients: [ing('Hefe', 12.5, 'g'), ing('Mehl', 12.5, 'g'), ing('Mehl', 0.25, 'g')],
      want: [
        need('Hefe', { quantity: 12.5, unit: 'g' }),
        need('Mehl', { quantity: 12.75, unit: 'g' }),
      ],
    },
    {
      name: 'amounts that do not add up',
      ingredients: [ing('Zwiebeln', 2, 'piece'), ing('Zwiebeln', 100, 'g'), ing('Zwiebeln')],
      want: [
        need('Zwiebeln', { quantity: 2, unit: 'piece' }),
        need('Zwiebeln', { quantity: 100, unit: 'g' }),
      ],
    },
    {
      name: 'spoons add up per unit',
      ingredients: [ing('Öl', 1, 'tbsp'), ing('Öl', 1, 'tsp'), ing('Öl', 2, 'tbsp')],
      want: [need('Öl', { rest: '3 EL + 1 TL' })],
    },
    {
      name: 'cans are bought, spoons join them',
      ingredients: [ing('Kokosmilch', 2, 'tbsp'), ing('Kokosmilch', 1, 'can')],
      want: [need('Kokosmilch', { rest: '1 Dose + 2 EL', restIsBought: true })],
    },
    {
      name: 'cans next to grams',
      ingredients: [ing('Tomaten', 500, 'g'), ing('Tomaten', 2, 'can')],
      want: [
        need('Tomaten', { quantity: 500, unit: 'g' }),
        need('Tomaten', { rest: '2 Dosen', restIsBought: true }),
      ],
    },
    {
      name: 'optional only if all are',
      ingredients: [
        ing('Chili', 1, 'piece', { optional: true }),
        ing('Chili', 1, 'pinch', { optional: true }),
        ing('Käse', 50, 'g', { optional: true }),
        ing('Käse'),
      ],
      want: [
        need('Chili', { quantity: 1, unit: 'piece', rest: '1 Prise', optional: true }),
        need('Käse', { quantity: 50, unit: 'g' }),
      ],
    },
    {
      name: 'only pinches',
      ingredients: [
        ing('Zucker', 1, 'pinch'),
        ing('Zimt', 1, 'pinch'),
        ing('Zimt'),
        ing('Zimt', 2, 'pinch'),
      ],
      want: [
        need('Zucker', { rest: '1 Prise', onlyPinches: true }),
        need('Zimt', { rest: '3 Prisen', onlyPinches: true }),
      ],
    },
    {
      name: 'not only pinches',
      ingredients: [
        ing('Salz'),
        ing('Öl', 1, 'tbsp'),
        ing('Zucker', 1, 'pinch'),
        ing('Zucker', 1, 'tsp'),
        ing('Mehl', 1, 'pinch'),
        ing('Mehl', 100, 'g'),
        ing('Minze', 1, 'pinch'),
        ing('Minze', 1, 'bunch'),
      ],
      want: [
        need('Salz'),
        need('Öl', { rest: '1 EL' }),
        need('Zucker', { rest: '1 Prise + 1 TL' }),
        need('Mehl', { quantity: 100, unit: 'g', rest: '1 Prise' }),
        need('Minze', { rest: '1 Bund + 1 Prise', restIsBought: true }),
      ],
    },
    {
      name: 'the end of a range',
      ingredients: [
        ing('Äpfel', 2, 'piece', { note: '2–3, geschält' }),
        ing('Öl', 2, 'tbsp', { note: '2–3' }),
        ing('Ingwer', 2, 'piece', { note: '2–3 cm dick' }),
      ],
      want: [
        need('Äpfel', { quantity: 3, unit: 'piece' }),
        need('Öl', { rest: '3 EL' }),
        need('Ingwer', { quantity: 2, unit: 'piece' }),
      ],
    },
    {
      // The recipe reads "3–4", "3–4 Packungen", "3–4 Dosen" and so on.
      name: 'the end of a scaled range, counted in whole numbers',
      ingredients: [
        ing('Äpfel', 2, 'piece', { note: '2–3' }),
        ing('Birnen', 2, null, { note: '2–3' }),
        ing('Hefe', 2, 'pack', { note: '2–3' }),
        ing('Tomaten', 2, 'can', { note: '2–3' }),
        ing('Knoblauch', 2, 'clove', { note: '2–3, gehackt' }),
        ing('Petersilie', 2, 'bunch', { note: '2–3' }),
      ],
      servings: { from: 5, to: 7 },
      want: [
        need('Äpfel', { quantity: 4, unit: 'piece' }),
        need('Birnen', { quantity: 4 }),
        need('Hefe', { quantity: 4, unit: 'pack' }),
        need('Tomaten', { rest: '4 Dosen', restIsBought: true }),
        need('Knoblauch', { rest: '4 Zehen' }),
        need('Petersilie', { rest: '4 Bund', restIsBought: true }),
      ],
    },
    {
      // 4.2 as a single amount, "0,35–0,7" and "3–4" with "1,4" next to it.
      name: 'pieces rounded up: a single amount, a range below 1, a range with a single one',
      ingredients: [
        ing('Eier', 3, 'piece'),
        ing('Melone', 0.25, 'piece', { note: '¼–½' }),
        ing('Äpfel', 2, 'piece', { note: '2–3' }),
        ing('Äpfel', 1, 'piece'),
      ],
      servings: { from: 5, to: 7 },
      want: [
        need('Eier', { quantity: 5, unit: 'piece' }),
        need('Melone', { quantity: 1, unit: 'piece' }),
        need('Äpfel', { quantity: 6, unit: 'piece' }),
      ],
    },
    {
      name: 'a scaled range that is not counted, below 1, or a single amount',
      ingredients: [
        ing('Öl', 2, 'tbsp', { note: '2–3' }),
        ing('Mais', 0.25, 'can', { note: '¼–½' }),
        ing('Bohnen', 1.5, 'can'),
      ],
      servings: { from: 5, to: 7 },
      want: [
        need('Öl', { rest: '4,2 EL' }),
        need('Mais', { rest: '0,7 Dose', restIsBought: true }),
        need('Bohnen', { rest: '2,1 Dosen', restIsBought: true }),
      ],
    },
    {
      name: 'a scaled range next to a single amount',
      ingredients: [ing('Tomaten', 2, 'can', { note: '2–3' }), ing('Tomaten', 1, 'can')],
      servings: { from: 3, to: 4 },
      want: [need('Tomaten', { rest: '5⅓ Dosen', restIsBought: true })],
    },
    {
      // A sixth is stored as 0.167: added up first, it is ⅔ with the half.
      name: 'single amounts added up before scaling',
      ingredients: [ing('Bohnen', 0.5, 'can'), ing('Bohnen', 0.167, 'can')],
      servings: { from: 2, to: 11 },
      want: [need('Bohnen', { rest: '3⅔ Dosen', restIsBought: true })],
    },
    {
      name: 'a range for the same servings as entered, pieces rounded up',
      ingredients: [
        ing('Tomaten', 1.5, 'can', { note: '1½–2½' }),
        ing('Äpfel', 1.5, 'piece', { note: '1½–2½' }),
      ],
      want: [
        need('Tomaten', { rest: '2½ Dosen', restIsBought: true }),
        need('Äpfel', { quantity: 3, unit: 'piece' }),
      ],
    },
    {
      name: 'a range written backwards',
      ingredients: [ing('Äpfel', 3, 'piece', { note: '3–2' })],
      want: [need('Äpfel', { quantity: 3, unit: 'piece' })],
    },
    {
      name: 'pieces and packs rounded up, the rest not',
      ingredients: [
        ing('Zwiebeln', 1.5, 'piece'),
        ing('Limetten', 0.5),
        ing('Hefe', 0.5, 'pack'),
        ing('Mehl', 0.5, 'kg'),
        ing('Bohnen', 1.5, 'can'),
      ],
      want: [
        need('Zwiebeln', { quantity: 2, unit: 'piece' }),
        need('Limetten', { quantity: 1 }),
        need('Hefe', { quantity: 1, unit: 'pack' }),
        need('Mehl', { quantity: 0.5, unit: 'kg' }),
        need('Bohnen', { rest: '1½ Dosen', restIsBought: true }),
      ],
    },
    {
      name: 'rounded up after adding up',
      ingredients: [ing('Zwiebeln', 1.5, 'piece'), ing('Zwiebeln', 0.5, 'piece')],
      want: [need('Zwiebeln', { quantity: 2, unit: 'piece' })],
    },
    {
      name: 'three times two thirds is 2',
      ingredients: Array.from({ length: 3 }, () => ing('Zwiebeln', 0.667, 'piece')),
      want: [need('Zwiebeln', { quantity: 2, unit: 'piece' })],
    },
    {
      // Stored as 0.167, which adds up to 1.002.
      name: 'six times a sixth is 1',
      ingredients: Array.from({ length: 6 }, () => ing('Melone', 0.167, 'piece')),
      want: [need('Melone', { quantity: 1, unit: 'piece' })],
    },
    {
      name: 'three times two thirds, 25 times as much',
      ingredients: Array.from({ length: 3 }, () => ing('Zwiebeln', 0.667, 'piece')),
      servings: { from: 1, to: 25 },
      want: [need('Zwiebeln', { quantity: 50, unit: 'piece' })],
    },
    {
      name: 'scaled like the recipe reads',
      ingredients: [
        ing('Mehl', 100, 'g'),
        ing('Eier', 4, 'piece'),
        ing('Milch', 1, 'l'),
        ing('Salz', 1, 'tsp'),
      ],
      servings: { from: 3, to: 1 },
      want: [
        need('Mehl', { quantity: 33, unit: 'g' }),
        need('Eier', { quantity: 2, unit: 'piece' }),
        need('Milch', { quantity: 0.33, unit: 'l' }),
        need('Salz', { rest: '⅓ TL' }),
      ],
    },
    {
      name: 'never 0, at most 3 decimals',
      ingredients: [ing('Safran', 0.0001, 'g'), ing('Mehl', 1.23456, 'kg')],
      want: [
        need('Safran', { quantity: 0.001, unit: 'g' }),
        need('Mehl', { quantity: 1.235, unit: 'kg' }),
      ],
    },
    {
      name: 'above the limit in the larger unit',
      ingredients: [
        ing('Mehl', 60_000, 'g'),
        ing('Mehl', 60_000, 'g'),
        ing('Milch', 100_001, 'ml'),
      ],
      want: [
        need('Mehl', { quantity: 120, unit: 'kg' }),
        need('Milch', { quantity: 100.001, unit: 'l' }),
      ],
    },
  ])('$name', ({ ingredients, servings = same, want }) => {
    expect(needsOf(ingredients, servings, de, 'de')).toEqual(want)
  })

  // Read in the language of the recipe, whatever that of the app (#473).
  it.each<{ locale: 'de' | 'en'; small: string; large: string }>([
    { locale: 'de', small: '1–1,250', large: '500–1.000' },
    { locale: 'en', small: '1–1.250', large: '500–1,000' },
  ])('ranges of a recipe in $locale: $small kg, $large g', ({ locale, small, large }) => {
    const ingredients = [
      ing('Mehl', 1, 'kg', { note: small }),
      ing('Linsen', 500, 'g', { note: large }),
    ]
    for (const format of [de, en]) {
      expect(needsOf(ingredients, same, format, locale)).toMatchObject([
        { name: 'Mehl', quantity: 1.25, unit: 'kg' },
        { name: 'Linsen', quantity: 1000, unit: 'g' },
      ])
    }
  })

  it('writes the end of a range in the language of the app', () => {
    const ingredients = [ing('Öl', 1, 'tbsp', { note: '1–1,2' })]
    expect(needsOf(ingredients, same, en, 'de')).toMatchObject([{ rest: '1.2 tbsp' }])
  })
})

// Lines as recipe pages write them (#457), read by the editor and put on a
// list. Units and endings that it knows let the same ingredient add up.
describe('needsOf lines pasted from a recipe page', () => {
  function pasted(text: string, format: MergeText, servings = same, locale: 'de' | 'en' = 'de') {
    const lines = readIngredientLines(text, format.decimalSeparator).map((read) => read.fields)
    return needsOf(lines, servings, format, locale).map((n) => [n.name, n.quantity, n.unit, n.rest])
  }

  it.each<{ name: string; text: string; servings?: typeof same; want: unknown[] }>([
    {
      name: '"ca." is only a note',
      text: '▢ ca. 200 g Feta\n▢ 100 g Feta',
      want: [['Feta', 300, 'g', null]],
    },
    {
      name: 'of a range with "ca." the end counts, scaled too',
      text: 'ca. 2-3 Zwiebel(n)',
      servings: { from: 4, to: 8 },
      want: [['Zwiebeln', 6, 'piece', null]],
    },
    {
      name: 'packs in every spelling, no heading',
      text: 'Für den Teig\n1 Pkt. Vanillezucker\nFür den Belag\n2 Packung(en) Vanillezucker',
      want: [['Vanillezucker', 3, 'pack', null]],
    },
    {
      name: 'open endings of counted words and units',
      text: '2 Zwiebel(n)\n3 Zwiebel/n\n3 Zehe/n Knoblauch\n1 Zehe(n) Knoblauch',
      want: [
        ['Zwiebeln', 5, 'piece', null],
        ['Knoblauch', null, null, '4 Zehen'],
      ],
    },
    {
      name: 'thirds and eighths',
      text: '⅓ TL Muskat\n⅔ TL Muskat\n⅛ l Milch\n⅛ l Milch',
      want: [
        ['Muskat', null, null, '1 TL'],
        ['Milch', 0.25, 'l', null],
      ],
    },
  ])('$name', ({ text, servings, want }) => {
    expect(pasted(text, de, servings)).toEqual(want)
  })

  it('counts "1-1/2" as 1½ in English', () => {
    expect(pasted('1-1/2 tsp salt\n1/2 tsp salt', en)).toEqual([['salt', null, null, '2 tsp']])
  })

  it('buys as much whatever language the recipe is saved in (#497)', () => {
    for (const locale of ['de', 'en'] as const) {
      expect(pasted('1–1,250 kg Mehl\n500–1.000 g Zucker', de, same, locale)).toEqual([
        ['Mehl', 1.25, 'kg', null],
        ['Zucker', 1000, 'g', null],
      ])
    }
  })
})

describe('mergeNeeds', () => {
  // The kind, the item and the amount of each row, for cases without notes.
  function brief(rows: MergeRow[]): string[] {
    return rows.map((row) => {
      if (row.kind === 'tooLarge') return row.kind
      if (row.kind === 'covered') return `covered by ${row.itemId}`
      if (row.kind === 'update') return `${row.itemId}: ${row.quantity} ${row.unit}`
      const { quantity, unit } = row.item
      return `new: ${quantity} ${unit}${row.beside === null ? '' : `, beside ${row.beside}`}`
    })
  }

  it.each<{ name: string; items: MergeItem[]; ingredients: NeedIngredient[]; want: string[] }>([
    {
      name: 'kg onto g',
      items: [open('Mehl', 500, 'g')],
      ingredients: [ing('Mehl', 1.5, 'kg')],
      want: ['Mehl-id: 2000 g'],
    },
    {
      name: 'ml onto l',
      items: [open('Milch', 1, 'l')],
      ingredients: [ing('Milch', 250, 'ml')],
      want: ['Milch-id: 1.25 l'],
    },
    {
      name: 'a count onto pieces',
      items: [open('Eier', 6, 'piece')],
      ingredients: [ing('Eier', 3)],
      want: ['Eier-id: 9 piece'],
    },
    {
      name: 'packs onto packs',
      items: [open('Hefe', 1, 'pack')],
      ingredients: [ing('Hefe', 2, 'pack')],
      want: ['Hefe-id: 3 pack'],
    },
    {
      name: 'pieces not onto packs',
      items: [open('Hefe', 1, 'pack')],
      ingredients: [ing('Hefe', 2, 'piece')],
      want: ['new: 2 piece, beside Hefe'],
    },
    {
      name: 'no floating point noise',
      items: [open('Mehl', 0.1, 'kg')],
      ingredients: [ing('Mehl', 0.2, 'kg')],
      want: ['Mehl-id: 0.3 kg'],
    },
    {
      name: 'the same name in other case and spaces',
      items: [open(' rote  PAPRIKA', 1, 'piece')],
      ingredients: [ing('Rote Paprika', 1, 'piece')],
      want: [' rote  PAPRIKA-id: 2 piece'],
    },
    {
      name: 'another name stands alone',
      items: [open('Zwiebel', 1, 'piece')],
      ingredients: [ing('Zwiebeln', 1, 'piece')],
      want: ['new: 1 piece'],
    },
    {
      name: 'the first item whose unit fits',
      items: [
        open('Mehl', null, null, { id: 'plain' }),
        open('Mehl', 1, 'pack', { id: 'pack' }),
        open('Mehl', 1, 'kg', { id: 'kg' }),
        open('Mehl', 500, 'g', { id: 'g' }),
      ],
      ingredients: [ing('Mehl', 500, 'g')],
      want: ['kg: 1.5 kg'],
    },
    {
      name: 'a unit without a quantity is no quantity',
      items: [open('Mehl', null, 'g')],
      ingredients: [ing('Mehl', 500, 'g')],
      want: ['new: 500 g, beside Mehl'],
    },
    {
      name: 'two kinds of one name onto two items, in the order of the recipe',
      items: [open('Zwiebeln', 1, 'kg', { id: 'kg' }), open('Zwiebeln', 3, null, { id: 'count' })],
      ingredients: [ing('Zwiebeln', 2, 'piece'), ing('Mehl', 1, 'kg'), ing('Zwiebeln', 100, 'g')],
      want: ['count: 5 null', 'kg: 1.1 kg', 'new: 1 kg'],
    },
    {
      name: 'spoons are covered by any amount',
      items: [open('Öl', 1, 'l')],
      ingredients: [ing('Öl', 2, 'tbsp')],
      want: ['covered by Öl-id'],
    },
    {
      name: 'cloves and slices are covered',
      items: [open('Knoblauch'), open('Käse', 200, 'g')],
      ingredients: [ing('Knoblauch', 2, 'clove'), ing('Käse', 2, 'slice')],
      want: ['covered by Knoblauch-id', 'covered by Käse-id'],
    },
    {
      name: 'cans and bunches are not',
      items: [open('Tomaten'), open('Petersilie')],
      ingredients: [ing('Tomaten', 2, 'can'), ing('Petersilie', 1, 'bunch')],
      want: ['new: null null, beside Tomaten', 'new: null null, beside Petersilie'],
    },
    {
      name: 'covered by the first of two items',
      items: [open('Salz', null, null, { id: 'one' }), open('Salz', 1, 'pack', { id: 'two' })],
      ingredients: [ing('Salz')],
      want: ['covered by one'],
    },
    {
      name: 'beside the first of two items',
      items: [open('Salz', 1, 'pack'), open('SALZ')],
      ingredients: [ing('Salz', 100, 'g')],
      want: ['new: 100 g, beside Salz'],
    },
    {
      name: 'no amount is covered by none',
      items: [open('Salz')],
      ingredients: [ing('Salz')],
      want: ['covered by Salz-id'],
    },
    {
      name: 'exactly the limit',
      items: [open('Mehl', 99_000, 'g')],
      ingredients: [ing('Mehl', 1000, 'g')],
      want: ['Mehl-id: 100000 g'],
    },
    {
      name: 'above the limit in the larger unit',
      items: [open('Mehl', 99_000, 'g'), open('Milch', 100_000, 'ml')],
      ingredients: [ing('Mehl', 1001, 'g'), ing('Milch', 1, 'ml')],
      want: ['Mehl-id: 100.001 kg', 'Milch-id: 100.001 l'],
    },
    {
      name: 'only the sum is too large',
      items: [open('Mehl', 100_000, 'kg'), open('Eier', 99_999)],
      ingredients: [ing('Mehl', 1, 'g'), ing('Eier', 2, 'piece')],
      want: ['new: 1 g, beside Mehl', 'new: 2 piece, beside Eier'],
    },
    {
      // Simple to explain: the first item that fits decides.
      name: 'the sum is too large for the first of two items',
      items: [open('Eier', 99_999, null, { id: 'full' }), open('Eier', 1, null, { id: 'free' })],
      ingredients: [ing('Eier', 2, 'piece')],
      want: ['new: 2 piece, beside Eier'],
    },
    {
      name: 'too large even in kg',
      items: [],
      ingredients: [ing('Mehl', 60_000, 'kg'), ing('Mehl', 60_000, 'kg')],
      want: ['tooLarge'],
    },
    {
      name: 'the recipe alone is too large',
      items: [open('Eier', 1)],
      ingredients: [ing('Eier', 60_000), ing('Eier', 60_000), ing('Mehl', 60_000, 'kg')],
      want: ['tooLarge', 'new: 60000 kg'],
    },
  ])('$name', ({ items, ingredients, want }) => {
    expect(brief(merge(items, ingredients))).toEqual(want)
  })

  it.each<{ name: string; start: MergeItem; ingredient: NeedIngredient; want: number[] }>([
    {
      name: '⅔ kg',
      start: open('Mehl', 0.667, 'kg'),
      ingredient: ing('Mehl', 0.667, 'kg'),
      want: [1.333, 2, 2.667, 3.333, 4],
    },
    {
      name: '⅓ kg',
      start: open('Mehl', 0.333, 'kg'),
      ingredient: ing('Mehl', 0.333, 'kg'),
      want: [0.667, 1, 1.333, 1.667, 2],
    },
    {
      // Each time as so many whole millilitres.
      name: '⅓ l onto ml',
      start: open('Milch', 500, 'ml'),
      ingredient: ing('Milch', 0.333, 'l'),
      want: [833, 1166, 1499],
    },
    {
      name: '333 ml onto l, which is no third',
      start: open('Milch', 1, 'l'),
      ingredient: ing('Milch', 333, 'ml'),
      want: [1.333, 1.666, 1.999],
    },
  ])('adds up thirds put on the list again and again: $name', ({ start, ingredient, want }) => {
    let item = start
    const totals = want.map(() => {
      const [row] = merge([item], [ingredient])
      if (row?.kind !== 'update') throw new Error(`expected an update, got ${row?.kind}`)
      item = { ...item, quantity: row.quantity, unit: row.unit }
      return row.quantity
    })
    expect(totals).toEqual(want)
  })

  it('puts cans in a row of their own', () => {
    expect(results(merge([open('Tomaten', 500, 'g')], [ing('Tomaten', 2, 'can')]))).toEqual([
      { kind: 'create', item: fields('Tomaten', null, null, '2 Dosen'), beside: 'Tomaten' },
    ])
  })

  it('keeps each need with its row', () => {
    const needs = needsOf([ing('Salz'), ing('Mehl', 1, 'kg')], same, de, 'de')
    const rows = mergeNeeds(needs, [open('Salz')], lasagne, de)
    expect(rows.map((row) => row.need)).toEqual(needs)
  })

  describe('needs changed by hand', () => {
    it('adds the amount given to spoons', () => {
      const [oil] = needsOf([ing('Öl', 2, 'tbsp')], same, de, 'de')
      const rows = mergeNeeds(
        [{ ...oil!, quantity: 1, unit: 'l' }],
        [open('Öl', 1, 'l')],
        lasagne,
        de,
      )
      expect(brief(rows)).toEqual(['Öl-id: 2 l'])
    })

    it('covers a need whose amount was cleared', () => {
      const [flour] = needsOf([ing('Mehl', 200, 'g')], same, de, 'de')
      const rows = mergeNeeds([{ ...flour!, quantity: null }], [open('Mehl', 1, 'kg')], lasagne, de)
      expect(results(rows)).toEqual([{ kind: 'covered', itemId: 'Mehl-id', item: fields('Mehl') }])
    })

    it('never adds two needs to one item', () => {
      const [pieces, grams] = needsOf(
        [ing('Zwiebeln', 2, 'piece'), ing('Zwiebeln', 100, 'g')],
        same,
        de,
        'de',
      )
      const rows = mergeNeeds(
        [{ ...pieces!, quantity: 300, unit: 'g' }, grams!],
        [open('Zwiebeln', 1, 'kg')],
        lasagne,
        de,
      )
      expect(brief(rows)).toEqual(['Zwiebeln-id: 1.3 kg', 'new: 100 g, beside Zwiebeln'])
    })
  })

  describe('the note', () => {
    function noteOf(
      item: Partial<MergeItem>,
      recipe = lasagne,
      ingredients = [ing('Mehl', 200, 'g')],
      text = de,
    ) {
      const [row] = merge([open('Mehl', 1, 'kg', item)], ingredients, { recipe, text })
      if (row?.kind !== 'update') throw new Error(`expected an update, got ${row?.kind}`)
      return row.note
    }

    it('appends a second recipe', () => {
      const note = '200 g für Lasagne'
      expect(noteOf({ note }, { id: 'pizza', title: 'Pizza' })).toEqual({
        from: note,
        to: '200 g für Lasagne · 200 g für Pizza',
      })
    })

    it('stays the same if the item came from the same recipe', () => {
      expect(noteOf({ recipeId: 'lasagne', note: 'Type 405' })).toBeNull()
    })

    const quiche = { id: 'quiche', title: 'Quiche' }
    const flour = [ing('Mehl', 200, 'g')]
    const butter = [ing('Mehl', 150, 'g'), ing('Mehl', 1, 'tbsp')]

    describe('of the same recipe again adds up', () => {
      it.each<{ note: string; ingredients?: NeedIngredient[]; text?: MergeText; to: string }>([
        { note: '200 g für Quiche', to: '400 g für Quiche' },
        { note: 'Bio · 100 g für Quiche', to: 'Bio · 300 g für Quiche' },
        {
          note: '200 g für Quiche · 100 g für Lasagne',
          to: '400 g für Quiche · 100 g für Lasagne',
        },
        {
          note: '150 g + 1 EL für Quiche',
          ingredients: butter,
          to: '300 g + 2 EL für Quiche',
        },
        // Written twice by an older version of the app.
        { note: '200 g für Quiche · Bio · 200 g für Quiche', to: '600 g für Quiche · Bio' },
        // One amount in g and kg, in the smaller unit as needsOf has it.
        { note: '1½ kg für Quiche', to: '1700 g für Quiche' },
        { note: '900 g für Quiche', to: '1100 g für Quiche' },
        {
          note: '200 g für Quiche',
          ingredients: [ing('Mehl', 1.2, 'kg')],
          to: '1400 g für Quiche',
        },
        {
          note: '1,2 kg für Quiche',
          ingredients: [ing('Mehl', 1.25, 'kg')],
          to: '2,45 kg für Quiche',
        },
        { note: '99900 g für Quiche', to: '100,1 kg für Quiche' },
        {
          note: '⅓ kg für Quiche',
          ingredients: [ing('Mehl', 0.667, 'kg')],
          to: '1 kg für Quiche',
        },
        // The recipe view says "⅛" here, the notes do not (#668).
        {
          note: '0,125 kg für Quiche',
          ingredients: [ing('Mehl', 1, 'kg')],
          to: '1,125 kg für Quiche',
        },
        {
          note: '0,1 kg für Quiche',
          ingredients: [ing('Mehl', 0.025, 'kg')],
          to: '0,125 kg für Quiche',
        },
        {
          note: '100 g + 0,125 TL für Quiche',
          ingredients: [ing('Mehl', 150, 'g'), ing('Mehl', 0.5, 'tsp')],
          to: '250 g + 0,625 TL für Quiche',
        },
        // Different spoons side by side, singular to plural.
        {
          note: '150 g + 1 TL für Quiche',
          ingredients: butter,
          to: '300 g + 1 TL + 1 EL für Quiche',
        },
        { note: '150 g für Quiche', ingredients: butter, to: '300 g + 1 EL für Quiche' },
        {
          note: '100 g + 1 Prise für Quiche',
          ingredients: [...flour, ing('Mehl', 1, 'pinch')],
          to: '300 g + 2 Prisen für Quiche',
        },
        {
          note: '1.2 kg + ½ tsp for Quiche',
          ingredients: [ing('Mehl', 1.25, 'kg'), ing('Mehl', 1, 'tsp')],
          text: en,
          to: '2.45 kg + 1½ tsp for Quiche',
        },
        {
          note: 'organic · 1 kg + 1 clove for Quiche',
          ingredients: [ing('Mehl', 1, 'kg'), ing('Mehl', 1, 'clove')],
          text: en,
          to: 'organic · 2 kg + 2 cloves for Quiche',
        },
      ])('$note → $to', ({ note, ingredients = flour, text = de, to }) => {
        expect(noteOf({ note }, quiche, ingredients, text)).toEqual({ from: note, to })
      })

      const butterEn = [ing('Mehl', 1.25, 'kg'), ing('Mehl', 1, 'tbsp')]
      it.each<{
        title: string
        note: string
        ingredients?: NeedIngredient[]
        text?: MergeText
        to: string
      }>([
        {
          title: 'Suppe für Gäste',
          note: '200 g für Suppe für Gäste',
          to: '400 g für Suppe für Gäste',
        },
        {
          title: 'Quiche + Salat',
          note: 'Bio · 150 g + 1 EL für Quiche + Salat · 2 für Salat',
          ingredients: butter,
          to: 'Bio · 300 g + 2 EL für Quiche + Salat · 2 für Salat',
        },
        { title: 'für Gäste', note: '200 g für für Gäste', to: '400 g für für Gäste' },
        {
          title: 'Soup for two',
          note: '1.2 kg + 1 tbsp for Soup for two',
          ingredients: butterEn,
          text: en,
          to: '2.45 kg + 2 tbsp for Soup for two',
        },
        // The sign of the other language.
        {
          title: 'Soup for two',
          note: '200 g für Soup for two',
          to: '400 g für Soup for two',
        },
        // Titles that look like an entry, or like amounts.
        {
          title: '200 g für Suppe',
          note: '200 g für Suppe · 100 g für 200 g für Suppe',
          to: '200 g für Suppe · 300 g für 200 g für Suppe',
        },
        {
          title: 'Suppe',
          note: '100 g für Suppe · 100 g für 200 g für Suppe',
          to: '300 g für Suppe · 100 g für 200 g für Suppe',
        },
        { title: '+ 1 EL', note: '200 g für + 1 EL', to: '400 g für + 1 EL' },
        {
          title: '200 g + 1 EL',
          note: '200 g + 1 EL · 200 g für 200 g + 1 EL',
          to: '200 g + 1 EL · 400 g für 200 g + 1 EL',
        },
      ])('for the title "$title"', ({ title, note, ingredients = flour, text = de, to }) => {
        expect(noteOf({ note }, { id: 'x', title }, ingredients, text)).toEqual({ from: note, to })
      })

      it('for pieces, also half ones entered by hand', () => {
        const eggs = [open('Eier', 6, null, { note: '1½ für Quiche' })]
        const [row] = merge(eggs, [ing('Eier', 3, 'piece')], { recipe: quiche })
        expect(row).toMatchObject({ quantity: 9, note: { to: '4½ für Quiche' } })
      })

      it('for millilitres and litres', () => {
        const milk = [open('Milch', 1, 'l', { note: 'Bio · 100 ml für Quiche' })]
        const ingredients = [ing('Milch', 100, 'ml')]
        const [row] = merge(milk, ingredients, { recipe: quiche })
        expect(row).toMatchObject({ quantity: 1.1, note: { to: 'Bio · 200 ml für Quiche' } })
      })

      it('for other servings', () => {
        const items = [open('Mehl', 1, 'kg', { note: '200 g für Quiche' })]
        const [row] = merge(items, flour, { recipe: quiche, servings: { from: 4, to: 6 } })
        expect(row).toMatchObject({ quantity: 1.3, note: { to: '500 g für Quiche' } })
      })
    })

    describe('leaves alone what the app would not write, and appends', () => {
      it.each([
        '200g für Quiche',
        '200 g  für Quiche',
        'ca. 200 g für Quiche',
        '200 g für Quiche!',
        '200 g für Quiche, Bio',
        '200 g für quiche',
        '200 G für Quiche',
        '200 g für Quiche ',
        'Bio\n200 g für Quiche',
        'Bio, 200 g für Quiche',
        // Another recipe, or this one before it was renamed.
        '200 g für Omas Quiche',
        '200 g für Suppe für Quiche',
        // Another language or its decimal sign.
        '200 g for Quiche',
        '1.2 kg für Quiche',
        // Amounts written in another way.
        '0,5 kg für Quiche',
        '1.000 g für Quiche',
        '0200 g für Quiche',
        '0 g für Quiche',
        '100000000000000000000000 g für Quiche',
        '2–3 für Quiche',
        '1 Becher für Quiche',
        '200 g + 1 Esslöffel für Quiche',
        '200 g + 2 Prise für Quiche',
        '200 g + etwas für Quiche',
        '1 EL + 200 g für Quiche',
        '200 g + 1 EL + 1 EL für Quiche',
        '200 g + 2 für Quiche',
        '1 kg + 200 g für Quiche',
        // Nothing to add grams to.
        '2 für Quiche',
        '1 EL für Quiche',
        '+ 1 EL',
        'für Quiche',
        ' für Quiche',
        '·',
      ])('%j', (note) => {
        expect(noteOf({ note }, quiche)?.to).toBe(`${note} · 200 g für Quiche`)
      })

      // The sign between the entries: the title cannot be told from them.
      it.each([
        ['Quiche · Tarte', de, '200 g für Quiche · Tarte'],
        ['Quiche ·', de, '200 g für Quiche ·'],
        ['· Quiche', de, '200 g für · Quiche'],
        ['Suppe · 100 g für Gäste', de, '200 g für Suppe · 100 g für Gäste'],
        ['Soup · for two', en, '200 g for Soup · for two'],
      ])('the title "%s"', (title, text, note) => {
        expect(noteOf({ note }, { id: 'x', title }, flour, text)?.to).toBe(`${note} · ${note}`)
      })

      it.each([
        // Another recipe whose title ends or starts like this one.
        '200 g für Party für Suppe für Gäste',
        '200 g für Suppe',
        '200 g für Gäste',
        '200 g für Suppe für Gäste + Kinder',
        // Written by hand, or in another language.
        '2–3 für Suppe für Gäste',
        'ca. 200 g für Suppe für Gäste',
        '200 g, für Suppe für Gäste',
        '200 g for Suppe für Gäste',
        'Suppe für Gäste',
      ])('%j for the title "Suppe für Gäste"', (note) => {
        const recipe = { id: 'x', title: 'Suppe für Gäste' }
        expect(noteOf({ note }, recipe)?.to).toBe(`${note} · 200 g für Suppe für Gäste`)
      })
    })

    describe('of an item made by the recipe adds up the rest', () => {
      it.each<{ name: string; note: string | null; text?: MergeText; to: string }>([
        { name: 'as it was made', note: '+ 1 EL', to: '+ 2 EL' },
        { name: 'in English', note: '+ 1 tbsp', text: en, to: '+ 2 tbsp' },
        { name: 'another spoon', note: '+ 1 TL', to: '+ 1 TL + 1 EL' },
        {
          name: 'with other entries',
          note: 'Bio · + 1 EL · 100 g für Lasagne',
          to: 'Bio · + 2 EL · 100 g für Lasagne',
        },
        { name: 'no rest so far', note: null, to: '+ 1 EL' },
        { name: 'only a note by hand', note: 'Bio', to: 'Bio · + 1 EL' },
        { name: 'changed by hand', note: '+ 1 EL, weich', to: '+ 1 EL, weich · + 1 EL' },
        { name: 'no amount the app writes there', note: '+ 200 g', to: '+ 200 g · + 1 EL' },
        { name: 'without the sign', note: '1 EL', to: '1 EL · + 1 EL' },
      ])('$name', ({ note, text = de, to }) => {
        const item = { recipeId: 'quiche', note }
        expect(noteOf(item, quiche, butter, text)).toEqual({ from: note, to })
      })
    })

    it('stays the same if the sum would get too long', () => {
      const share = '900 g für Quiche'
      const by = 'x'.repeat(ITEM_NOTE_MAX_LENGTH - ` · ${share}`.length)
      const note = `${by} · ${share}`
      expect(noteOf({ note }, quiche, [ing('Mehl', 50, 'g')])?.to).toBe(`${by} · 950 g für Quiche`)
      expect(noteOf({ note }, quiche, [ing('Mehl', 100, 'g')])).toBeNull()
    })

    it('follows the language', () => {
      const ingredients = [ing('Mehl', 1.25, 'kg'), ing('Mehl', 2, 'tbsp')]
      expect(noteOf({}, lasagne, ingredients, en)?.to).toBe('1¼ kg + 2 tbsp for Lasagne')
    })

    it('says a third as the recipe does', () => {
      expect(noteOf({}, lasagne, [ing('Mehl', 0.333, 'kg')])?.to).toBe('⅓ kg für Lasagne')
    })

    it('says different units as one whole amount', () => {
      const milk = [ing('Milch', 0.333, 'l'), ing('Milch', 50, 'ml')]
      const [row] = merge([open('Milch', 500, 'ml')], milk)
      expect(row).toMatchObject({ quantity: 883, note: { to: '383 ml für Lasagne' } })
    })

    it('takes a title as it is', () => {
      const title = 'Omas {amount} | @:Lasagne'
      expect(noteOf({}, { id: 'x', title })?.to).toBe(`200 g für ${title}`)
    })

    const added = ' · 200 g für Lasagne'.length

    it.each(['a', '🍝'])('fits up to 500 characters of "%s"', (char) => {
      const note = char.repeat(ITEM_NOTE_MAX_LENGTH - added)
      const to = noteOf({ note })?.to
      expect(to).toBe(`${note} · 200 g für Lasagne`)
      expect(nameLength(to!)).toBe(ITEM_NOTE_MAX_LENGTH)
    })

    it('stays the same if it would get too long, the quantity still grows', () => {
      const note = 'a'.repeat(ITEM_NOTE_MAX_LENGTH - added + 1)
      const [row] = merge([open('Mehl', 1, 'kg', { note })], [ing('Mehl', 200, 'g')])
      expect(row).toMatchObject({ kind: 'update', quantity: 1.2, note: null })
    })
  })
})

describe('any recipe several times on one item', () => {
  const SEED = 518
  const ROUNDS = 1000

  it('says the total and keeps every other word', () => {
    const random = seededRandom(SEED)
    const int = (max: number) => Math.floor(random() * max)
    const pick = <T>(values: readonly T[]): T => values[int(values.length)]!
    // What someone may write around the share.
    const byHand = ['Bio', '', ' ', '200 g', '250g für Lasagne', '2–3 for Lasagne', 'A + B']
    const spoons = ['tsp', 'tbsp', 'pinch', 'clove', 'slice'] as const
    // Some look like an entry of the note or like a part of one.
    const titles = [
      ...['Lasagne', 'Suppe', 'Gäste', 'Suppe für Gäste', 'für Gäste', 'Soup for two', 'two'],
      ...[
        'Reis + Bohnen',
        'Bohnen',
        '+ 1 EL',
        '200 g',
        '200 g für Suppe',
        '100 g + 1 EL für Suppe',
      ],
    ]

    for (let round = 0; round < ROUNDS; round++) {
      const [text, other] = pick([
        [de, en],
        [en, de],
      ])
      const recipe = { id: 'x', title: pick(titles) }
      const otherTitles = titles.filter((title) => title !== recipe.title)
      const handEntries = () =>
        Array.from({ length: int(3) }, () =>
          pick([
            ...byHand,
            other.share('200 g', recipe.title),
            text.share('100 g', pick(otherTitles)),
            text.share('100 g', pick(otherTitles)),
          ]),
        )
      const unit = pick(['g', 'kg', 'ml', 'l', 'piece', 'pack'] as const)
      // Whole ones of what one counts: each time is rounded up on its own.
      const isCounted = unit === 'piece' || unit === 'pack'
      // Not both in one recipe: ½ + ⅓ is written as 0.833, and the note knows
      // no more than that.
      const fractions = pick([
        [0.5, 0.25, 1.5],
        [0.333, 0.667, 1.333],
      ])
      const quantity = () => (isCounted ? 1 + int(20) : pick([1 + int(900), ...fractions]))
      const ingredients = [
        ing('Mehl', quantity(), unit),
        ...Array.from({ length: int(4) }, () =>
          ing('Mehl', pick([1, 2, ...fractions]), pick(spoons)),
        ),
      ]
      const isOwn = random() < 0.3
      const recipeId = isOwn ? recipe.id : undefined

      const before = handEntries()
      const after = handEntries()
      const times = 1 + int(6)
      let item = open('Mehl', 1, unit, { recipeId, note: before.join(' · ') || null })
      for (let time = 1; time <= times; time++) {
        const [row] = merge([item], ingredients, { recipe, text })
        if (row?.kind !== 'update') throw new Error(`expected an update, got ${row?.kind}`)
        // Someone adds words after the first time.
        const note = [row.note ? row.note.to : item.note, ...(time === 1 ? after : [])]
        item = { ...item, note: note.filter((entry) => entry !== null).join(' · ') || null }
      }

      // The same ingredients written so many times into one recipe.
      const [all] = needsOf(
        Array.from({ length: times }, () => ingredients).flat(),
        same,
        text,
        'de',
      )
      const [fresh] = mergeNeeds([all!], [open('Mehl', 1, unit)], recipe, text)
      const share = fresh?.kind === 'update' ? fresh.note!.to : ''
      const own = all!.rest === null ? [] : [`+ ${all!.rest}`]
      const first = before.join(' · ') === '' ? [] : before
      const want = [...first, ...(isOwn ? own : [share]), ...after].join(' · ')
      expect(item.note ?? '', `round ${round}`).toBe(want)
    }
  })
})

describe('any recipe on any list', () => {
  const SEED = 461
  const ROUNDS = 3000

  it('keeps the limits of the server and names no item twice', () => {
    const random = seededRandom(SEED)
    const int = (max: number) => Math.floor(random() * max)
    const pick = <T>(values: readonly T[]): T => values[int(values.length)]!
    const listOf = <T>(max: number, make: (i: number) => T) =>
      Array.from({ length: int(max + 1) }, (_, i) => make(i))

    // Few names, so that most of them meet; the longest one allowed too.
    const names = ['Mehl', ' mehl ', 'MEHL', 'Öl', '🧄'.repeat(100)]
    const ingredientUnits: readonly (IngredientUnit | null)[] = [
      ...UNITS,
      ...(['tsp', 'tbsp', 'pinch', 'bunch', 'can', 'clove', 'slice'] as const),
      null,
    ]
    const quantity = () =>
      pick([
        () => 1 + int(1000),
        () => pick([0.0001, 0.001, 0.333, 0.667, 1.5]),
        () => ITEM_QUANTITY_MAX - pick([0, 0.001, 1]),
        () => ITEM_QUANTITY_MAX * (1 - random()),
      ])()
    const itemUnits: readonly (Unit | null)[] = [...UNITS, null]

    const seen = new Set<string>()
    for (let round = 0; round < ROUNDS; round++) {
      const ingredients = listOf(12, () => {
        const amount = random() < 0.2 ? null : quantity()
        const note = pick([null, 'gehackt', amount && `${amount}–${quantity()}`])
        return ing(pick(names), amount, amount === null ? null : pick(ingredientUnits), {
          note: note || null,
          optional: random() < 0.3,
        })
      })
      const items = listOf(8, (i) =>
        open(pick(names).trim(), random() < 0.2 ? null : quantity(), pick(itemUnits), {
          id: `i${i}`,
          note: pick([
            null,
            'Bio',
            'x'.repeat(400 + int(101)),
            '🍝'.repeat(400 + int(101)),
            // Shares and rests the app reads back, with room for a digit or not.
            '200 g für Lasagne · 1 for Lasagne · + 1 EL',
            `${'x'.repeat(470 + int(10))} · 99 g für Lasagne`,
            `${'x'.repeat(490 + int(3))} · + 9 EL`,
          ]),
          recipeId: pick([undefined, 'lasagne', 'pizza']),
        }),
      )
      const text = pick([de, en])
      // Some amounts are changed by hand, as the sheet allows.
      const needs = needsOf(ingredients, { from: 1 + int(100), to: 1 + int(100) }, text, 'de').map(
        (need) =>
          random() < 0.2 ? { ...need, quantity: quantity(), unit: pick(itemUnits) } : need,
      )
      const title = pick(['Lasagne', '🍝'.repeat(100)])
      const rows = mergeNeeds(needs, items, { id: 'lasagne', title }, text)

      const problems = [
        ...rows.flatMap(problemsOf),
        ...(rows.length === needs.length ? [] : ['a need without a row']),
      ]
      const updated = rows.flatMap((row) => (row.kind === 'update' ? [row.itemId] : []))
      if (new Set(updated).size < updated.length) problems.push('an item twice')
      expect(problems, `round ${round}`).toEqual([])
      for (const row of rows) seen.add(row.kind)
    }
    // The inputs reach every kind of row.
    expect([...seen].sort()).toEqual(['covered', 'create', 'tooLarge', 'update'])
  })

  // What the server refuses in a row (backend/internal/item/service.go).
  function problemsOf(row: MergeRow): string[] {
    if (row.kind === 'tooLarge') return []
    if (row.kind !== 'update') return problemsOfItem(row.item)
    const note = row.note && noteProblem(row.note.to)
    return [
      ...problemsOfItem(row.fallback),
      ...(isItemQuantity(row.quantity) ? [] : [`total ${row.quantity}`]),
      ...(row.unit === null || UNITS.includes(row.unit) ? [] : [`unit ${row.unit}`]),
      ...(note ? [note] : []),
    ]
  }

  function problemsOfItem({ name, quantity, unit, note }: NewItemFields): string[] {
    const tooLong = note === null ? null : noteProblem(note)
    return [
      ...(validateItemName(name) === null ? [] : [`name ${name}`]),
      ...(quantity === null || isItemQuantity(quantity) ? [] : [`quantity ${quantity}`]),
      ...(unit === null || UNITS.includes(unit) ? [] : [`unit ${unit}`]),
      ...(tooLong ? [tooLong] : []),
    ]
  }

  function isItemQuantity(quantity: number): boolean {
    return Number.isFinite(quantity) && quantity > 0 && quantity <= ITEM_QUANTITY_MAX
  }

  function noteProblem(note: string): string | null {
    const length = nameLength(note)
    return length >= 1 && length <= ITEM_NOTE_MAX_LENGTH ? null : `note of ${length}`
  }
})
