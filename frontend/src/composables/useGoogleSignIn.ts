import { onScopeDispose, readonly, ref } from 'vue'

import { googleLoginUrl } from '@/services/googleLogin'
import { redirectTo } from '@/services/navigation'

/**
 * Starts the Google login (docs/auth.md) and says whether the page is on its
 * way there. Shared by the login and the invite page.
 *
 * signIn(next): leaves for the backend's Google login; with `next` (a path)
 * the backend sends the user there afterwards.
 */
export function useGoogleSignIn() {
  const redirecting = ref(false)

  function signIn(next: string | null = null) {
    redirecting.value = true
    redirectTo(googleLoginUrl(next))
  }

  // Coming back from Google with the back button can restore the page from
  // the browser's back/forward cache exactly as it was left: still redirecting.
  function onPageShow(event: PageTransitionEvent) {
    if (event.persisted) redirecting.value = false
  }
  window.addEventListener('pageshow', onPageShow)

  // Runs when the component (or effect scope) using this goes away.
  onScopeDispose(() => window.removeEventListener('pageshow', onPageShow))

  return { redirecting: readonly(redirecting), signIn }
}
