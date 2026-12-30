import { computed, toValue, type ComputedRef, type MaybeRefOrGetter } from 'vue'

import { scaledAmount } from '@/services/recipeScale'
import type { Recipe } from '@/types/api'

import { useLineFormat } from './useLineFormat'

/** An ingredient as a recipe is read, for the chosen number of servings. */
export interface ScaledIngredient {
  name: string
  /** "4 EL", "2–3", or "" without a quantity. */
  amount: string
  /** Without the range that `amount` says, or null. */
  note: string | null
  optional: boolean
}

/** The ingredients one step needs, or those of no step (`step` null). */
export interface StepIngredients {
  /** The number of the step, from 1 on. */
  step: number | null
  ingredients: ScaledIngredient[]
}

/**
 * The ingredients of a recipe for a number of servings under the step that
 * needs them: those of no step first, then step by step, each in the order of
 * the recipe. A step that needs nothing is left out. The slip and the steps
 * both show these, so an amount reads the same in both.
 */
export function useScaledIngredients(
  recipe: MaybeRefOrGetter<Recipe>,
  servings: MaybeRefOrGetter<number>,
): ComputedRef<StepIngredients[]> {
  const format = useLineFormat()

  return computed(() => {
    const { ingredients, steps, servings: from, locale } = toValue(recipe)
    const to = toValue(servings)
    return [null, ...steps.map((_, i) => i + 1)]
      .map((step) => ({
        step,
        ingredients: ingredients
          .filter((ingredient) => (ingredient.step ?? null) === step)
          .map((ingredient) => {
            const { text, note } = scaledAmount(ingredient, from, to, format.value, locale)
            return { name: ingredient.name, amount: text, note, optional: ingredient.optional }
          }),
      }))
      .filter((group) => group.ingredients.length > 0)
  })
}
