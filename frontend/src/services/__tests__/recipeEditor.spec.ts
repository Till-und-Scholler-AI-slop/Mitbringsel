import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import type { RecipeContent, RecipeIngredientInput } from '@/types/api'

import type { IngredientLineFields } from '../ingredientLine'
import {
  addIngredients,
  addStep,
  draftChanges,
  dropEmptySteps,
  editorStateOf,
  forEditing,
  forSaving,
  INGREDIENTS_MAX,
  ingredientRoom,
  missingForSave,
  moveIngredient,
  moveStep,
  removeIngredient,
  removeStep,
  replaceIngredient,
  restoreStep,
  setStepText,
  slipCount,
  slipOf,
  stepIngredients,
  STEPS_MAX,
  stepToRemove,
  unchangedFrom,
} from '../recipeEditor'
import {
  contentOf,
  emptyRecipeContent,
  normalizeRecipeContent,
  type RecipeDraft,
} from '../recipeContent'
import { needsOf } from '../recipeMerge'
import { makeRecipe } from '@/test/fixtures'

interface Case {
  name: string
  in: Record<string, unknown>
  want?: Record<string, unknown>
  error?: string
}
interface RecipeContentCases {
  base: Record<string, unknown>
  valid: Case[]
  invalid: Case[]
}

// The cases shared with the server (api/testdata/recipe_content.json), read
// at run time like in recipeContent.spec.ts.
const cases: RecipeContentCases = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../api/testdata/recipe_content.json'), 'utf8'),
)

// Resolves the helpers of the shared cases (see recipeContent.spec.ts).
function expand(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(expand)
  if (typeof value !== 'object' || value === null) return value
  const v = value as Record<string, unknown>
  const times = typeof v.times === 'number' ? v.times : 0
  if (typeof v.repeat === 'string') {
    return `${typeof v.prefix === 'string' ? v.prefix : ''}${v.repeat.repeat(times)}`
  }
  if ('repeatList' in v) return Array.from({ length: times }, () => expand(v.repeatList))
  return Object.fromEntries(Object.entries(v).map(([k, e]) => [k, expand(e)]))
}

function contentOfCase(c: Case): RecipeContent {
  return expand({ ...cases.base, ...c.in }) as RecipeContent
}

// The rules of the server that the clean-up before saving is responsible
// for: a title, 0 to 50 steps that are not blank, each ingredient pointing
// at an existing step or none. Checked against the shared cases below, so
// it says what the server says.
function structureError(c: RecipeContent): string | null {
  const n = normalizeRecipeContent(c)
  if (n.title === '') return 'RECIPE_TITLE_INVALID'
  if (n.steps.length > STEPS_MAX || n.steps.some((s) => s === '')) return 'RECIPE_STEPS_INVALID'
  const stepOk = (s: number | null | undefined) => s == null || (s >= 1 && s <= n.steps.length)
  if (n.ingredients.some((i) => !stepOk(i.step))) return 'RECIPE_INGREDIENTS_INVALID'
  return null
}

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

function line(name: string, more: Partial<IngredientLineFields> = {}): IngredientLineFields {
  return { name, quantity: null, unit: null, note: null, optional: false, ...more }
}

function content(steps: string[], ingredients: RecipeIngredientInput[], title = 'Linsencurry') {
  return { ...emptyRecipeContent(), title, steps, ingredients }
}

describe('structureError (test helper) agrees with the shared cases', () => {
  it.each(cases.valid)('$name', (c) => {
    expect(structureError(contentOfCase(c))).toBeNull()
  })

  // Length limits are maxlength in the editor, not part of the structure.
  const modelled = cases.invalid.filter(
    (c) =>
      (c.error === 'RECIPE_TITLE_INVALID' ||
        c.error === 'RECIPE_STEPS_INVALID' ||
        c.name.startsWith('step ')) &&
      !c.name.includes(' characters'),
  )
  it.each(modelled)('$name', (c) => {
    expect(structureError(contentOfCase(c))).toBe(c.error)
  })
})

