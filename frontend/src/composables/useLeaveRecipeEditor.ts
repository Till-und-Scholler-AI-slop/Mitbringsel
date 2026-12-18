import { onScopeDispose, ref, watch, type Ref } from 'vue'
import { onBeforeRouteLeave, useRouter, type RouteLocationNormalized } from 'vue-router'

import { isOverlayRoute } from '@/router/overlayReturn'
import { useRecipesStore } from '@/stores/recipes'

import type { RecipeDraftControl } from './useRecipeDraft'

/**
 * Asks before the editor is left (X, the browser's back, the sidebar):
 * every way out runs through the route's leave guard. The draft is stored
 * first. If leaving loses nothing (`draft.unchanged`: a new recipe without
 * input, a change that still says what the saved recipe says) the draft is
 * thrown away and the editor closes without a question; otherwise `asking`
 * opens the sheet ("Noch nicht gespeichert", for a change "Änderungen
 * nicht gespeichert"), and keep() or discard() go on to where the user
 * wanted to go. Closing the sheet stays in the editor.
 *
 * A window that opens over the editor (the settings on the desktop) is no
 * leaving: the editor stays open behind it. If the editor goes away without
 * the guard (e.g. from such a window to another page), an unchanged draft
 * is thrown away all the same, so no empty draft stays in the list.
 *
 * While `saving`, the editor is left without a question: what is sent is
 * the draft as it is, and the answer still comes as a toast (useRecipeSave).
 */
export function useLeaveRecipeEditor(draft: RecipeDraftControl, saving: Ref<boolean>) {
  const router = useRouter()
  const recipes = useRecipesStore()
  const asking = ref(false)
  let pending: RouteLocationNormalized | null = null
  let allowed = false

  onBeforeRouteLeave((to) => {
    if (allowed || saving.value) return true
    draft.flush()
    if (isOverlayRoute(to)) return true
    // Gone meanwhile (reset() after the user changed): nothing left to ask about.
    if (!recipes.draft(draft.id)) return true
    if (draft.unchanged.value) {
      recipes.discardDraft(draft.id)
      return true
    }
    pending = to
    asking.value = true
    return false
  })

  onScopeDispose(() => {
    if (draft.unchanged.value) recipes.discardDraft(draft.id)
  })

  watch(asking, (open) => {
    if (!open) pending = null
  })

  function goOn() {
    const to = pending
    asking.value = false
    if (!to) return
    allowed = true
    // The browser's back (or X back to the list) goes back, so the history
    // holds no second entry of the page. Any other way replaces the editor's
    // entry: back from there must not open the left editor again.
    if (router.options.history.state?.back === to.fullPath) router.back()
    else void router.replace(to.fullPath)
  }

  return {
    asking,
    /** Keeps the draft on this device and leaves. */
    keep: goOn,
    /** Throws the draft away and leaves. */
    discard() {
      recipes.discardDraft(draft.id)
      goOn()
    },
  }
}
