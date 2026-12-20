import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import { redirectTo } from '@/services/navigation'

import { useGoogleSignIn } from '../useGoogleSignIn'

// jsdom cannot leave the page; the test only checks where it would go.
vi.mock('@/services/navigation', () => ({ redirectTo: vi.fn() }))

const GOOGLE_LOGIN_URL = '/api/v1/auth/google/login'

// Runs the composable in its own scope, like a component would, so the
// test can end it as when the page goes away.
function useInScope() {
  const scope = effectScope()
  const signIn = scope.run(() => useGoogleSignIn())
  if (!signIn) throw new Error('scope did not run')
  return { ...signIn, stop: () => scope.stop() }
}

// The browser shows the page again; persisted: restored from the back/forward cache.
function pageShow(persisted: boolean) {
  window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted }))
}

afterEach(() => {
  vi.mocked(redirectTo).mockClear()
})

describe('useGoogleSignIn', () => {
  it('is not redirecting at first', () => {
    const { redirecting, stop } = useInScope()

    expect(redirecting.value).toBe(false)
    expect(redirectTo).not.toHaveBeenCalled()
    stop()
  })

  it('leaves for the Google login and is redirecting', () => {
    const { redirecting, signIn, stop } = useInScope()

    signIn()

    expect(redirectTo).toHaveBeenCalledWith(GOOGLE_LOGIN_URL)
    expect(redirecting.value).toBe(true)
    stop()
  })

  it('passes the page to continue on to the Google login', () => {
    const { signIn, stop } = useInScope()

    signIn('/invite/a b')

    expect(redirectTo).toHaveBeenCalledWith(`${GOOGLE_LOGIN_URL}?next=%2Finvite%2Fa%20b`)
    stop()
  })

  it('is no longer redirecting when the browser restores the page with the back button', () => {
    const { redirecting, signIn, stop } = useInScope()
    signIn()

    pageShow(true)

    expect(redirecting.value).toBe(false)
    stop()
  })

  it('stays redirecting when the page is shown freshly loaded', () => {
    const { redirecting, signIn, stop } = useInScope()
    signIn()

    pageShow(false)

    expect(redirecting.value).toBe(true)
    stop()
  })

  it('no longer listens once the page using it is gone', () => {
    const { redirecting, signIn, stop } = useInScope()
    signIn()
    stop()

    pageShow(true)

    expect(redirecting.value).toBe(true)
  })
})
