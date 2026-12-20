import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createWebHistory, type RouterHistory } from 'vue-router'

import { createTestRouter } from '@/test/helpers'

import {
  backToSettingsIndex,
  closeOverlay,
  installOverlayReturn,
  isOverlayRoute,
  overlayBackground,
  overlayFallback,
  retargetOverlayBackground,
} from '../overlayReturn'

const histories: RouterHistory[] = []

function createWebTestRouter() {
  const history = createWebHistory()
  histories.push(history)
  const router = createTestRouter(undefined, history)
  installOverlayReturn(router)
  return router
}

beforeEach(() => {
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  while (histories.length > 0) {
    histories.pop()?.destroy()
  }
  vi.restoreAllMocks()
})

describe('overlay routes', () => {
  it.each([
    { path: '/settings', want: true },
    { path: '/settings/general', want: true },
    { path: '/settings/account', want: true },
    { path: '/groups/g1/settings', want: true },
    { path: '/groups/g1', want: false },
    { path: '/groups/g1/lists/l1', want: false },
    { path: '/', want: false },
  ])('isOverlayRoute is $want for $path', ({ path, want }) => {
    expect(isOverlayRoute(createTestRouter().resolve(path))).toBe(want)
  })

  it.each([
    { path: '/settings/account', want: '/' },
    { path: '/groups/g1/settings', want: '/groups/g1' },
    { path: '/groups/g1/lists/l1', want: '/' },
  ])('the page behind $path on direct entry is $want', ({ path, want }) => {
    const router = createTestRouter()
    expect(router.resolve(overlayFallback(router.resolve(path))).fullPath).toBe(want)
  })
})

