// "Einordnen" in the recipe editor (#285, design "rezepte-weg3b-a8"): the
// five groups a recipe can be sorted into for the filter of the collection,
// and choosing in them. Diets and seasons take several values, the others
// one; tapping a chosen value again takes it back.
//
// As on the server (normalizeContent), "vegan" includes "vegetarian": the
// editor chooses both, and taking "vegetarian" back takes "vegan" with it,
// so what the editor shows is what the server stores.

import type {
  RecipeContent,
  RecipeCourse,
  RecipeCuisine,
  RecipeDiet,
  RecipeDifficulty,
  RecipeSeason,
} from '@/types/api'

/** The groups in the order of the design; `key` is the field in RecipeContent. */
export const CLASSIFY_GROUPS = [
  {
    key: 'diets',
    multi: true,
    values: ['vegetarian', 'vegan', 'glutenFree', 'lactoseFree'] satisfies RecipeDiet[],
  },
  {
    key: 'course',
    multi: false,
    values: [
      'breakfast',
      'starter',
      'soup',
      'salad',
      'main',
      'side',
      'dessert',
      'baking',
      'snack',
      'drink',
    ] satisfies RecipeCourse[],
  },
  {
    key: 'difficulty',
    multi: false,
    values: ['easy', 'medium', 'elaborate'] satisfies RecipeDifficulty[],
  },
  {
    key: 'seasons',
    multi: true,
    values: ['spring', 'summer', 'autumn', 'winter'] satisfies RecipeSeason[],
  },
  {
    key: 'cuisine',
    multi: false,
    values: [
      'german',
      'italian',
      'mediterranean',
      'middleEastern',
      'indian',
      'asian',
      'mexican',
    ] satisfies RecipeCuisine[],
  },
] as const

export type ClassifyGroup = (typeof CLASSIFY_GROUPS)[number]
export type ClassifyKey = ClassifyGroup['key']

/** One chosen value, e.g. to show it as a chip. */
export interface Classification {
  key: ClassifyKey
  value: string
}

// The values chosen in one group, as a list for every group.
function chosenIn(content: RecipeContent, key: ClassifyKey): string[] {
  const field = content[key]
  if (Array.isArray(field)) return field
  return field ? [field] : []
}

/** Whether `value` is chosen in the group `key`. */
export function isClassified(content: RecipeContent, key: ClassifyKey, value: string): boolean {
  return chosenIn(content, key).includes(value)
}

/** Everything chosen, in the order of the groups and their values. */
export function classificationsOf(content: RecipeContent): Classification[] {
  return CLASSIFY_GROUPS.flatMap((group) =>
    (group.values as readonly string[])
      .filter((value) => isClassified(content, group.key, value))
      .map((value) => ({ key: group.key, value })),
  )
}

/**
 * Chooses `value` in the group `key`, or takes it back if it is chosen. In
 * a group of one value it replaces the one chosen before. Returns new
 * content; the input stays unchanged.
 */
export function toggleClassification(
  content: RecipeContent,
  key: ClassifyKey,
  value: string,
): RecipeContent {
  const on = isClassified(content, key, value)
  if (key === 'diets') {
    let diets = (content.diets ?? []).filter((d) => d !== value)
    if (!on) diets.push(value as RecipeDiet)
    // "vegan" includes "vegetarian", in both directions.
    if (!on && value === 'vegan' && !diets.includes('vegetarian')) diets.push('vegetarian')
    if (on && value === 'vegetarian') diets = diets.filter((d) => d !== 'vegan')
    return { ...content, diets: inGroupOrder('diets', diets) }
  }
  if (key === 'seasons') {
    const seasons = (content.seasons ?? []).filter((s) => s !== value)
    if (!on) seasons.push(value as RecipeSeason)
    return { ...content, seasons: inGroupOrder('seasons', seasons) }
  }
  return { ...content, [key]: on ? null : value }
}

// The values in the order of their group, as the design lists them.
function inGroupOrder<T extends string>(key: ClassifyKey, values: T[]): T[] {
  const order = CLASSIFY_GROUPS.find((g) => g.key === key)!.values as readonly string[]
  return [...values].sort((a, b) => order.indexOf(a) - order.indexOf(b))
}
