import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { onBeforeRouteLeave, useRouter, type RouteLocationNormalized } from 'vue-router'

import { showsMine } from '@/components/recipes/recipeAreas'
import { backOrReplace } from '@/router/historyNav'
import { isOverlayRoute } from '@/router/overlayReturn'
import { backToRecipes } from '@/router/recipesReturn'
import { useRecipesStore } from '@/stores/recipes'

import { useBackToRecipes } from './useBackToRecipes'
import type { RecipeDraftControl } from './useRecipeDraft'

/**
 * Asks before the editor is left (X, the browser's back, the sidebar):
 * every way out runs through the route's leave guard. The draft is stored
 * first. If leaving loses nothing (`draft.unchanged`: a new recipe without
 * input, a change that still says what its version says) the draft is
 * thrown away and the editor closes without a question; otherwise `asking`
 * opens the sheet ("Noch nicht gespeichert", for a change "Änderungen
 * nicht gespeichert"), and keep() or discard() go on to where the user
 * wanted to go. Closing the sheet stays in the editor. A word the keyboard
 * is still putting together counts as well: `finishWord` hands it over first.
 *
 * A window that opens over the editor (the settings on the desktop) is no
 * leaving: the editor stays open behind it. If the editor goes away without
 * the guard (e.g. from such a window to another page), an unchanged draft
 * is thrown away all the same, so no empty draft stays in the list.
 *
 * While `saving`, the editor is left without a question: what is sent is
 * the draft as it is, and the answer still comes as a toast (useRecipeSave).
 *
 * The editor's own way to the recipes (`toRecipes`) leads to the area one
 * came from. A draft that is kept must show there: if it does not (another
 * area, a search or filter it does not match), it leads to "Meine" without
 * either (#463). The browser's back stays a step back.
 *
 * What is thrown away is the draft as stored on this device, so it is that
 * one that must be unchanged. After flush() it is what the editor shows,
 * unless the store kept a newer one: written in another tab while this one
 * saved. That one stays (the read page offers to go on with it), and so
 * does a newer change another tab stored on the device meanwhile
 * (discardDraftUnlessNewerStored).
 */
export function useLeaveRecipeEditor(
  draft: RecipeDraftControl,
  saving: Ref<boolean>,
  finishWord: () => void,
) {
  const router = useRouter()
  const recipes = useRecipesStore()
  const area = useBackToRecipes()
  const asking = ref(false)
  let pending: { to: RouteLocationNormalized; byEditor: boolean } | null = null
  // The next leaving is the editor's own way to the recipes.
  let byEditor = false
  let allowed = false

  onBeforeRouteLeave(async (to) => {
    const own = byEditor
    byEditor = false
    if (allowed || saving.value) return true
    const overlay = isOverlayRoute(to)
    if (!overlay) finishWord()
    draft.flush()
    if (overlay) return true
    // Gone meanwhile (reset() after the user changed): nothing left to ask about.
    if (!recipes.draft(draft.id)) return true
    if (draft.unchanged.value) {
      // Read from the device before leaving, so the list it may lead to
      // shows no draft that is gone a moment later.
      await discardIfUnchanged()
      return true
    }
    pending = { to, byEditor: own }
    asking.value = true
    return false
  })

  // A new recipe's draft is the editor's alone; a change is compared as stored.
  async function discardIfUnchanged() {
    const stored = recipes.draft(draft.id)
    if (!stored) return
    if (draft.edit && draft.storedChanges(stored)) return
    await recipes.discardDraftUnlessNewerStored(draft.id, draft.storedChanges)
  }

  onScopeDispose(() => {
    if (draft.unchanged.value) void discardIfUnchanged()
  })

  watch(asking, (open) => {
    if (!open) pending = null
  })

  function toRecipes() {
    byEditor = true
    area.go()
  }

  // Whether the recipes at `to` have a tile for the draft.
  function showsDraft(to: RouteLocationNormalized): boolean {
    const entry = recipes.mine.find(({ id }) => id === draft.id)
    return entry !== undefined && showsMine(entry, to.query)
  }

  function goOn(kept: boolean) {
    const leaving = pending
    asking.value = false
    if (!leaving) return
    const { to, byEditor: own } = leaving
    allowed = true
    // The browser's back (or X back to the recipes) goes back, so the history
    // holds no second entry of the page. Any other way replaces the editor's
    // entry: back from there must not open the left editor again.
    if (to.name !== 'recipes') void backOrReplace(router, to.fullPath)
    else if (own && kept && !showsDraft(to))
      void backToRecipes(router, router.resolve({ name: 'recipes' }).fullPath)
    else void backToRecipes(router, to.fullPath)
  }

  return {
    asking,
    /** Leaves to the recipes: X of a new recipe, "Rezepte" of the breadcrumbs. */
    toRecipes,
    /** Whether the user chose to leave: the editor is still here for a moment. */
    leaving: () => allowed,
    /** Keeps the draft on this device and leaves. */
    keep: () => goOn(true),
    /** Throws the draft away and leaves. */
    discard() {
      recipes.discardDraft(draft.id)
      goOn(false)
    },
  }
}
