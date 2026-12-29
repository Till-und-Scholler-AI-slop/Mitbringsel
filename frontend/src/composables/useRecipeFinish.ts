import { computed, nextTick } from 'vue'
import { useI18n } from 'vue-i18n'

import type { SaveProblem } from '@/services/recipeEditor'

import { useErrorText } from './useErrorMessage'
import { useOnlineStatus } from './useOnlineStatus'
import { useRecipeDraft } from './useRecipeDraft'
import { CARD_CODES } from './useRecipeSave'

/** The fields of a layout that the card of what is missing leads to. */
export interface FinishTargets {
  /** Opens a step with the focus in its text or its ingredient field. */
  openStep(index: number, focus?: 'text' | 'line'): unknown
  /** Shows the name field with the focus in it. */
  fixTitle(): unknown
  /** Puts the focus into the field for the source. */
  fixSource(): unknown
  /** Puts the focus into the card of what is missing. */
  focusMissing(): void
}

/**
 * What the end of the recipe editor says about saving, in both layouts
 * (EditorScreens, EditorColumns): the error at the name, the hint next to
 * "Speichern", and the ways from the card of what is missing to its fields
 * (`fix`, `showMissing`). The fields themselves belong to the layout
 * (`targets`).
 */
export function useRecipeFinish(targets: FinishTargets) {
  const { t } = useI18n()
  const draft = useRecipeDraft()
  const { online } = useOnlineStatus()
  const errorText = useErrorText()

  const nameError = computed(() => {
    if (draft.rejected.value === 'RECIPE_TITLE_INVALID') return errorText(draft.rejected.value)
    const missing = draft.tried.value && draft.missing.value.some((p) => p.kind === 'title')
    return missing ? t('recipes.editor.name.missing') : null
  })

  // Which hint stands next to "Speichern"; the first that applies wins.
  const endKind = computed(() => {
    if (!online.value) return 'offline'
    if (draft.tried.value && draft.missing.value.length > 0) return 'missing'
    // "Speichern" saves it as a new recipe then (#409).
    if (draft.gone.value) return 'gone'
    return draft.edit ? 'edit' : 'new'
  })
  const END_HINTS = {
    offline: 'recipes.editor.end.hintOffline',
    missing: 'recipes.editor.end.hintMissing',
    gone: 'recipes.editor.end.hintGone',
    edit: 'recipes.editor.end.hintEdit',
    new: 'recipes.editor.end.hint',
  } as const
  const endHint = computed(() => t(END_HINTS[endKind.value]))
  // In the red style of a deleted recipe only when it says so, not for a
  // hint that wins over it.
  const endAlert = computed(() => endKind.value === 'gone')

  // A row of the card of what is missing: to the field that fixes it.
  function fix(problem: SaveProblem) {
    if (problem.kind === 'title') return void targets.fixTitle()
    if (problem.kind === 'ingredients') return void targets.openStep(0, 'line')
    if (problem.kind === 'source') return void targets.fixSource()
    void targets.openStep(problem.index)
  }

  async function showMissing() {
    window.scrollTo(0, 0)
    await nextTick()
    targets.focusMissing()
  }

  return { nameError, endHint, endAlert, fix, showMissing }
}

/**
 * The card of what is missing (MissingCard): whether it shows, after a try
 * to save, and a refusal of the server that belongs in it.
 */
export function useMissingCard() {
  const draft = useRecipeDraft()
  const rejected = computed(() => {
    const code = draft.rejected.value
    return code && CARD_CODES.includes(code) ? code : null
  })
  const shown = computed(
    () => draft.tried.value && (draft.missing.value.length > 0 || rejected.value !== null),
  )
  return { rejected, shown }
}
