import { onScopeDispose, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import { backOrReplace } from '@/router/historyNav'
import type { RecipeDraft } from '@/services/recipeContent'
import { forSaving } from '@/services/recipeEditor'
import { savedAt } from '@/services/relativeTime'
import { useGroupsStore } from '@/stores/groups'
import { useRecipesStore, type SaveOptions, type SaveResult } from '@/stores/recipes'
import { useToastsStore } from '@/stores/toasts'
import type { Recipe, RecipeVisibility } from '@/types/api'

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
  /**
   * Goes on with another draft in place of this one: the reloaded version
   * after a conflict, or the draft of a new recipe after `gone`, which is
   * to be saved at once.
   */
  replaceDraft(next: RecipeDraft, how: DraftSwap): void
}

/** Why the editor goes on with another draft (SaveTargets.replaceDraft). */
export type DraftSwap = 'reloaded' | 'saveAsNew'

/**
 * "Speichern" of the recipe editor (plan of the editor, #285): stores the
 * draft on the device, checks what is required (draft.missing) and only
 * then sends what the server takes (forSaving) with saveDraft. Every
 * SaveResult has its answer: saved goes to the read page with a toast, offline
 * and errors the editor cannot place at a field are toasts, a refusal of
 * the name or the content goes to the field or the card (`targets`). A
 * conflict and a recipe deleted elsewhere open a sheet (`conflict`, `gone`)
 * whose ways out are overwrite() or reload(), keepAsNew() or discard(). The
 * draft stays in every case but `saved` and the ways that throw it away.
 *
 * Called by the editor's root component, below provideRecipeDraft.
 */
export function useRecipeSave(draft: RecipeDraftControl, targets: SaveTargets) {
  const { t, locale } = useI18n()
  const router = useRouter()
  const recipes = useRecipesStore()
  const toasts = useToastsStore()
  const errorText = useErrorText()
  const groups = useGroupsStore()
  const saving = ref(false)
  /** The newest version after a conflict, while its sheet is open. */
  const conflict = shallowRef<Recipe | null>(null)
  /** Whether the sheet for a recipe deleted elsewhere is open. */
  const gone = ref(false)
  // The editor may be left while a save is on the way: its answer still
  // shows as a toast, but goes nowhere.
  let open = true
  onScopeDispose(() => {
    open = false
  })

  function leave() {
    if (open) void backOrReplace(router, { name: 'recipes' })
  }

  // To the read page of the saved recipe; back from there is where the
  // editor was opened from, not the editor.
  function toRecipe(id: string) {
    if (open) void backOrReplace(router, { name: 'recipe', params: { id } })
  }

  // Who sees a saved recipe: without a household (as far as the loaded
  // groups know) only the user, whatever was chosen.
  function seenBy(visibility: RecipeVisibility): string {
    const alone = groups.status === 'ready' && groups.groups.length === 0
    return visibility === 'private' || alone
      ? t('recipes.editor.save.savedPrivate')
      : t('recipes.editor.save.savedHouseholds')
  }

  function answer(result: SaveResult, overwrote: boolean) {
    switch (result.kind) {
      case 'saved':
        // Over the version of another device (design "konflikt-a").
        if (overwrote) {
          toasts.show({
            kind: 'success',
            text: t('recipes.editor.save.overwritten'),
            detail: t('recipes.editor.save.overwrittenDetail'),
          })
        } else {
          toasts.show({
            kind: 'success',
            text: t('recipes.editor.save.saved', { title: result.recipe.title }),
            detail: seenBy(result.recipe.visibility),
          })
        }
        return toRecipe(result.recipe.id)
      case 'offline':
        toasts.show({ kind: 'info', icon: 'cloudOff', text: t('recipes.editor.save.offline') })
        return
      case 'conflict':
        if (open) conflict.value = result.current
        else toasts.show({ kind: 'error', text: errorText('RECIPE_OUTDATED') })
        return
      case 'gone':
        if (open) gone.value = true
        else toasts.show({ kind: 'error', text: errorText('RECIPE_NOT_FOUND') })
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
    await send()
  }

  async function send(options?: SaveOptions) {
    saving.value = true
    try {
      answer(await recipes.saveDraft(draft.id, options), options?.overwrite !== undefined)
    } finally {
      saving.value = false
    }
  }

  /** After a conflict: saves this draft over the version the sheet showed. */
  async function overwrite() {
    const current = conflict.value
    if (!current || saving.value) return
    conflict.value = null
    await send({ overwrite: current.serverSeq })
  }

  /** After a conflict: throws the draft away and goes on from the newest version. */
  async function reload() {
    const current = conflict.value
    if (!current || saving.value) return
    conflict.value = null
    // Busy until the new draft is read: the editor stays locked (inert)
    // and "Speichern" does nothing, as in send().
    saving.value = true
    try {
      // Nothing of this draft may be written after it is gone: the
      // reloaded draft has the same ID, and a late write (a change in
      // the window, the flush when this editor goes away) would put this
      // version over it, on the base of the other one.
      draft.close()
      recipes.discardDraft(draft.id)
      // The store holds `current` since the conflict: the new draft starts
      // from it, and opens at the end, where the user was.
      const started = await recipes.startEdit(draft.id)
      if (!started) return leave()
      recipes.updateDraft(started.id, started.content, {
        ...draft.editor.value,
        screen: 'end',
        active: 0,
        line: '',
      })
      const fresh = recipes.draft(started.id) ?? started
      toasts.show({
        kind: 'success',
        icon: 'retry',
        text: t('recipes.editor.conflict.reloaded'),
        detail: t('recipes.editor.conflict.reloadedDetail', {
          when: savedAt(new Date(current.updatedAt), new Date(), locale.value),
        }),
      })
      if (open) targets.replaceDraft(fresh, 'reloaded')
    } finally {
      saving.value = false
    }
  }

  /** After `gone`: saves the draft as a new recipe, with a new ID. */
  function keepAsNew() {
    gone.value = false
    draft.flush()
    const renamed = recipes.keepAsNew(draft.id)
    if (!renamed) return leave()
    targets.replaceDraft(renamed, 'saveAsNew')
  }

  /** Closes either sheet: the draft stays as it is, the next save asks again. */
  function dismiss() {
    conflict.value = null
    gone.value = false
  }

  /** After `gone`: throws the draft away and goes to the list. */
  function discard() {
    gone.value = false
    recipes.discardDraft(draft.id)
    leave()
  }

  return { saving, save, conflict, gone, overwrite, reload, keepAsNew, discard, dismiss }
}

/** "Speichern" of an editor and the ways out of its sheets (useRecipeSave). */
export type RecipeSaver = ReturnType<typeof useRecipeSave>