describe('forEditing', () => {
  it('starts a new recipe with one empty step', () => {
    expect(forEditing(emptyRecipeContent()).steps).toEqual([''])
  })

  it('puts the ingredients of a recipe without steps at the first step', () => {
    const got = forEditing(content([], [ing('Mehl', null), ing('Milch', null)]))

    expect(got.steps).toEqual([''])
    expect(got.ingredients.map((i) => i.step)).toEqual([1, 1])
  })

  it('puts ingredients without a step at the first step and sorts them by step', () => {
    const got = forEditing(
      content(['A', 'B'], [ing('b', 2), ing('salt', null), ing('a1', 1), ing('a2', 1)]),
    )

    expect(got.ingredients.map((i) => [i.name, i.step])).toEqual([
      ['salt', 1],
      ['a1', 1],
      ['a2', 1],
      ['b', 2],
    ])
  })

  it.each(cases.valid)('saves the shared case "$name" as it came', (c) => {
    const input = contentOfCase(c)
    const before = structuredClone(input)
    const everyIngredientHasAStep =
      (input.steps ?? []).length === 0 || input.ingredients.every((i) => i.step != null)
    if (!everyIngredientHasAStep) return

    const got = forSaving(forEditing(input))

    expect(normalizeRecipeContent(got)).toEqual(normalizeRecipeContent(input))
    expect(input).toEqual(before)
  })
})

describe('steps', () => {
  it('adds an empty step at the end, at most 50', () => {
    expect(addStep(content(['A'], [])).steps).toEqual(['A', ''])

    const full = content(
      Array.from({ length: STEPS_MAX }, () => 'x'),
      [],
    )
    expect(addStep(full)).toBe(full)
  })

  it('changes the text of one step', () => {
    expect(setStepText(content(['A', 'B'], []), 1, 'C').steps).toEqual(['A', 'C'])
  })

  it('moves a step and its ingredients, numbering them anew', () => {
    const c = content(['A', 'B', 'C'], [ing('a', 1), ing('b1', 2), ing('b2', 2), ing('c', 3)])

    const up = moveStep(c, 1, -1)
    expect(up.steps).toEqual(['B', 'A', 'C'])
    expect(up.ingredients.map((i) => [i.name, i.step])).toEqual([
      ['b1', 1],
      ['b2', 1],
      ['a', 2],
      ['c', 3],
    ])

    const down = moveStep(c, 1, 1)
    expect(down.steps).toEqual(['A', 'C', 'B'])
    expect(down.ingredients.map((i) => [i.name, i.step])).toEqual([
      ['a', 1],
      ['c', 2],
      ['b1', 3],
      ['b2', 3],
    ])
  })

  it('does not move past either end', () => {
    const c = content(['A', 'B'], [])

    expect(moveStep(c, 0, -1)).toBe(c)
    expect(moveStep(c, 1, 1)).toBe(c)
  })

  it('removes a step with its ingredients and numbers the later ones anew', () => {
    const c = content(['A', 'B', 'C'], [ing('a', 1), ing('b', 2), ing('c', 3)])

    const got = removeStep(c, 1)

    expect(got.steps).toEqual(['A', 'C'])
    expect(got.ingredients.map((i) => [i.name, i.step])).toEqual([
      ['a', 1],
      ['c', 2],
    ])
  })

  it('keeps one empty step when the last one is removed', () => {
    const got = removeStep(content(['A'], [ing('a', 1)]), 0)

    expect(got.steps).toEqual([''])
    expect(got.ingredients).toEqual([])
  })

  it('puts a removed step back at its place with its text and ingredients', () => {
    const c = content(['A', 'B', 'C'], [ing('a', 1), ing('b1', 2), ing('b2', 2), ing('c', 3)])
    const removed = stepToRemove(c, 1)

    const got = restoreStep(removeStep(c, 1), removed)

    expect(got).toEqual(c)
  })

  it('keeps what was written since a step was removed', () => {
    const c = content(['A', 'B', 'C'], [ing('a', 1), ing('b', 2), ing('c', 3)])
    const removed = stepToRemove(c, 1)
    let after = removeStep(c, 1)
    after = setStepText(after, 1, 'C2')
    after = addIngredients(after, 0, [line('a2')])
    after = addStep(after)

    const got = restoreStep(after, removed)

    expect(got.steps).toEqual(['A', 'B', 'C2', ''])
    expect(got.ingredients.map((i) => [i.name, i.step])).toEqual([
      ['a', 1],
      ['a2', 1],
      ['b', 2],
      ['c', 3],
    ])
  })

  it('puts a removed step at the end when fewer steps are left', () => {
    const c = content(['A', 'B', 'C'], [ing('c', 3)])
    const removed = stepToRemove(c, 2)

    const got = restoreStep(content(['A'], []), removed)

    expect(got.steps).toEqual(['A', 'C'])
    expect(got.ingredients.map((i) => [i.name, i.step])).toEqual([['c', 2]])
  })

  it('does not put a step back that does not fit any more', () => {
    const removed = stepToRemove(content(['A', 'B'], [ing('b', 2)]), 1)
    const fullSteps = content(
      Array.from({ length: STEPS_MAX }, () => 'x'),
      [],
    )
    const fullIngredients = content(
      ['A'],
      Array.from({ length: INGREDIENTS_MAX }, () => ing('a', 1)),
    )

    expect(restoreStep(fullSteps, removed)).toBe(fullSteps)
    expect(restoreStep(fullIngredients, removed)).toBe(fullIngredients)
  })

  it('drops blank steps without ingredients and numbers the rest anew', () => {
    const c = content(['A', ' ', '', 'D', ''], [ing('a', 1), ing('c', 3), ing('d', 4)])

    const got = dropEmptySteps(c)

    expect(got.steps).toEqual(['A', '', 'D'])
    expect(got.ingredients.map((i) => [i.name, i.step])).toEqual([
      ['a', 1],
      ['c', 2],
      ['d', 3],
    ])
  })

  it('keeps one empty step when every step is empty', () => {
    expect(dropEmptySteps(content(['', ' '], [])).steps).toEqual([''])
  })

  it('gives the same content back when no step is empty', () => {
    const c = content(['A', ''], [ing('b', 2)])

    expect(dropEmptySteps(c)).toBe(c)
  })

  it('leaves the content it gets unchanged', () => {
    const c = content(['A', 'B'], [ing('a', 1), ing('b', 2)])
    const before = structuredClone(c)

    addStep(c)
    setStepText(c, 0, 'X')
    moveStep(c, 0, 1)
    removeStep(c, 0)
    restoreStep(c, stepToRemove(c, 0))
    addIngredients(c, 0, [line('x')])
    removeIngredient(c, 0)

    expect(c).toEqual(before)
  })
})

