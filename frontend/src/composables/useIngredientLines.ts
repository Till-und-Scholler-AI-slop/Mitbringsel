import { useI18n } from 'vue-i18n'

import {
  INGREDIENT_NAME_MAX,
  INGREDIENT_NOTE_MAX,
  ingredientLineProblem,
  parseIngredientLines,
  type IngredientLineFields,
} from '@/services/ingredientLine'
import { INGREDIENTS_MAX, ingredientRoom } from '@/services/recipeEditor'

import { useLineFormat } from './useLineFormat'
import { useRecipeDraft } from './useRecipeDraft'

/** Ingredients read from text, or why they cannot be added. */
export type LinesResult =
  { ingredients: IngredientLineFields[]; error: null } | { ingredients: null; error: string }

/**
 * The checks for ingredient lines of the editor, shared by the line field
 * and the paste dialog: a line too long for the server, no room left in the
 * recipe, text without any ingredient. The messages are ready to show.
 */
export function useIngredientLines() {
  const { t } = useI18n()
  const draft = useRecipeDraft()
  const format = useLineFormat()

  function problemText(fields: IngredientLineFields): string | null {
    const problem = ingredientLineProblem(fields)
    if (problem === 'nameTooLong') {
      return t('recipes.editor.ingredient.nameTooLong', { max: INGREDIENT_NAME_MAX })
    }
    if (problem === 'noteTooLong') {
      return t('recipes.editor.ingredient.noteTooLong', { max: INGREDIENT_NOTE_MAX })
    }
    return null
  }

  function roomText(wanted: number): string | null {
    const room = ingredientRoom(draft.content.value)
    if (wanted <= room) return null
    return room === 0
      ? t('recipes.editor.ingredient.full', { max: INGREDIENTS_MAX })
      : t('recipes.editor.ingredient.room', room)
  }

  /** Reads text with one ingredient per line; all of them fit, or none is taken. */
  function readLines(text: string): LinesResult {
    const ingredients = parseIngredientLines(text, format.value.decimalSeparator)
    if (ingredients.length === 0) {
      return { ingredients: null, error: t('recipes.editor.ingredient.unreadable') }
    }
    const error =
      ingredients.map(problemText).find((p) => p !== null) ?? roomText(ingredients.length)
    return error ? { ingredients: null, error } : { ingredients, error: null }
  }

  return { format, problemText, roomText, readLines }
}
