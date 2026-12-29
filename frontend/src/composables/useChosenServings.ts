import { computed, shallowRef, watch, type Ref, type WritableComputedRef } from 'vue'

import { currentHistoryEntry, type HistoryEntry } from '@/router/historyEntry'
import { SERVINGS_MIN } from '@/services/recipeEditor'
import type { Recipe } from '@/types/api'

/** Where the choice stands in the state of the history entry. */
export const CHOSEN_SERVINGS_KEY = 'chosenServings'

interface ChosenServings {
  recipeId: string
  servings: number
  /** What the recipe itself said then. */
  from: number
}

/**
 * How many servings the page of a recipe shows the amounts for: what the
 * recipe says until the user chooses. The choice belongs to the entry of the
 * browser's history (#538): back, forward and a reload bring it back, opening
 * the recipe again makes a new entry and starts from the recipe. It no longer
 * counts once the recipe itself is for other servings.
 */
export function useChosenServings(
  id: () => string,
  recipe: Readonly<Ref<Recipe | null>>,
): WritableComputedRef<number> {
  const choice = shallowRef<ChosenServings | null>(null)
  let entry: HistoryEntry

  watch(
    id,
    () => {
      entry = currentHistoryEntry()
      choice.value = checked(entry.read(CHOSEN_SERVINGS_KEY))
    },
    { immediate: true },
  )

  return computed({
    get() {
      if (!recipe.value) return SERVINGS_MIN
      const { id: recipeId, servings } = recipe.value
      const chosen = choice.value
      return chosen?.recipeId === recipeId && chosen.from === servings ? chosen.servings : servings
    },
    set(servings) {
      if (!recipe.value) return
      choice.value = { recipeId: recipe.value.id, servings, from: recipe.value.servings }
      entry.write(CHOSEN_SERVINGS_KEY, choice.value)
    },
  })
}

// The entry may have been written by an older version of the app.
function checked(stored: unknown): ChosenServings | null {
  const { recipeId, servings, from } = (stored ?? {}) as Partial<ChosenServings>
  if (typeof recipeId !== 'string') return null
  if (typeof servings !== 'number' || typeof from !== 'number') return null
  return { recipeId, servings, from }
}
