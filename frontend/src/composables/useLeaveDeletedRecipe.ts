import { useRouter } from 'vue-router'

import { useInBackground } from './useBackgroundScope'
import { usePageReplace } from './usePageReplace'

/**
 * Returns a function for a page of a recipe deleted in this tab, reached by
 * back or forward (#374): it moves on as if the page were not in the
 * history. If an entry of the app is before it, one step back, so back
 * skips the page in one go, whatever page that is (the list, the start
 * page, the list with a filter). Else the list takes the page's entry.
 * Behind a window only the background moves (usePageReplace).
 *
 * `back` of the history state is set only for an entry of the app (also
 * after a reload), so the step never leaves the app; and every step lowers
 * the position, so two such pages in a row cannot loop.
 */
export function useLeaveDeletedRecipe() {
  const router = useRouter()
  const inBackground = useInBackground()
  const replacePage = usePageReplace()
  return (): void => {
    if (inBackground.value) replacePage({ name: 'recipes' })
    else if (router.options.history.state?.back) router.back()
    else void router.replace({ name: 'recipes' })
  }
}