describe('ingredients', () => {
  it('adds ingredients after the last one of their step', () => {
    const c = content(['A', 'B'], [ing('a', 1), ing('b', 2)])

    const got = addIngredients(c, 0, [line('x', { quantity: 2, unit: 'tbsp' }), line('y')])

    expect(got.ingredients.map((i) => [i.name, i.step])).toEqual([
      ['a', 1],
      ['x', 1],
      ['y', 1],
      ['b', 2],
    ])
    expect(got.ingredients[1]).toEqual(ing('x', 1, { quantity: 2, unit: 'tbsp' }))
  })

  it('lists the ingredients of a step with their place in the content', () => {
    const c = content(['A', 'B'], [ing('a', 1), ing('b1', 2), ing('b2', 2)])

    expect(stepIngredients(c, 1).map(({ ingredient, index }) => [ingredient.name, index])).toEqual([
      ['b1', 1],
      ['b2', 2],
    ])
  })

  it('removes one ingredient', () => {
    const c = content(['A'], [ing('a', 1), ing('b', 1)])

    expect(removeIngredient(c, 0).ingredients.map((i) => i.name)).toEqual(['b'])
  })

  it('replaces an ingredient in its place, keeping its step and section', () => {
    const c = content(
      ['A', 'B'],
      [ing('a', 1), ing('b', 1, { section: 'Teig' }), ing('c', 1), ing('d', 2)],
    )

    const got = replaceIngredient(c, 1, line('Butter', { quantity: 50, unit: 'g', note: 'weich' }))

    expect(got.ingredients.map((i) => i.name)).toEqual(['a', 'Butter', 'c', 'd'])
    expect(got.ingredients[1]).toEqual(
      ing('Butter', 1, { quantity: 50, unit: 'g', note: 'weich', section: 'Teig' }),
    )
    expect(c.ingredients[1]!.name).toBe('b')
  })

  it('replaces nothing outside the ingredients', () => {
    const c = content(['A'], [ing('a', 1)])

    expect(replaceIngredient(c, 1, line('x'))).toBe(c)
    expect(replaceIngredient(c, -1, line('x'))).toBe(c)
  })

  it('adds nothing when the ingredients would not fit', () => {
    const c = content(
      ['A'],
      Array.from({ length: INGREDIENTS_MAX - 1 }, () => ing('a', 1)),
    )

    expect(ingredientRoom(c)).toBe(1)
    expect(addIngredients(c, 0, [line('x'), line('y')])).toBe(c)
    expect(addIngredients(c, 0, [line('x')]).ingredients).toHaveLength(INGREDIENTS_MAX)
  })
})

