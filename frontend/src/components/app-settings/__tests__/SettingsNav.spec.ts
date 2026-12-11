import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createWebHistory, type RouterHistory } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { createTestRouter } from '@/test/helpers'

import SettingsNav from '../SettingsNav.vue'

const histories: RouterHistory[] = []

function stubMatchMedia(matches: boolean) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({
      matches,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })),
  )
}

afterEach(() => {
  while (histories.length > 0) {
    histories.pop()?.destroy()
  }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('SettingsNav', () => {
  it('replaces the history entry when switching sections on desktop', async () => {
    window.history.replaceState(null, '', '/')
    stubMatchMedia(true)
    const history = createWebHistory()
    histories.push(history)
    const router = createTestRouter(undefined, history)

    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/general')

    const wrapper = mount(SettingsNav, {
      global: { plugins: [createAppI18n(['en'], null), router] },
    })
    const lengthBefore = window.history.length
    const replaceSpy = vi.spyOn(router, 'replace')

    await wrapper.findAll('a')[1]!.trigger('click')
    await flushPromises()

    expect(replaceSpy).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('settings-account')
    expect(window.history.length).toBe(lengthBefore)
    expect(history.state.back).toBe('/groups/g1/lists/l1')
  })

  it('pushes a history entry when matchMedia is narrow', async () => {
    window.history.replaceState(null, '', '/')
    stubMatchMedia(false)
    const history = createWebHistory()
    histories.push(history)
    const router = createTestRouter(undefined, history)

    await router.push('/settings/general')

    const wrapper = mount(SettingsNav, {
      global: { plugins: [createAppI18n(['en'], null), router] },
    })
    const pushSpy = vi.spyOn(router, 'push')

    await wrapper.findAll('a')[1]!.trigger('click')
    await flushPromises()

    expect(pushSpy).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('settings-account')
    expect(history.state.back).toBe('/settings/general')
  })
})
