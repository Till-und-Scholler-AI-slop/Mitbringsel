import { useRouter, type RouteLocationRaw } from 'vue-router'

import { closeOverlay, isOverlayRoute, retargetOverlayBackground } from '@/router/overlayReturn'

import { useInBackground } from './useBackgroundScope'

/**
 * Returns a function for pages that move on by themselves (a list that was
 * deleted, a household that was left). It replaces the current route like
 * `router.replace`, with two exceptions:
 *
 * - While the page is the background of an overlay window it moves only the
 *   background instead, so the window stays open and closing it lands on the
 *   new target.
 * - While the page is the overlay route itself (the manage window, or its page
 *   on the phone) it closes onto the new target: back to the entry it was
 *   opened from, which the target replaces, or, when the target is the page
 *   before that entry, back past it (`closeOverlay`). So the history ends on
 *   the target and holds no page of what went away.
 */
export function usePageReplace() {
  const router = useRouter()
  const inBackground = useInBackground()
  return (to: RouteLocationRaw): void => {
    if (inBackground.value) {
      retargetOverlayBackground(router, to)
    } else if (isOverlayRoute(router.currentRoute.value)) {
      retargetOverlayBackground(router, to)
      void closeOverlay(router)
    } else {
      void router.replace(to)
    }
  }
}