describe('moveIngredient', () => {
  const steps = ['A', 'B', 'C']
  const start = content(steps, [
    ing('Linsen', 1),
    ing('Butter', 1, { quantity: 50, unit: 'g', note: 'weich', optional: true, section: 'Soße' }),
    ing('Tomaten', 2),
    ing('Mehl', 3),
  ])

  it.each([
    ['to the end of a later step', 1, 1, ['Linsen 1', 'Tomaten 2', 'Butter 2', 'Mehl 3']],
    ['to the end of the last step', 0, 2, ['Butter 1', 'Tomaten 2', 'Mehl 3', 'Linsen 3']],
    ['to the end of an earlier step', 3, 0, ['Linsen 1', 'Butter 1', 'Mehl 1', 'Tomaten 2']],
  ])('goes %s', (_, index, to, want) => {
    const next = moveIngredient(start, index, to)

    expect(next.ingredients.map((i) => `${i.name} ${i.step}`)).toEqual(want)
    expect(next.steps).toEqual(steps)
  })

  it('goes to a step without ingredients', () => {
    const next = moveIngredient(content(steps, [ing('Linsen', 1), ing('Mehl', 3)]), 0, 1)

    expect(next.ingredients.map((i) => `${i.name} ${i.step}`)).toEqual(['Linsen 2', 'Mehl 3'])
  })

  it('changes nothing but the step, and leaves its input alone', () => {
    const before = structuredClone(start)

    const next = moveIngredient(start, 1, 2)

    expect(next.ingredients.at(-1)).toEqual({ ...before.ingredients[1], step: 3 })
    expect(start).toEqual(before)
  })

  it.each([
    ['its own step', 1, 0],
    ['a step that is not there', 1, 3],
    ['a step before the first', 1, -1],
    ['no ingredient', 4, 1],
    ['no ingredient before the first', -1, 1],
  ])('leaves the content as it is for %s', (_, index, to) => {
    expect(moveIngredient(start, index, to)).toBe(start)
  })
})

