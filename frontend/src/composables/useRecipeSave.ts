import { onScopeDispose, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import { backOrReplace } from '@/router/historyNav'
import { forSaving } from '@/services/recipeEditor'
import { useGroupsStore } from '@/stores/groups'
import { useRecipesStore, type SaveResult } from '@/stores/recipes'
import { useToastsStore } from '@/stores/toasts'
import type { RecipeVisibility } from '@/types/api'

import { useErrorText } from './useErrorMessage'
import type { RecipeDraftControl } from './useRecipeDraft'

/** Refusals the editor shows at the name. */
const TITLE_CODES = ['RECIPE_TITLE_INVALID']
/** Refusals the editor shows in the card of what is missing (FinishOverview). */
export const CARD_CODES: readonly string[] = [
  'RECIPE_STEPS_INVALID',
  'RECIPE_INGREDIENTS_INVALID',
  'RECIPE_FIELD_INVALID',
]

/** Where the editor shows what keeps a recipe from being saved. */
export interface SaveTargets {
  /** The card of what is missing, at the end. */
  showMissing(): void
  /** The name field, with the refusal at it. */
  showTitle(): void
}

/**
 * "Speichern" of the recipe editor (plan of the editor, #285): stores the
 * draft on the device, checks what is required (draft.missing) and only
 * then sends what the server takes (forSaving) with saveDraft. Every
 * SaveResult has its answer: saved goes to the list with a toast, offline
 * and errors the editor cannot place at a field are toasts, a refusal of
 * the name or the content goes to the field or the card (`targets`). The
 * draft stays in every case but `saved`.
 *
 * Called by the editor's root component, below provideRecipeDraft.
 */
export function useRecipeSave(draft: RecipeDraftControl, targets: SaveTargets) {
  const { t } = useI18n()
  const router = useRouter()
  const recipes = useRecipesStore()
  const toasts = useToastsStore()
  const errorText = useErrorText()
  const groups = useGroupsStore()
  const saving = ref(false)
  // The editor may be left while a save is on the way: its answer still
  // shows as a toast, but goes nowhere.
  let open = true
  onScopeDispose(() => {
    open = false
  })

  function leave() {
    // PR 5 of the editor plan sends `saved` to the read page instead.
    if (open) void backOrReplace(router, { name: 'recipes' })
  }

  // Who sees a saved recipe: without a household (as far as the loaded
  // groups know) only the user, whatever was chosen.
  function seenBy(visibility: RecipeVisibility): string {
    const alone = groups.status === 'ready' && groups.groups.length === 0
    return visibility === 'private' || alone
      ? t('recipes.editor.save.savedPrivate')
      : t('recipes.editor.save.savedHouseholds')
  }

  function answer(result: SaveResult) {
    switch (result.kind) {
      case 'saved':
        toasts.show({
          kind: 'success',
          text: t('recipes.editor.save.saved', { title: result.recipe.title }),
          detail: seenBy(result.recipe.visibility),
        })
        return leave()
      case 'offline':
        toasts.show({ kind: 'info', icon: 'cloudOff', text: t('recipes.editor.save.offline') })
        return
      case 'conflict':
        // The dialog for both versions comes with the next part (PR 4b).
        toasts.show({ kind: 'error', text: errorText('RECIPE_OUTDATED') })
        return
      case 'gone':
        // The dialog to keep it as a new recipe comes with the next part (PR 4b).
        toasts.show({ kind: 'error', text: errorText('RECIPE_NOT_FOUND') })
        return
      case 'rejected':
        if (!open) {
          toasts.show({ kind: 'error', text: errorText(result.code) })
        } else if (TITLE_CODES.includes(result.code)) {
          draft.rejected.value = result.code
          targets.showTitle()
        } else if (CARD_CODES.includes(result.code)) {
          draft.rejected.value = result.code
          targets.showMissing()
        } else {
          toasts.show({ kind: 'error', text: errorText(result.code) })
        }
        return
      case 'noDraft':
        toasts.show({ kind: 'info', text: t('recipes.editor.save.noDraft') })
        return leave()
    }
  }

  async function save() {
    if (saving.value) return
    draft.flush()
    draft.tried.value = true
    draft.rejected.value = null
    if (draft.missing.value.length > 0) return targets.showMissing()
    // What the server takes: blank steps out, a single step without text
    // none at all. The editor itself keeps its steps.
    recipes.updateDraft(draft.id, forSaving(draft.content.value))
    saving.value = true
    try {
      answer(await recipes.saveDraft(draft.id))
    } finally {
      saving.value = false
    }
  }

  return { saving, save }
}
