import { computed, onScopeDispose, ref, watch } from 'vue'
import { useRouter } from 'vue-router'

import { backToRecipes, recipesAddress } from '@/router/recipesReturn'

import { useInBackground } from './useBackgroundScope'
import { usePageReplace } from './usePageReplace'

/**
 * The way from a recipe or its editor to the recipes (#463): to the area one
 * came from, with its search and filters, else to "Meine". For a link, use
 * both: `href` for a new tab, `go` for a plain click.
 *
 * Behind a window (settings) the history is the window's: the area stays the
 * one from before, and only the background moves (usePageReplace).
 */
export function useBackToRecipes() {
  const router = useRouter()
  const inBackground = useInBackground()
  const replacePage = usePageReplace()
  const address = ref(recipesAddress(router))
  // A second tap before the browser has gone back must not go back twice.
  let going = false
  let left = false

  watch(router.currentRoute, () => {
    if (!inBackground.value) address.value = recipesAddress(router)
  })
  // Also when a guard stopped it (the editor asks first).
  const stop = router.afterEach(() => {
    going = false
  })
  onScopeDispose(() => {
    stop()
    left = true
  })

  /** Does nothing once the page is gone: it would move the next one. */
  function go(): void {
    if (going || left) return
    if (inBackground.value) {
      replacePage(address.value)
      return
    }
    going = true
    void backToRecipes(router)
  }

  return { href: computed(() => router.resolve(address.value).href), go }
}