describe('slipOf', () => {
  const slipOfGerman = (c: RecipeContent) => slipOf(c, 'de')

  it('groups the ingredients by step', () => {
    const slip = slipOfGerman(content(['A', 'B'], [ing('a', 1), ing('b', 2)]))

    expect(slip.map((g) => [g.step, g.rows.map((r) => r.name)])).toEqual([
      [1, ['a']],
      [2, ['b']],
    ])
    expect(slipCount(slip)).toBe(2)
  })

  it('adds up the same ingredient with the same unit and names the later steps', () => {
    const slip = slipOfGerman(
      content(
        ['A', 'B', 'C'],
        [
          ing('Zwiebel', 1, { quantity: 1, unit: 'piece' }),
          ing('Öl', 1, { quantity: 1, unit: 'tbsp', note: 'neutral' }),
          ing('öl ', 2, { quantity: 2, unit: 'tbsp', note: ' Neutral' }),
          ing('Öl', 3, { quantity: 1, unit: 'tbsp', note: 'neutral' }),
          ing('Zwiebel', 3, { quantity: 1, unit: 'piece' }),
        ],
      ),
    )

    expect(slip).toEqual([
      {
        step: 1,
        rows: [
          {
            name: 'Zwiebel',
            quantity: 2,
            rangeEnd: null,
            unit: 'piece',
            note: null,
            optional: false,
            alsoSteps: [3],
          },
          {
            name: 'Öl',
            quantity: 4,
            rangeEnd: null,
            unit: 'tbsp',
            note: 'neutral',
            optional: false,
            alsoSteps: [2, 3],
          },
        ],
      },
    ])
    expect(slipCount(slip)).toBe(2)
  })

  it.each<{ name: string; quantities: number[]; want: number }>([
    { name: 'three times ⅔', quantities: [0.667, 0.667, 0.667], want: 2 },
    { name: 'three times ⅓', quantities: [0.333, 0.333, 0.333], want: 1 },
    { name: 'twice ⅔', quantities: [0.667, 0.667], want: 1.333 },
    { name: '1⅓ and ⅔', quantities: [1.333, 0.667], want: 2 },
    { name: '⅓ and ½', quantities: [0.333, 0.5], want: 0.833 },
    { name: '⅓, ½ and ⅔', quantities: [0.333, 0.5, 0.667], want: 1.5 },
    { name: 'six times a sixth, which is no third', quantities: Array(6).fill(0.167), want: 1.002 },
    { name: 'no floating point noise', quantities: [0.1, 0.2], want: 0.3 },
    { name: 'a third alone stays as it is stored', quantities: [0.667], want: 0.667 },
  ])('adds up what was typed: $name', ({ quantities, want }) => {
    const ingredients = quantities.map((quantity, i) =>
      ing('Mehl', i + 1, { quantity, unit: 'kg' }),
    )
    const steps = quantities.map((_, i) => `Schritt ${i + 1}`)

    const slip = slipOfGerman(content(steps, ingredients))

    expect(slip.flatMap((g) => g.rows.map((r) => r.quantity))).toEqual([want])
    // The list says the same.
    const text = { decimalSeparator: ',', unitWord: () => 'kg' } as const
    const [need] = needsOf(ingredients, { from: 4, to: 4 }, text, 'de')
    expect(need).toMatchObject({ quantity: want, unit: 'kg' })
  })

  // Each amount is the quantity and the note, as the editor stores them; a
  // row is the amount with the end of its range, the note and later steps.
  type Amount = [quantity: number | null, note: string | null]
  type Row = [quantity: number | null, rangeEnd: number | null, note: string | null]
  it.each<{
    name: string
    unit?: RecipeIngredientInput['unit']
    locale?: 'de' | 'en'
    amounts: Amount[]
    want: Row[]
    /** The quantities the shopping list buys. */
    buys: (number | null)[]
  }>([
    { name: 'one range', amounts: [[2, '2–3']], want: [[2, 3, null]], buys: [3] },
    {
      name: 'the same range twice',
      amounts: [
        [2, '2–3'],
        [2, '2–3'],
      ],
      want: [[4, 6, null]],
      buys: [6],
    },
    {
      name: 'two ranges',
      amounts: [
        [2, '2–3'],
        [1, '1-1½'],
      ],
      want: [[3, 4.5, null]],
      buys: [5],
    },
    {
      name: 'a range, then a plain number',
      amounts: [
        [2, '2–3'],
        [1, null],
      ],
      want: [[3, 4, null]],
      buys: [4],
    },
    {
      name: 'plain numbers, then a range',
      amounts: [
        [1, null],
        [1, null],
        [2, '2–3'],
      ],
      want: [[4, 5, null]],
      buys: [5],
    },
    {
      name: 'ranges with the same other note',
      amounts: [
        [2, '2–3, rot'],
        [1, '1–2, Rot'],
        [1, 'rot'],
      ],
      want: [[4, 6, 'rot']],
      buys: [6],
    },
    {
      name: 'the same range with another note stays apart',
      amounts: [
        [2, '2–3, rot'],
        [2, '2–3'],
      ],
      want: [
        [2, 3, 'rot'],
        [2, 3, null],
      ],
      buys: [6],
    },
    {
      name: '"ca." next to a range is a note like any other',
      amounts: [
        [2, '2–3, ca.'],
        [2, '2–3, ca.'],
        [2, '2–3'],
      ],
      want: [
        [4, 6, 'ca.'],
        [2, 3, null],
      ],
      buys: [9],
    },
    {
      name: 'a note that is no range',
      amounts: [
        [2, 'ca. 2–3'],
        [2, 'ca. 2–3'],
        [2, '2–3 cm dick'],
        [4, '2–3'],
      ],
      want: [
        [4, null, 'ca. 2–3'],
        [2, null, '2–3 cm dick'],
        [4, null, '2–3'],
      ],
      buys: [10],
    },
    {
      name: 'a range without a quantity stays a note',
      amounts: [
        [null, '2–3'],
        [2, '2–3'],
      ],
      want: [
        [null, null, '2–3'],
        [2, 3, null],
      ],
      buys: [3],
    },
    {
      name: 'thirds as they were typed',
      unit: 'l',
      amounts: [
        [0.333, '1/3–2/3'],
        [0.333, '1/3–2/3'],
        [0.333, '1/3–2/3'],
      ],
      want: [[1, 2, null]],
      buys: [2],
    },
    {
      name: 'a range written the wrong way round',
      amounts: [
        [3, '3–2'],
        [2, '2–3'],
      ],
      want: [[4, 6, null]],
      buys: [6],
    },
    {
      name: 'a German recipe: up to 1¼ kg',
      unit: 'kg',
      amounts: [
        [1, '1–1,250'],
        [1, null],
      ],
      want: [[2, 2.25, null]],
      buys: [2.25],
    },
    {
      name: 'an English recipe: up to 1250 g',
      unit: 'g',
      locale: 'en',
      amounts: [
        [1, '1–1,250'],
        [1, null],
      ],
      want: [[2, 1251, null]],
      buys: [1251],
    },
  ])(
    'adds up both ends of ranges: $name (#576)',
    ({ unit = 'piece', locale = 'de', amounts, want, buys }) => {
      const recipe = content(
        amounts.map((_, i) => `Schritt ${i + 1}`),
        amounts.map(([quantity, note], i) =>
          ing('Zwiebeln', i + 1, { quantity, unit: quantity === null ? null : unit, note }),
        ),
      )
      const before = structuredClone(recipe)

      const rows = slipOf(recipe, locale).flatMap((g) => g.rows)

      expect(rows.map((r) => [r.quantity, r.rangeEnd, r.note])).toEqual(want)
      expect(recipe).toEqual(before)
      // The list buys the end of the range.
      const text = { decimalSeparator: ',', unitWord: () => 'Einheit' } as const
      const needs = needsOf(recipe.ingredients, { from: 4, to: 4 }, text, locale)
      expect(needs.map((need) => need.quantity)).toEqual(buys)
    },
  )

  it('keeps ranges in different units apart', () => {
    const slip = slipOfGerman(
      content(
        ['A', 'B'],
        [
          ing('Tomaten', 1, { quantity: 1, unit: 'can', note: '1–2' }),
          ing('Tomaten', 2, { quantity: 2, unit: 'piece', note: '2–3' }),
          ing('Tomaten', 2, { quantity: 1, unit: 'can', note: '1–2' }),
        ],
      ),
    )

    expect(
      slip.flatMap((g) => g.rows.map((r) => [r.quantity, r.rangeEnd, r.unit, r.alsoSteps])),
    ).toEqual([
      [2, 4, 'can', [2]],
      [2, 3, 'piece', []],
    ])
  })

  it('keeps the same ingredient with a different note apart', () => {
    const slip = slipOfGerman(
      content(
        ['A', 'B', 'C'],
        [
          ing('Zwiebel', 1, { quantity: 1, unit: 'piece', optional: true }),
          ing('Zwiebel', 3, { quantity: 2, unit: 'piece', note: 'rot' }),
        ],
      ),
    )

    expect(slip).toEqual([
      {
        step: 1,
        rows: [
          {
            name: 'Zwiebel',
            quantity: 1,
            rangeEnd: null,
            unit: 'piece',
            note: null,
            optional: true,
            alsoSteps: [],
          },
        ],
      },
      {
        step: 3,
        rows: [
          {
            name: 'Zwiebel',
            quantity: 2,
            rangeEnd: null,
            unit: 'piece',
            note: 'rot',
            optional: false,
            alsoSteps: [],
          },
        ],
      },
    ])
  })

  it.each([
    { name: 'optional first', first: true, later: false, want: false },
    { name: 'optional later', first: false, later: true, want: false },
    { name: 'both optional', first: true, later: true, want: true },
    { name: 'neither optional', first: false, later: false, want: false },
  ])('a sum is optional only if all of it is: $name', ({ first, later, want }) => {
    const slip = slipOfGerman(
      content(
        ['A', 'B'],
        [
          ing('Zwiebel', 1, { quantity: 1, unit: 'piece', optional: first }),
          ing('Zwiebel', 2, { quantity: 2, unit: 'piece', optional: later }),
        ],
      ),
    )

    expect(slip.flatMap((g) => g.rows.map((r) => [r.quantity, r.optional]))).toEqual([[3, want]])
  })

  it('keeps different units apart', () => {
    const slip = slipOfGerman(
      content(
        ['A', 'B'],
        [
          ing('Butter', 1, { quantity: 50, unit: 'g' }),
          ing('Butter', 2, { quantity: 1, unit: 'tbsp' }),
        ],
      ),
    )

    expect(slip.map((g) => [g.step, g.rows.map((r) => [r.quantity, r.unit, r.alsoSteps])])).toEqual(
      [
        [1, [[50, 'g', []]]],
        [2, [[1, 'tbsp', []]]],
      ],
    )
  })

  it('keeps a quantity apart from the same ingredient without one', () => {
    const slip = slipOfGerman(
      content(['A', 'B'], [ing('Salz', 1, { quantity: 1, unit: 'pinch' }), ing('Salz', 2)]),
    )

    expect(slipCount(slip)).toBe(2)
  })

  it('joins the same ingredient without a quantity', () => {
    const slip = slipOfGerman(content(['A', 'B'], [ing('Salz', 1), ing('Salz', 2), ing('Salz', 2)]))

    expect(slip).toEqual([
      {
        step: 1,
        rows: [
          {
            name: 'Salz',
            quantity: null,
            rangeEnd: null,
            unit: null,
            note: null,
            optional: false,
            alsoSteps: [2],
          },
        ],
      },
    ])
  })

  it('lists ingredients without a step first', () => {
    const slip = slipOfGerman(content([], [ing('Mehl', null)]))

    expect(slip.map((g) => g.step)).toEqual([null])
  })

  it('is empty without ingredients', () => {
    expect(slipOfGerman(content(['A'], []))).toEqual([])
  })
})

