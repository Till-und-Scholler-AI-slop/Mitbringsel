import { onScopeDispose, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import type { FocusArea } from '@/components/recipe-editor/editorLayout'
import { backOrReplace } from '@/router/historyNav'
import type { RecipeDraft } from '@/services/recipeContent'
import { editorStateOf, forEditing, forSaving, type EditorState } from '@/services/recipeEditor'
import { savedAt } from '@/services/relativeTime'
import { useGroupsStore } from '@/stores/groups'
import { useRecipesStore, type SaveOptions, type SaveResult } from '@/stores/recipes'
import { useToastsStore } from '@/stores/toasts'
import type { Recipe, RecipeVisibility } from '@/types/api'

import { useBackToRecipes } from './useBackToRecipes'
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
  /** Where the focus is in the editor now; null if it is not in the editor. */
  focusArea(): FocusArea | null
  /**
   * Whether replacing the editor now would take something away: an open sheet
   * (to paste lines, to delete, …), a word the keyboard is still putting
   * together, or the way back after the image was removed. When that is over,
   * the editor calls followIfBehind().
   */
  busy(): boolean
  /**
   * Goes on with another draft in place of this one: the reloaded version
   * after a conflict or the version saved elsewhere it follows, or the
   * draft of a new recipe after `gone`, which is to be saved at once.
   * `focus`: where the new editor puts the focus; null leaves it.
   */
  replaceDraft(next: RecipeDraft, how: DraftSwap, focus: FocusArea | null): void
}

/**
 * Why the editor goes on with another draft (SaveTargets.replaceDraft):
 * reloaded after a conflict, followed a version saved elsewhere while
 * nothing was changed here (#401), or saved as a new recipe after `gone`.
 */
