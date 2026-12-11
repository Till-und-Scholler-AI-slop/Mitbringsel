import { useRouter, type RouteLocationRaw } from 'vue-router'

import { retargetSettingsBackground } from '@/router/settingsReturn'

import { useInBackground } from './useBackgroundScope'

/**
 * Returns a function for pages that move on by themselves (a list that was
 * deleted, a household that was left). It replaces the current route like
 * `router.replace`. While the page is the background of the settings window it
 * moves only the background instead, so the window stays open and closing it
 * lands on the new target.
 */
export function usePageReplace() {
  const router = useRouter()
  const inBackground = useInBackground()
  return (to: RouteLocationRaw): void => {
    if (inBackground.value) {
      retargetSettingsBackground(router, to)
    } else {
      void router.replace(to)
    }
  }
}