describe('missingForSave', () => {
  it('finds nothing in a complete recipe', () => {
    expect(missingForSave(content(['A'], [ing('a', 1)]))).toEqual([])
  })

  it('needs a title that is not blank', () => {
    expect(missingForSave(content(['A'], [ing('a', 1)], ' 　'))).toEqual([{ kind: 'title' }])
  })

  it('needs an ingredient', () => {
    expect(missingForSave(content(['A'], []))).toEqual([{ kind: 'ingredients' }])
  })

  it('needs a text for each step with ingredients, by its place in the editor', () => {
    const c = content(['A', '', ' ', '', 'E'], [ing('a', 1), ing('c', 3), ing('d', 4)])

    expect(missingForSave(c)).toEqual([
      { kind: 'stepText', index: 2 },
      { kind: 'stepText', index: 3 },
    ])
  })

  it('needs a link where a source is given', () => {
    const c = content(['A'], [ing('a', 1)])

    expect(missingForSave({ ...c, sourceUrl: 'Omas Kochbuch' })).toEqual([{ kind: 'source' }])
    expect(missingForSave({ ...c, sourceUrl: 'beispiel.de' })).toEqual([])
    expect(missingForSave({ ...c, sourceUrl: ' ' })).toEqual([])
  })

  it('takes a single step with ingredients and without text', () => {
    expect(missingForSave(content(['', ''], [ing('a', 1)]))).toEqual([])
  })

  it('lists every problem in the order of the screen', () => {
    const c = content(['', 'B'], [ing('a', 1)], '')

    expect(missingForSave(c)).toEqual([{ kind: 'title' }, { kind: 'stepText', index: 0 }])
  })

  it.each(cases.valid)('has no problem with the shared case "$name"', (c) => {
    const input = contentOfCase(c)

    const want = input.ingredients.length === 0 ? [{ kind: 'ingredients' }] : []
    expect(missingForSave(input)).toEqual(want)
  })
})

