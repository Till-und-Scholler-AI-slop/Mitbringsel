import { describe, expect, it } from 'vitest'

import { seededRandom } from '@/test/random'
import type { IngredientUnit, Unit } from '@/types/api'

import { ITEM_QUANTITY_MAX } from '../itemForm'
import { type MergeItem, type MergeText, type NeedIngredient, needsOf } from '../recipeMerge'
import {
  chosenRows,
  type HandAmount,
  type SheetChoices,
  sheetRows,
  stepAmount,
  toggleAll,
} from '../recipeToList'

const text: MergeText = {
  decimalSeparator: ',',
  unitWord: (unit) => unit,
  share: (amount, title) => `${amount} für ${title}`,
}
const lasagne = { id: 'lasagne', title: 'Lasagne' }

function ing(
  name: string,
  quantity: number | null = null,
  unit: IngredientUnit | null = null,
  optional = false,
): NeedIngredient {
  return { name, quantity, unit, note: null, optional }
}

function open(
  name: string,
  quantity: number | null = null,
  unit: Unit | null = null,
  more: Partial<MergeItem> = {},
): MergeItem {
  return { id: `${name}-id`, name, quantity, unit, note: null, ...more }
}

const hand = (quantity: number, unit: Unit | null, servings = 4): HandAmount => ({
  quantity,
  unit,
  servings,
})

interface Sheet {
  items?: MergeItem[] | null
  chosen?: Record<string, boolean>
  amounts?: Record<string, HandAmount>
  servings?: number
}

// The rows of a recipe for 4 servings.
function sheet(
  ingredients: NeedIngredient[],
  { items = [], chosen = {}, amounts = {}, servings = 4 }: Sheet = {},
) {
  const choices: SheetChoices = {
    chosen: new Map(Object.entries(chosen)),
    amounts: new Map(Object.entries(amounts)),
  }
  const needs = needsOf(ingredients, { from: 4, to: servings }, text, 'de')
  return sheetRows(needs, items, choices, lasagne, text)
}

function only<T>(rows: T[]): T {
  expect(rows).toHaveLength(1)
  return rows[0]!
}

describe('the preselection', () => {
  it.each<{
    name: string
    ingredient: NeedIngredient
    items?: MergeItem[]
    chosen: boolean
    startsOff: 'optional' | 'staple' | null
  }>([
    { name: 'an amount', ingredient: ing('Mehl', 200, 'g'), chosen: true, startsOff: null },
    { name: 'no amount', ingredient: ing('Petersilie'), chosen: true, startsOff: null },
    { name: 'spoons', ingredient: ing('Öl', 2, 'tbsp'), chosen: true, startsOff: null },
    {
      name: 'optional',
      ingredient: ing('Chili', 1, 'piece', true),
      chosen: false,
      startsOff: 'optional',
    },
    {
      name: 'an optional staple',
      ingredient: ing('Pfeffer', null, null, true),
      chosen: false,
      startsOff: 'optional',
    },
    {
      name: 'only pinches',
      ingredient: ing('Zucker', 1, 'pinch'),
      chosen: false,
      startsOff: 'staple',
    },
    {
      name: 'a staple with an amount',
      ingredient: ing('Meersalz', 500, 'g'),
      chosen: false,
      startsOff: 'staple',
    },
    {
      name: 'on the list already',
      ingredient: ing('Öl', 2, 'tbsp'),
      items: [open('Öl', 1, 'l')],
      chosen: false,
      startsOff: null,
    },
    {
      name: 'added to an item',
      ingredient: ing('Mehl', 200, 'g'),
      items: [open('Mehl', 500, 'g')],
      chosen: true,
      startsOff: null,
    },
    {
      name: 'next to an item',
      ingredient: ing('Mehl', 200, 'g'),
      items: [open('Mehl', 1, 'pack')],
      chosen: true,
      startsOff: null,
    },
  ])('$name', ({ ingredient, items, chosen, startsOff }) => {
    expect(only(sheet([ingredient], { items }))).toMatchObject({ chosen, startsOff })
  })

  it.each([
    'Salz',
    ' SALZ ',
    'Meersalz',
    'Pfeffer',
    'schwarzer  Pfeffer',
    'Salz und Pfeffer',
    'Salt',
    'sea salt',
    'Pepper',
    'Black pepper',
    'salt and pepper',
  ])('takes "%s" for a staple', (name) => {
    expect(only(sheet([ing(name)])).startsOff).toBe('staple')
  })

  it.each(['Paprika', 'Bell pepper', 'Salzstangen', 'Gesalzene Butter', 'Pfefferminze'])(
    'does not take "%s" for one',
    (name) => {
      expect(only(sheet([ing(name)])).startsOff).toBeNull()
    },
  )
})