describe('overlay return navigation', () => {
  it('keeps the origin route across section switches and returns via history back when replacing sections', async () => {
    const router = createWebTestRouter()
    const background = overlayBackground(router)

    await router.push('/groups/g1/lists/l2')
    await router.push('/settings/general')
    await router.replace('/settings/account')
    await router.replace('/settings/general')

    expect(background.value?.fullPath).toBe('/groups/g1/lists/l2')

    const backSpy = vi.spyOn(router, 'back')
    const lengthBefore = window.history.length
    await closeOverlay(router)

    expect(backSpy).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l2')
    })
    expect(window.history.length).toBe(lengthBefore)
    expect(background.value).toBeNull()
  })

  it('has null background and replaces with home on direct entry', async () => {
    window.history.replaceState(null, '', '/settings/account')
    const router = createWebTestRouter()
    const background = overlayBackground(router)

    await router.push('/settings/account')
    expect(background.value).toBeNull()

    const replaceSpy = vi.spyOn(router, 'replace')
    const lengthBefore = window.history.length
    await closeOverlay(router)

    expect(replaceSpy).toHaveBeenCalledWith({ name: 'home' })
    expect(window.history.length).toBe(lengthBefore)
    expect(router.currentRoute.value.name).toBe('home')
  })

  it('ignores /login as an origin route and replaces with home', async () => {
    const router = createTestRouter()
    installOverlayReturn(router)
    const background = overlayBackground(router)

    await router.push('/login?next=/settings/account')
    await router.push('/settings/account')

    expect(background.value).toBeNull()

    await closeOverlay(router)

    expect(router.currentRoute.value.name).toBe('home')
  })

  it('resets the saved route after leaving settings and records a new origin on re-entry', async () => {
    const router = createTestRouter()
    installOverlayReturn(router)
    const background = overlayBackground(router)

    await router.push('/groups/g1/lists/l2')
    await router.push('/settings/general')
    expect(background.value?.fullPath).toBe('/groups/g1/lists/l2')

    await router.push('/')
    expect(background.value).toBeNull()

    await router.push('/settings/account')
    expect(background.value?.fullPath).toBe('/')

    await closeOverlay(router)
    expect(router.currentRoute.value.fullPath).toBe('/')
  })

  it('keeps state isolated between router instances', async () => {
    const first = createTestRouter()
    const second = createTestRouter()
    installOverlayReturn(first)
    installOverlayReturn(second)

    await first.push('/groups/g1/lists/l2')
    await first.push('/settings/general')
    await second.push('/settings/account')

    expect(overlayBackground(first).value?.fullPath).toBe('/groups/g1/lists/l2')
    expect(overlayBackground(second).value).toBeNull()

    await closeOverlay(second)
    await closeOverlay(first)

    expect(second.currentRoute.value.name).toBe('home')
    expect(first.currentRoute.value.fullPath).toBe('/groups/g1/lists/l2')
  })

  it('returns to /settings via back when opened from the index, or replaces on direct section entry', async () => {
    const router = createWebTestRouter()
    await router.push('/settings')
    await router.push('/settings/account')

    const backSpy = vi.spyOn(router, 'back')
    const lengthBefore = window.history.length
    await backToSettingsIndex(router)

    expect(backSpy).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('settings')
    })
    expect(window.history.length).toBe(lengthBefore)

    window.history.replaceState(null, '', '/settings/account')
    const directRouter = createWebTestRouter()
    await directRouter.push('/settings/account')
    const replaceSpy = vi.spyOn(directRouter, 'replace')

    await backToSettingsIndex(directRouter)

    expect(replaceSpy).toHaveBeenCalledWith({ name: 'settings' })
    expect(directRouter.currentRoute.value.name).toBe('settings')
  })

  it('keeps the origin route when moving from one overlay route to another', async () => {
    const router = createTestRouter()
    installOverlayReturn(router)

    await router.push('/groups/g1/lists/l2')
    await router.push('/groups/g1/settings')
    await router.push('/settings/general')

    expect(overlayBackground(router).value?.fullPath).toBe('/groups/g1/lists/l2')
  })

  it('returns from the household window to the list it was opened over', async () => {
    const router = createWebTestRouter()
    await router.push('/groups/g1/lists/l2')
    await router.push('/groups/g1/settings')
    expect(overlayBackground(router).value?.fullPath).toBe('/groups/g1/lists/l2')

    const backSpy = vi.spyOn(router, 'back')
    await closeOverlay(router)

    expect(backSpy).toHaveBeenCalledTimes(1)
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l2')
    })
  })

  it('replaces the household window with its household on direct entry', async () => {
    window.history.replaceState(null, '', '/groups/g1/settings')
    const router = createWebTestRouter()
    await router.push('/groups/g1/settings')
    const replaceSpy = vi.spyOn(router, 'replace')
    const lengthBefore = window.history.length

    await closeOverlay(router)

    expect(replaceSpy).toHaveBeenCalledWith({ name: 'group', params: { groupId: 'g1' } })
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1')
    expect(window.history.length).toBe(lengthBefore)
  })

  describe('retargeting the background', () => {
    it('moves the background and lets "Close" land on the new target, replacing the old entry', async () => {
      const router = createWebTestRouter()
      const background = overlayBackground(router)

      await router.push('/') // the first navigation replaces, so start with a page to come from
      await router.push('/groups/g1/lists/l1')
      await router.push('/settings/general')
      retargetOverlayBackground(router, '/groups/g1/lists/l2')

      expect(background.value?.fullPath).toBe('/groups/g1/lists/l2')
      expect(router.currentRoute.value.name).toBe('settings-general')

      const lengthBefore = window.history.length
      await closeOverlay(router)
      await vi.waitFor(() => {
        expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l2')
      })

      expect(window.history.length).toBe(lengthBefore)
      expect(window.location.pathname).toBe('/groups/g1/lists/l2')
      expect(background.value).toBeNull()

      // The entry of the old list was replaced, not kept: the one before it is
      // still the page the user came from.
      expect(window.history.state.current).toBe('/groups/g1/lists/l2')
      expect(window.history.state.back).toBe('/')
    })

    // #365: start → list → window, the list goes and the start page is the new
    // target. Back and replace would leave the start page twice in a row.
    it.each(['/groups/g1/settings', '/settings/general'])(
      'goes back past the stale entry when the new target is the page before it (%s)',
      async (overlay) => {
        const router = createWebTestRouter()
        await router.push('/groups/g2/lists/l9') // the first navigation replaces
        await router.push('/')
        await router.push('/groups/g1/lists/l1')
        await router.push(overlay)
        retargetOverlayBackground(router, { name: 'home' })

        const lengthBefore = window.history.length
        await closeOverlay(router)
        await vi.waitFor(() => {
          expect(router.currentRoute.value.fullPath).toBe('/')
        })

        expect(window.history.length).toBe(lengthBefore)
        expect(window.history.state.current).toBe('/')
        expect(window.history.state.back).toBe('/groups/g2/lists/l9')
        expect(overlayBackground(router).value).toBeNull()

        // One press on Back leaves the start page.
        window.history.back()
        await vi.waitFor(() => {
          expect(router.currentRoute.value.fullPath).toBe('/groups/g2/lists/l9')
        })
      },
    )

    it('goes back past the stale entry when the background moved to the page before it', async () => {
      const router = createWebTestRouter()
      await router.push('/') // the first navigation replaces
      await router.push('/groups/g1')
      await router.push('/groups/g1/lists/l1')
      await router.push('/settings/general')
      retargetOverlayBackground(router, { name: 'group', params: { groupId: 'g1' } })

      const go = vi.spyOn(router, 'go')
      await closeOverlay(router)
      await vi.waitFor(() => {
        expect(router.currentRoute.value.fullPath).toBe('/groups/g1')
      })

      expect(go).toHaveBeenCalledWith(-2)
      expect(window.history.state.back).toBe('/')
    })

    it('goes back once on "Close" when the background stayed, even if the page before is the same', async () => {
      const router = createWebTestRouter()
      await router.push('/') // the first navigation replaces
      await router.push('/?tab=1')
      await router.replace('/') // an earlier duplicate entry: [/, /]
      await router.push('/settings/general')

      const back = vi.spyOn(router, 'back')
      const go = vi.spyOn(router, 'go')
      await closeOverlay(router)
      await vi.waitFor(() => {
        expect(router.currentRoute.value.name).toBe('home')
      })

      expect(back).toHaveBeenCalledTimes(1)
      expect(go).not.toHaveBeenCalled()
      expect(window.history.state.back).toBe('/')
    })

    it('goes back and replaces when a pushed section lies between the entry and the window', async () => {
      const router = createWebTestRouter()
      await router.push('/') // the first navigation replaces
      await router.push('/groups/g1/lists/l1')
      await router.push('/settings')
      await router.push('/settings/account') // the phone pushes a section
      retargetOverlayBackground(router, { name: 'home' })

      const go = vi.spyOn(router, 'go')
      await closeOverlay(router)
      await vi.waitFor(() => {
        expect(router.currentRoute.value.fullPath).toBe('/')
      })

      expect(go).not.toHaveBeenCalledWith(-2)
    })

    it('goes back and replaces when the window was reached by browser forward', async () => {
      const router = createWebTestRouter()
      await router.push('/') // the first navigation replaces
      await router.push('/groups/g1/lists/l1')
      await router.push('/groups/g1/settings')
      window.history.back()
      await vi.waitFor(() => {
        expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
      })
      window.history.forward()
      await vi.waitFor(() => {
        expect(router.currentRoute.value.fullPath).toBe('/groups/g1/settings')
      })
      retargetOverlayBackground(router, { name: 'home' })

      // The entry before the list is unknown after a popstate: no guess.
      const go = vi.spyOn(router, 'go')
      await closeOverlay(router)
      await vi.waitFor(() => {
        expect(router.currentRoute.value.fullPath).toBe('/')
      })

      expect(go).not.toHaveBeenCalledWith(-2)
      expect(window.history.state.back).toBe('/')
    })

    it('sends browser back to the new target and replaces the stale entry', async () => {
      const router = createWebTestRouter()
      await router.push('/groups/g1/lists/l1')
      await router.push('/settings/account')
      retargetOverlayBackground(router, { name: 'group', params: { groupId: 'g1' } })

      const lengthBefore = window.history.length
      window.history.back() // like the browser back button
      await vi.waitFor(() => {
        expect(router.currentRoute.value.fullPath).toBe('/groups/g1')
      })

      expect(window.history.length).toBe(lengthBefore)
      expect(window.location.pathname).toBe('/groups/g1')
      expect(overlayBackground(router).value).toBeNull()
    })

    it('does not redirect when the background still is the entry', async () => {
      const router = createWebTestRouter()
      await router.push('/groups/g1/lists/l1')
      await router.push('/settings/account')

      window.history.back()
      await vi.waitFor(() => {
        expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
      })
    })

    it('replaces with the retargeted background on direct entry', async () => {
      window.history.replaceState(null, '', '/settings/account')
      const router = createWebTestRouter()
      await router.push('/settings/account')
      retargetOverlayBackground(router, '/groups/g1/lists/l2')

      await closeOverlay(router)

      expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l2')
    })
  })
})