describe('forSaving', () => {
  it('drops empty steps without ingredients and numbers the rest anew', () => {
    const got = forSaving(content(['A', ' ', '', 'D', ''], [ing('a', 1), ing('d', 4)]))

    expect(got.steps).toEqual(['A', 'D'])
    expect(got.ingredients.map((i) => [i.name, i.step])).toEqual([
      ['a', 1],
      ['d', 2],
    ])
  })

  it('saves a single step without text as ingredients without steps', () => {
    const got = forSaving(content(['', ' '], [ing('a', 1), ing('b', 1)]))

    expect(got.steps).toEqual([])
    expect(got.ingredients.map((i) => i.step)).toEqual([null, null])
  })

  it('completes the source', () => {
    const c = content(['A'], [ing('a', 1)])

    expect(forSaving({ ...c, sourceUrl: ' beispiel.de ' }).sourceUrl).toBe('https://beispiel.de')
    expect(forSaving({ ...c, sourceUrl: null }).sourceUrl).toBeNull()
  })

  it('saves a recipe with nothing in it without steps', () => {
    expect(forSaving(content([''], [])).steps).toEqual([])
  })

  it('keeps a step with ingredients and without text when there are others', () => {
    expect(forSaving(content(['A', ''], [ing('b', 2)])).steps).toEqual(['A', ''])
  })

  // What the editor can produce: any mix of blank and written steps, with
  // and without ingredients. When missingForSave finds nothing, the server
  // takes the result.
  it('gives what the server takes whenever nothing is missing', () => {
    const texts = ['', ' ', 'Rühren.']
    let checked = 0
    for (let n = 1; n <= 3; n++) {
      for (let mask = 0; mask < texts.length ** n * 2 ** n; mask++) {
        let rest = mask
        const steps: string[] = []
        const ingredients: RecipeIngredientInput[] = []
        for (let i = 0; i < n; i++) {
          steps.push(texts[rest % texts.length]!)
          rest = Math.floor(rest / texts.length)
          if (rest % 2 === 1) ingredients.push(ing(`z${i}`, i + 1))
          rest = Math.floor(rest / 2)
        }
        const c = content(steps, ingredients)
        if (missingForSave(c).length > 0) continue

        const got = forSaving(c)

        expect({ content: c, error: structureError(got) }).toEqual({ content: c, error: null })
        expect(got.ingredients).toHaveLength(ingredients.length)
        checked++
      }
    }
    expect(checked).toBeGreaterThan(20)
  })
})