describe('the choices of the user', () => {
  it('win over the preselection', () => {
    const rows = sheet([ing('Mehl', 200, 'g'), ing('Salz'), ing('Öl', 2, 'tbsp')], {
      items: [open('Öl')],
      chosen: { '0:mehl': false, '0:salz': true, '0:öl': true },
    })

    expect(rows.map((row) => row.chosen)).toEqual([false, true, true])
  })

  it('leave the other rows to follow the list', () => {
    const ingredients = [ing('Öl', 2, 'tbsp'), ing('Mehl', 200, 'g')]
    const chosen = { '0:mehl': false }

    expect(sheet(ingredients, { chosen }).map((row) => row.chosen)).toEqual([true, false])
    expect(sheet(ingredients, { chosen, items: [open('Öl')] }).map((row) => row.chosen)).toEqual([
      false,
      false,
    ])
  })
})

describe('an amount changed by hand', () => {
  it('replaces the one of the recipe, also in the total and the note', () => {
    const row = only(
      sheet([ing('Mehl', 200, 'g')], {
        items: [open('Mehl', 1, 'kg')],
        amounts: { '0:mehl': hand(300, 'g') },
      }),
    )

    expect(row).toMatchObject({
      need: { quantity: 200, unit: 'g' },
      wanted: { quantity: 300, unit: 'g' },
      result: { kind: 'update', quantity: 1.3, unit: 'kg', note: { to: '300 g für Lasagne' } },
      changed: true,
    })
  })

  it('selects a row the user has not tapped', () => {
    const ingredients = [ing('Chili', 1, 'piece', true)]
    const amounts = { '0:chili': hand(2, 'piece') }

    expect(only(sheet(ingredients, { amounts })).chosen).toBe(true)
    expect(only(sheet(ingredients, { amounts, chosen: { '0:chili': false } })).chosen).toBe(false)
  })

  it('stays when the servings change', () => {
    const row = only(
      sheet([ing('Mehl', 200, 'g')], { servings: 6, amounts: { '0:mehl': hand(250, 'g') } }),
    )

    expect(row).toMatchObject({ need: { quantity: 300 }, wanted: { quantity: 250 }, changed: true })
  })

  it('counts as changed only while it differs from the recipe', () => {
    const amounts = { '0:mehl': hand(300, 'g') }

    expect(only(sheet([ing('Mehl', 200, 'g')], { amounts })).changed).toBe(true)
    expect(only(sheet([ing('Mehl', 200, 'g')], { amounts, servings: 6 })).changed).toBe(false)
  })

  it('keeps its unit when the recipe changes from g to kg', () => {
    const ingredients = [ing('Mehl', 60_000, 'g')]
    const amounts = { '0:mehl': hand(500, 'g') }
    const row = only(sheet(ingredients, { amounts, servings: 8 }))

    expect(row.need).toMatchObject({ quantity: 120, unit: 'kg' })
    expect(row.result).toMatchObject({ kind: 'create', item: { quantity: 500, unit: 'g' } })
  })

  it('keeps the spoons next to it', () => {
    const row = only(
      sheet([ing('Butter', 100, 'g'), ing('Butter', 1, 'tbsp')], {
        amounts: { '0:butter': hand(250, 'g') },
      }),
    )

    expect(row.result).toMatchObject({ item: { quantity: 250, note: '+ 1 tbsp' } })
  })

  it.each([0, -1, NaN])('does not count as %s, which the server refuses', (quantity) => {
    const row = only(sheet([ing('Mehl', 200, 'g')], { amounts: { '0:mehl': hand(quantity, 'g') } }))

    expect(row).toMatchObject({ wanted: { quantity: 200 }, changed: false })
  })

  it('needs a quantity in the recipe', () => {
    const rows = sheet([ing('Tomaten', 2, 'can'), ing('Öl', 2, 'tbsp'), ing('Eier', 3)], {
      amounts: { '0:tomaten': hand(3, null) },
    })

    expect(rows.map((row) => row.editable)).toEqual([false, false, true])
    expect(rows[0]).toMatchObject({ wanted: { quantity: null }, changed: false })
  })
})

describe('a row that is too large', () => {
  const eggs = [ing('Eier', 60_000)]

  it('cannot be selected', () => {
    const rows = sheet(eggs, { servings: 8, chosen: { '0:eier': true } })

    expect(only(rows)).toMatchObject({
      result: { kind: 'tooLarge' },
      chosen: false,
      editable: true,
    })
    expect(chosenRows(rows)).toEqual([])
  })

  it('opens again with a smaller amount', () => {
    const rows = sheet(eggs, { servings: 8, amounts: { '0:eier': hand(100, null) } })

    expect(only(rows).chosen).toBe(true)
    expect(chosenRows(rows)).toMatchObject([{ kind: 'create', item: { quantity: 100 } }])
  })
})

