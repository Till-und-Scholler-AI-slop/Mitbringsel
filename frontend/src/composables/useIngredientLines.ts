import { useI18n } from 'vue-i18n'

import {
  INGREDIENT_NAME_MAX,
  INGREDIENT_NOTE_MAX,
  ingredientLineProblem,
  readIngredientLines,
  type IngredientLineFields,
} from '@/services/ingredientLine'
import { INGREDIENTS_MAX, ingredientRoom } from '@/services/recipeEditor'

import { useLineFormat } from './useLineFormat'
import { useRecipeDraft } from './useRecipeDraft'

/**
 * Ingredients read from text, or why they cannot be added. `line` is the
 * line (counted from 1) of the first ingredient that is too long; null if
 * no line names an ingredient or they do not all fit any more.
 */
export type LinesResult =
  | { ingredients: IngredientLineFields[]; error: null; line: null }
  | { ingredients: null; error: string; line: number | null }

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
    const read = readIngredientLines(text, format.value.decimalSeparator)
    if (read.length === 0) {
      return { ingredients: null, error: t('recipes.editor.ingredient.unreadable'), line: null }
    }
    for (const { line, fields } of read) {
      const error = problemText(fields)
      if (error) return { ingredients: null, error, line }
    }
    const error = roomText(read.length)
    if (error) return { ingredients: null, error, line: null }
    return { ingredients: read.map((r) => r.fields), error: null, line: null }
  }

  return { format, problemText, roomText, readLines }
}