describe('unchangedFrom', () => {
  const saved = (steps: string[], ingredients: RecipeIngredientInput[]) =>
    makeRecipe({
      title: 'Linsencurry',
      steps,
      ingredients: ingredients.map((i) => ({ ...ing(i.name, null), ...i })),
    })

  it('finds a recipe opened in the editor unchanged', () => {
    for (const recipe of [
      saved(['A', 'B'], [ing('a', 1), ing('b', 2)]),
      saved([], [ing('a', null)]),
      // Not written by the editor: steps, but ingredients without one.
      saved(['A', 'B'], [ing('a', null), ing('b', 2)]),
      saved([], []),
    ]) {
      expect(unchangedFrom(recipe, forEditing(contentOf(recipe)))).toBe(true)
    }
  })

  it('stays unchanged when the end drops the empty step of a recipe without steps', () => {
    const recipe = saved([], [ing('a', null)])

    expect(unchangedFrom(recipe, dropEmptySteps(forEditing(contentOf(recipe))))).toBe(true)
  })

  it('stays unchanged for what only the clean-up removes, and an added empty step', () => {
    const recipe = saved(['A'], [ing('a', 1)])
    const c = forEditing(contentOf(recipe))

    expect(unchangedFrom(recipe, { ...c, title: ' Linsencurry ' })).toBe(true)
    expect(unchangedFrom(recipe, addStep(c))).toBe(true)
  })

  it('sees a change', () => {
    const recipe = saved(['A', 'B'], [ing('a', null), ing('b', 2)])
    const c = forEditing(contentOf(recipe))

    expect(unchangedFrom(recipe, { ...c, title: 'Dal' })).toBe(false)
    expect(unchangedFrom(recipe, setStepText(c, 1, 'C'))).toBe(false)
    expect(unchangedFrom(recipe, moveStep(c, 0, 1))).toBe(false)
    expect(unchangedFrom(recipe, { ...c, servings: 2 })).toBe(false)
    expect(unchangedFrom(recipe, removeIngredient(c, 0))).toBe(false)
  })
})

describe('editorStateOf', () => {
  it('takes a stored state that fits the content', () => {
    expect(editorStateOf({ v: 1, screen: 'end', active: 2, line: 'x' }, 3)).toEqual({
      v: 1,
      screen: 'end',
      active: 2,
      line: 'x',
    })
  })

  it.each([
    ['nothing', null],
    ['another version', { v: 2, screen: 'end', active: 0, line: '' }],
    ['an unknown screen', { v: 1, screen: 'photo', active: 0, line: '' }],
    ['a step that is not there', { v: 1, screen: 'steps', active: 5, line: '' }],
    ['a broken step', { v: 1, screen: 'steps', active: 0.5, line: '' }],
    ['a line that is no text', { v: 1, screen: 'steps', active: 0, line: 3 }],
  ])('starts at the first step for %s', (_name, stored) => {
    expect(editorStateOf(stored, 3)).toEqual({ v: 1, screen: 'steps', active: 0, line: '' })
  })

  it('starts at the given screen, e.g. the overview of a saved recipe', () => {
    expect(editorStateOf(null, 3, 'end')).toEqual({ v: 1, screen: 'end', active: 0, line: '' })
    expect(editorStateOf({ v: 1, screen: 'steps', active: 1, line: '' }, 3, 'end')).toEqual({
      v: 1,
      screen: 'steps',
      active: 1,
      line: '',
    })
  })
})

describe('draftChanges', () => {
  const recipe = makeRecipe({ id: 'r1', title: 'Linsencurry', steps: ['Kochen.'], serverSeq: 3 })

  function draftOf(content = contentOf(recipe), editor: unknown = null): RecipeDraft {
    return {
      id: 'r1',
      baseSeq: 3,
      content,
      editor,
      createdAt: '2026-01-02T10:00:00Z',
      updatedAt: '2026-01-02T10:05:00Z',
    }
  }

  it('finds a draft opened and left as it was no change', () => {
    expect(draftChanges(draftOf(), recipe)).toBe(false)
    // As the editor stores it after a step was opened.
    const opened = { v: 1, screen: 'steps', active: 0, line: '' }
    expect(draftChanges(draftOf(contentOf(recipe), opened), recipe)).toBe(false)
  })

  it('finds other content or a typed line a change', () => {
    expect(draftChanges(draftOf({ ...contentOf(recipe), title: 'Linsensuppe' }), recipe)).toBe(true)
    const typed = { v: 1, screen: 'steps', active: 0, line: '200 g Feta' }
    expect(draftChanges(draftOf(contentOf(recipe), typed), recipe)).toBe(true)
  })

  it('finds another image a change', () => {
    expect(draftChanges({ ...draftOf(), imageChange: 'change1' }, recipe)).toBe(true)
  })

  it('compares with the recipe as saved now, also when the draft is based on an older one', () => {
    const newer = { ...recipe, title: 'Linsencurry scharf', serverSeq: 5 }

    expect(draftChanges(draftOf(), newer)).toBe(true)
  })

  it('counts any draft of a recipe that is not here', () => {
    expect(draftChanges(draftOf(), null)).toBe(true)
  })
})
