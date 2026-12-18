import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { makeRecipe } from '@/test/fixtures'
import type { RecipeContent } from '@/types/api'

import {
  contentOf,
  DEFAULT_SERVINGS,
  emptyRecipeContent,
  normalizeRecipeContent,
  sameContent,
  trimSpace,
} from '../recipeContent'

interface RecipeContentCases {
  base: Record<string, unknown>
  valid: { name: string; in: Record<string, unknown>; want: Record<string, unknown> }[]
}

// The cases shared with backend/internal/recipe/validate_test.go, so both
// sides clean up a recipe the same way. Read at run time, not imported: the
// Docker build type-checks the tests with only frontend/ in its context.
// Only the valid ones: this side does not check limits.
const cases: RecipeContentCases = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../api/testdata/recipe_content.json'), 'utf8'),
)

// Resolves the helpers of the shared cases, like expand in the Go test:
// {"repeat": s, "times": n} (with an optional "prefix") becomes the string,
// {"repeatList": v, "times": n} a list of n copies of v.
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

describe('normalizeRecipeContent (shared cases)', () => {
  it.each(cases.valid)('$name', ({ in: fields, want }) => {
    const input = expand({ ...cases.base, ...fields }) as RecipeContent
    const before = structuredClone(input)

    const got: Record<string, unknown> = normalizeRecipeContent(input)

    const wanted = expand(want) as Record<string, unknown>
    const compared = Object.fromEntries(Object.keys(wanted).map((field) => [field, got[field]]))
    expect(compared).toEqual(wanted)
    expect(input).toEqual(before)
  })
})

describe('normalizeRecipeContent', () => {
  it('trims the white space Go trims, not the one String.trim() trims', () => {
    const got = normalizeRecipeContent({
      ...emptyRecipeContent(),
      title: '\u0085 Pfannkuchen　',
      steps: ['﻿Rühren.'],
    })

    expect(got.title).toBe('Pfannkuchen')
    expect(got.steps).toEqual(['﻿Rühren.'])
  })

  it('keeps an empty title and steps, which the server refuses', () => {
    const got = normalizeRecipeContent({ ...emptyRecipeContent(), title: '  ', steps: [' '] })

    expect(got.title).toBe('')
    expect(got.steps).toEqual([''])
  })
})

describe('trimSpace', () => {
  it('keeps white space inside and is fast on a long run of it', () => {
    const inner = ' '.repeat(100_000)
    const start = performance.now()

    expect(trimSpace(`\u0085a${inner}b `)).toBe(`a${inner}b`)
    expect(performance.now() - start).toBeLessThan(200)
  })
})

describe('emptyRecipeContent', () => {
  it('starts with the default servings, visible to the households', () => {
    expect(emptyRecipeContent()).toMatchObject({
      title: '',
      servings: DEFAULT_SERVINGS,
      visibility: 'households',
      ingredients: [],
    })
  })

  it('gives a new object every time', () => {
    const first = emptyRecipeContent()
    first.ingredients.push({ name: 'Mehl' })

    expect(emptyRecipeContent().ingredients).toEqual([])
  })
})

describe('contentOf', () => {
  it('takes what the author edits and copies the lists', () => {
    const recipe = makeRecipe({
      title: 'Kürbissuppe',
      visibility: 'households',
      diets: ['vegetarian', 'vegan'],
      ingredients: [
        {
          name: 'Kürbis',
          quantity: 1,
          unit: 'piece',
          note: null,
          optional: false,
          section: null,
          step: 1,
        },
      ],
      steps: ['Kochen.'],
    })

    const content = contentOf(recipe)
    content.ingredients[0]!.name = 'Ingwer'
    content.steps!.push('Pürieren.')

    expect(content).not.toHaveProperty('id')
    expect(content).not.toHaveProperty('serverSeq')
    expect(content.title).toBe('Kürbissuppe')
    expect(content.diets).toEqual(['vegetarian', 'vegan'])
    expect(recipe.ingredients[0]!.name).toBe('Kürbis')
    expect(recipe.steps).toEqual(['Kochen.'])
  })
})

describe('sameContent', () => {
  const recipe = makeRecipe({
    title: 'Pfannkuchen',
    diets: ['vegetarian', 'vegan'],
    ingredients: [
      {
        name: 'Mehl',
        quantity: 200,
        unit: 'g',
        note: null,
        optional: false,
        section: null,
        step: null,
      },
    ],
  })

  it('is true for the content of the recipe itself', () => {
    expect(sameContent(recipe, contentOf(recipe))).toBe(true)
  })

  it('is true for content the server would store as the recipe', () => {
    const content: RecipeContent = {
      title: ' Pfannkuchen ',
      servings: 4,
      visibility: 'private',
      description: '  ',
      diets: ['vegan'],
      ingredients: [{ name: 'Mehl ', quantity: 200, unit: 'g' }],
    }

    expect(sameContent(recipe, content)).toBe(true)
  })

  it('is false when a field differs', () => {
    expect(sameContent(recipe, { ...contentOf(recipe), servings: 2 })).toBe(false)
    expect(sameContent(recipe, { ...contentOf(recipe), steps: ['Rühren.'] })).toBe(false)
    expect(
      sameContent(recipe, {
        ...contentOf(recipe),
        ingredients: [{ name: 'Mehl', quantity: 200, unit: 'g', optional: true }],
      }),
    ).toBe(false)
  })
})