export type DraftSwap = 'reloaded' | 'followed' | 'saveAsNew'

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
 * Saved elsewhere while the draft changes no word against its version
 * (`draft.textUnchanged`, `draft.base`), the editor follows: it goes on with
 * the text of the newer version, quietly, at the same view if it fits
 * (#401). A change of the image stays and is saved with it. Only when the
 * store gets the newer version, and not while a save runs or the editor is
 * `busy` (followIfBehind catches up): a change, even a keystroke still
 * waiting, keeps the draft, and saving it leads to the conflict sheet. A
 * newer change another tab stored of it stays as well: the editor then stays
 * at its version.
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
  const toRecipes = useBackToRecipes()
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

  // Under "… gespeichert": first that the text is another one than the editor
  // showed, saved elsewhere while only the image was changed here (#285).
  function savedDetail({ recipe, textFromElsewhere }: SaveResult & { kind: 'saved' }): string {
    const seen = seenBy(recipe.visibility)
    if (!textFromElsewhere) return seen
    const when = savedAt(new Date(recipe.updatedAt), new Date(), locale.value)
    return `${t('recipes.editor.save.textFromElsewhere', { when })} ${seen}`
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
            detail: savedDetail(result),
          })
        }
        if (result.imageMissing) {
          toasts.show({
            kind: 'info',
            icon: 'image',
            text: t('recipes.editor.save.imageMissing'),
            detail: t('recipes.editor.save.imageMissingDetail'),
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
        return toRecipes.go()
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
    await send({ base: draft.base })
  }

  async function send(options: SaveOptions) {
    saving.value = true
    try {
      answer(await recipes.saveDraft(draft.id, options), options.overwrite !== undefined)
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

  // Goes on with `next`, the draft of the same recipe on another version, at
  // `at`, and stores it. Nothing of this draft may be written any more: a late
  // write (a change in the window, the flush when this editor goes away)
  // would put its text over the next one, on the base of the other version.
  function goOnWith(next: RecipeDraft, at: EditorState): RecipeDraft {
    draft.close()
    recipes.updateDraft(next.id, next.content, at)
    return recipes.draft(next.id) ?? next
  }

  /** After a conflict: throws the draft away and goes on from the newest version. */
  async function reload() {
    const current = conflict.value
    if (!current || saving.value) return
    conflict.value = null
    // Until the new draft is read, the editor stays locked (inert) and
    // "Speichern" does nothing, as in send().
    saving.value = true
    let fresh: RecipeDraft
    try {
      recipes.discardDraft(draft.id)
      draft.close()
      // The store holds `current` since the conflict: the new draft starts
      // from it, and opens at the end, where the user was.
      const started = await recipes.startEdit(draft.id)
      if (!started) return toRecipes.go()
      fresh = goOnWith(started, { ...draft.editor.value, screen: 'end', active: 0, line: '' })
    } finally {
      saving.value = false
    }
    toasts.show({
      kind: 'success',
      icon: 'retry',
      text: t('recipes.editor.conflict.reloaded'),
      detail: t('recipes.editor.conflict.reloadedDetail', {
        when: savedAt(new Date(current.updatedAt), new Date(), locale.value),
      }),
    })
    if (open) targets.replaceDraft(fresh, 'reloaded', 'top')
  }

  // Whether the store holds a newer version than the one this draft is on.
  function behind() {
    const now = recipes.get(draft.id)?.serverSeq
    return draft.base !== null && now !== undefined && now > draft.base.serverSeq
  }

  // A newer version came while the editor was busy: followed afterwards.
  let missed = false

  function mayFollow(): boolean {
    if (!behind() || !draft.textUnchanged.value) return false
    if (saving.value || conflict.value || gone.value) return false
    missed = targets.busy()
    return !missed
  }

  // Saved elsewhere: a draft without a changed word follows the newer
  // version, at the view and step it was at if they fit it; a change of the
  // image comes along. No toast; the status line says which version it is.
  // Not if another tab stored a newer change of the text: it would be lost.
  //
  // The editor is not locked while the device is read: that would take the
  // focus and the keyboard, also if it stays in the end. So whatever the user
  // did meanwhile counts (`stays`), and nothing is awaited after that: no
  // keystroke comes between.
  async function follow() {
    draft.flush()
    const next = await recipes.followNewest(
      draft.id,
      (newer) =>
        !mayFollow() ||
        // Left meanwhile, unchanged: the draft is thrown away anyway.
        (!open && draft.unchanged.value) ||
        (newer !== null && draft.storedChangesText(newer)),
    )
    if (!next) return
    const focus = targets.focusArea()
    const at = { ...draft.editor.value, line: '' }
    const landed = editorStateOf(at, forEditing(next.content).steps?.length ?? 0, 'end')
    const fresh = goOnWith(next, landed)
    if (!open) return
    // At another view (the step is gone), the place is gone too: the top.
    targets.replaceDraft(fresh, 'followed', focus && landed.screen !== at.screen ? 'top' : focus)
  }

  // Triggered by the store only: an editor that turns unchanged again
  // (a character deleted and typed again) does not swap under the hands.
  watch(
    () => recipes.get(draft.id)?.serverSeq,
    () => {
      if (mayFollow()) void follow()
    },
  )

  /**
   * Called when the editor is no longer busy (SaveTargets.busy): follows a
   * newer version that came meanwhile, by the same rule as when it comes.
   */
  function followIfBehind() {
    if (!missed) return
    missed = false
    if (mayFollow()) void follow()
  }

  /** After `gone`: saves the draft as a new recipe, with a new ID. */
  function keepAsNew() {
    gone.value = false
    draft.flush()
    const renamed = recipes.keepAsNew(draft.id)
    if (!renamed) return toRecipes.go()
    targets.replaceDraft(renamed, 'saveAsNew', 'save')
  }

  /** Closes either sheet: the draft stays as it is, the next save asks again. */
  function dismiss() {
    conflict.value = null
    gone.value = false
  }

  /** After `gone`: throws the draft away and goes to the recipes. */
  function discard() {
    gone.value = false
    recipes.discardDraft(draft.id)
    toRecipes.go()
  }

  return {
    saving,
    save,
    conflict,
    gone,
    overwrite,
    reload,
    keepAsNew,
    discard,
    dismiss,
    followIfBehind,
  }
}

/** "Speichern" of an editor and the ways out of its sheets (useRecipeSave). */
export type RecipeSaver = ReturnType<typeof useRecipeSave>
