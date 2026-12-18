import { ref, watch } from 'vue'
import { onBeforeRouteLeave, useRouter, type RouteLocationNormalized } from 'vue-router'

import { isOverlayRoute } from '@/router/overlayReturn'
import { useRecipesStore } from '@/stores/recipes'

import type { RecipeDraftControl } from './useRecipeDraft'

/**
 * Asks before the editor of a new recipe is left (X, the browser's back,
 * the sidebar): every way out runs through the route's leave guard. The
 * draft is stored first. Without any input the draft is thrown away and
 * the editor closes without a question; otherwise `asking` opens the sheet
 * "Noch nicht gespeichert", and keep() or discard() go on to where the user
 * wanted to go. Closing the sheet stays in the editor.
 *
 * A window that opens over the editor (the settings on the desktop) is no
 * leaving: the editor stays open behind it.
 */
export function useLeaveRecipeEditor(draft: RecipeDraftControl) {
  const router = useRouter()
  const recipes = useRecipesStore()
  const asking = ref(false)
  let pending: RouteLocationNormalized | null = null
  let allowed = false

  onBeforeRouteLeave((to) => {
    if (allowed) return true
    draft.flush()
    if (isOverlayRoute(to)) return true
    // Thrown away meanwhile, e.g. in another tab: nothing left to ask about.
    if (!recipes.draft(draft.id)) return true
    if (!draft.hasInput.value) {
      recipes.discardDraft(draft.id)
      return true
    }
    pending = to
    asking.value = true
    return false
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
    // holds no second entry of the page.
    if (router.options.history.state?.back === to.fullPath) router.back()
    else void router.push(to.fullPath)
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