describe('the list', () => {
  it('is not known yet: no results, the rest as ever, nothing to add', () => {
    const rows = sheet([ing('Mehl', 200, 'g'), ing('Salz')], {
      items: null,
      amounts: { '0:mehl': hand(300, 'g') },
    })

    expect(rows).toMatchObject([
      { wanted: { quantity: 300 }, result: null, chosen: true, changed: true },
      { result: null, chosen: false, startsOff: 'staple' },
    ])
    expect(chosenRows(rows)).toEqual([])
  })

  it('changes meanwhile: the total follows, the choices stay', () => {
    const ingredients = [ing('Mehl', 200, 'g')]
    const amounts = { '0:mehl': hand(300, 'g') }
    const flour = (quantity: number, unit: Unit) =>
      chosenRows(sheet(ingredients, { amounts, items: [open('Mehl', quantity, unit)] }))

    expect(flour(500, 'g')).toMatchObject([{ kind: 'update', quantity: 800, unit: 'g' }])
    expect(flour(800, 'g')).toMatchObject([{ kind: 'update', quantity: 1100, unit: 'g' }])
    expect(flour(1, 'kg')).toMatchObject([{ kind: 'update', quantity: 1.3, unit: 'kg' }])
    // Checked or deleted: the store no longer lists it as open.
    expect(chosenRows(sheet(ingredients, { amounts }))).toMatchObject([
      { kind: 'create', item: { quantity: 300, unit: 'g' } },
    ])
  })
})

describe('chosenRows', () => {
  it('gives the selected rows in the order of the recipe, covered ones too', () => {
    const rows = sheet([ing('Öl', 2, 'tbsp'), ing('Mehl', 200, 'g'), ing('Salz'), ing('Eier', 3)], {
      items: [open('Öl'), open('Mehl', 500, 'g')],
      chosen: { '0:öl': true },
    })

    expect(chosenRows(rows).map((row) => [row.kind, row.need.name])).toEqual([
      ['covered', 'Öl'],
      ['update', 'Mehl'],
      ['create', 'Eier'],
    ])
  })
})

describe('toggleAll', () => {
  const ingredients = [ing('Mehl', 200, 'g'), ing('Salz'), ing('Eier', 60_000)]
  // Twice the servings: too many eggs for one item.
  const after = (chosen: Map<string, boolean>, servings = 8) =>
    sheet(ingredients, { servings, chosen: Object.fromEntries(chosen) })

  it('deselects everything if anything is selected', () => {
    const rows = after(toggleAll(sheet(ingredients, { servings: 8 })))

    expect(rows.map((row) => row.chosen)).toEqual([false, false, false])
  })

  it('selects everything if nothing is, except what is too large', () => {
    const none = after(toggleAll(sheet(ingredients, { servings: 8 })))
    const all = toggleAll(none)

    expect(after(all).map((row) => row.chosen)).toEqual([true, true, false])
    // "All" holds for the eggs too once they fit.
    expect(after(all, 4).map((row) => row.chosen)).toEqual([true, true, true])
  })
})

describe('the keys', () => {
  it('tell two needs of one name apart', () => {
    const rows = sheet(
      [ing('Zwiebeln', 2, 'piece'), ing('Mehl', 1, 'kg'), ing(' ZWIEBELN', 100, 'g')],
      { amounts: { '1:zwiebeln': hand(150, 'g') } },
    )

    expect(rows.map((row) => row.key)).toEqual(['0:zwiebeln', '1:zwiebeln', '0:mehl'])
    expect(rows.map((row) => row.changed)).toEqual([false, true, false])
  })

  it('are unique and the same for every number of servings', () => {
    const random = seededRandom(460)
    const pick = <T>(values: readonly T[]): T => values[Math.floor(random() * values.length)]!
    const units = ['g', 'kg', 'ml', 'l', 'piece', 'pack', 'tbsp', 'can', 'pinch', null] as const

    for (let round = 0; round < 300; round++) {
      const ingredients = Array.from({ length: 10 }, () =>
        ing(pick(['Mehl', 'mehl ', 'Öl', '1:mehl']), pick([null, 0.333, 2, 90_000]), pick(units)),
      )
      const keys = sheet(ingredients).map((row) => row.key)

      expect(new Set(keys).size, `round ${round}`).toBe(keys.length)
      for (const servings of [1, 3, 7, 100]) {
        expect(
          sheet(ingredients, { servings }).map((row) => row.key),
          `round ${round}`,
        ).toEqual(keys)
      }
    }
  })
})

describe('stepAmount', () => {
  it.each<[quantity: number, unit: Unit | null, less: number, more: number]>([
    // Tens below 100, fifties from there on, always onto a whole step.
    [200, 'g', 150, 250],
    [100, 'g', 50, 150],
    [120, 'ml', 100, 150],
    [90, 'ml', 80, 100],
    [95, 'g', 90, 100],
    [33, 'g', 30, 40],
    // Never to 0, and minus never adds.
    [10, 'g', 10, 20],
    [5, 'g', 5, 10],
    [3, 'piece', 2, 4],
    [1, null, 1, 2],
    [2.5, 'kg', 2, 3],
    [0.5, 'l', 0.5, 1],
    [1, 'pack', 1, 2],
    // Plus stops at the limit of an item, minus gets back below it.
    [ITEM_QUANTITY_MAX, 'g', 99_950, ITEM_QUANTITY_MAX],
    [99_999.5, null, 99_999, ITEM_QUANTITY_MAX],
    [120_000, null, ITEM_QUANTITY_MAX, 120_000],
  ])('%s %s: %s or %s', (quantity, unit, less, more) => {
    expect(stepAmount(quantity, unit, -1)).toBe(less)
    expect(stepAmount(quantity, unit, 1)).toBe(more)
  })
})
