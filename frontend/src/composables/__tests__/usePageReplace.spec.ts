import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createWebHistory, type RouterHistory } from 'vue-router'
import { defineComponent, h } from 'vue'

import BackgroundScope from '@/components/layout/BackgroundScope.vue'
import { installOverlayReturn, overlayBackground } from '@/router/overlayReturn'
import { createTestRouter } from '@/test/helpers'

import { usePageReplace } from '../usePageReplace'

// Calls the composable like a page would and exposes the result to the test.
function mountPage(router: ReturnType<typeof createTestRouter>, scopeActive?: boolean) {
  let replacePage!: ReturnType<typeof usePageReplace>
  const Page = defineComponent({
    setup() {
      replacePage = usePageReplace()
      return () => h('p', 'page')
    },
  })
  const root =
    scopeActive === undefined
      ? Page
      : defineComponent({
          render: () => h(BackgroundScope, { active: scopeActive }, () => h(Page)),
        })
  mount(root, { global: { plugins: [router] } })
  return replacePage
}

const histories: RouterHistory[] = []

afterEach(() => {
  while (histories.length > 0) {
    histories.pop()?.destroy()
  }
  vi.restoreAllMocks()
})

describe('usePageReplace', () => {
  it('replaces the current route outside of a background scope', async () => {
    const router = createTestRouter()
    installOverlayReturn(router)
    await router.push('/groups/g1/lists/l1')
    const replace = vi.spyOn(router, 'replace')

    mountPage(router)({ name: 'group', params: { groupId: 'g1' } })
    await flushPromises()

    expect(replace).toHaveBeenCalledWith({ name: 'group', params: { groupId: 'g1' } })
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1')
  })

  it('replaces the current route in an inactive background scope', async () => {
    const router = createTestRouter()
    installOverlayReturn(router)
    await router.push('/groups/g1/lists/l1')

    mountPage(router, false)({ name: 'home' })
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
  })

  it('moves only the background route in an active background scope', async () => {
    const router = createTestRouter()
    installOverlayReturn(router)
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/account')
    const replace = vi.spyOn(router, 'replace')

    mountPage(router, true)({ name: 'home' })
    await flushPromises()

    expect(replace).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('settings-account')
    expect(overlayBackground(router).value?.name).toBe('home')
  })

  it('closes the overlay route onto the target when the page is the overlay itself', async () => {
    window.history.replaceState(null, '', '/')
    const history = createWebHistory()
    histories.push(history)
    const router = createTestRouter(undefined, history)
    installOverlayReturn(router)
    await router.push('/') // the first navigation replaces, so start with a page to come from
    await router.push('/groups/g1/lists/l1')
    await router.push('/groups/g1/settings')
    const lengthBefore = window.history.length

    mountPage(router)({ name: 'home' })
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('home')
    })

    // Back past the entry the window was opened from to the start page before
    // it: no way back to the household, and the start page only once (#365).
    expect(window.history.length).toBe(lengthBefore)
    expect(window.history.state.current).toBe('/')
    expect(window.history.state.back).toBeNull()
  })
})
