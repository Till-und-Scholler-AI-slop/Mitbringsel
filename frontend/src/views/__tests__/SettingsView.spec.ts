import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createMemoryHistory, createRouter, RouterView } from 'vue-router'

import SettingsSectionList from '@/components/app-settings/SettingsSectionList.vue'
import { createAppI18n } from '@/i18n'
import { installSettingsReturn } from '@/router/settingsReturn'
import { APP_VERSION } from '@/services/appVersion'
import { createFakeStores } from '@/test/stores'

import SettingsView from '../SettingsView.vue'

function stubMatchMedia(matches: boolean) {
  const listeners = new Set<(event: MediaQueryListEvent) => void>()
  const media = {
    matches,
    addEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) =>
      listeners.add(listener),
    removeEventListener: (_: string, listener: (event: MediaQueryListEvent) => void) =>
      listeners.delete(listener),
  }
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => media),
  )
  return {
    change(now: boolean) {
      media.matches = now
      for (const listener of listeners) listener({ matches: now } as MediaQueryListEvent)
    },
  }
}

function createSettingsRouter() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<p>home</p>' } },
      {
        path: '/groups/:groupId/lists/:listId',
        name: 'list',
        component: { template: '<p>list</p>' },
      },
      {
        path: '/settings',
        component: SettingsView,
        meta: { isSettings: true },
        children: [
          { path: '', name: 'settings', component: SettingsSectionList },
          {
            path: 'general',
            name: 'settings-general',
            component: { template: '<p data-test="general-body">general</p>' },
          },
          {
            path: 'account',
            name: 'settings-account',
            component: { template: '<p data-test="account-body">account</p>' },
          },
        ],
      },
    ],
  })
  installSettingsReturn(router)
  return router
}

beforeEach(() => {
  createFakeStores()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mountSettings(router: ReturnType<typeof createSettingsRouter>) {
  return mount(RouterView, {
    global: { plugins: [createAppI18n(['en'], null), router] },
  })
}

describe('SettingsView', () => {
  it('renders desktop navigation, active section header, version, and returns to the prior route on close', async () => {
    stubMatchMedia(true)
    const router = createSettingsRouter()
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/general')

    const wrapper = mountSettings(router)
    await flushPromises()

    expect(wrapper.findAll('h1')).toHaveLength(1)
    expect(wrapper.findAll('main')).toHaveLength(1)

    const nav = wrapper.get('nav')
    expect(nav.attributes('aria-label')).toBe('Settings sections')
    expect(nav.text()).toContain('Personal')
    expect(nav.text()).toContain(`Tuolino ${APP_VERSION}`)

    const links = nav.findAll('a')
    expect(links.map((l) => [l.text(), l.attributes('aria-current')])).toEqual([
      ['General', 'page'],
      ['Account', undefined],
    ])

    expect(wrapper.get('h1').text()).toBe('General')
    expect(wrapper.get('.desktop-sub').text()).toBe('How the app looks and speaks to you.')
    expect(wrapper.get('[data-test="general-body"]').text()).toBe('general')

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
  })

  it('goes home on close when opened directly', async () => {
    stubMatchMedia(true)
    const router = createSettingsRouter()
    await router.push('/settings/account')

    const wrapper = mountSettings(router)
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Account')
    expect(wrapper.get('.desktop-sub').text()).toBe('Your profile and account on Tuolino.')

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')
  })

  it('shows the phone section list on /settings and a back link when navigating to a section', async () => {
    stubMatchMedia(false)
    const router = createSettingsRouter()
    await router.push('/settings')

    const wrapper = mountSettings(router)
    await flushPromises()

    expect(wrapper.findAll('h1')).toHaveLength(1)
    expect(wrapper.get('h1').text()).toBe('Settings')
    expect(wrapper.get('button.circle-action').attributes('aria-label')).toBe('Close')
    expect(wrapper.text()).toContain('Personal')
    expect(wrapper.text()).toContain('Language, appearance')
    expect(wrapper.text()).toContain('Profile')
    expect(wrapper.text()).toContain(`Tuolino ${APP_VERSION}`)

    await router.push('/settings/account')
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Account')
    expect(wrapper.get('.phone-sub').text()).toBe('Your profile and account on Tuolino.')
    const back = wrapper.get('a.circle-action')
    expect(back.attributes('aria-label')).toBe('Back to settings')
    expect(back.attributes('href')).toBe('/settings')
  })

  it('shows the back link to /settings on a direct visit to a section', async () => {
    stubMatchMedia(false)
    const router = createSettingsRouter()
    await router.push('/settings/account')

    const wrapper = mountSettings(router)
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Account')
    const back = wrapper.get('a.circle-action')
    expect(back.attributes('aria-label')).toBe('Back to settings')
    expect(back.attributes('href')).toBe('/settings')
  })

  it('replaces /settings with /settings/general when resizing from phone to desktop', async () => {
    const media = stubMatchMedia(false)
    const router = createSettingsRouter()
    await router.push('/settings')
    const replaceSpy = vi.spyOn(router, 'replace')

    mountSettings(router)
    await flushPromises()

    media.change(true)
    await flushPromises()

    expect(replaceSpy).toHaveBeenCalledWith({ name: 'settings-general' })
    expect(router.currentRoute.value.name).toBe('settings-general')
  })
})
