import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, onMounted, onUnmounted } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import SettingsSectionList from '@/components/app-settings/SettingsSectionList.vue'
import AppFrame from '@/components/layout/AppFrame.vue'
import { createAppI18n } from '@/i18n'
import { installSettingsReturn } from '@/router/settingsReturn'
import { ApiError } from '@/services/api/client'
import { useToastsStore } from '@/stores/toasts'
import { makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import SettingsView from '@/views/SettingsView.vue'

import App from '../App.vue'

function framePage(bottomBar = false) {
  return defineComponent({
    setup() {
      return () => h(AppFrame, { bottomBar }, () => h('p', 'Framed'))
    },
  })
}

const PlainPage = defineComponent({
  setup() {
    return () => h('p', 'Plain')
  },
})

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

function createCounterPage(testId: string) {
  let mounts = 0
  let unmounts = 0
  const component = defineComponent({
    setup() {
      onMounted(() => {
        mounts += 1
      })
      onUnmounted(() => {
        unmounts += 1
      })
    },
    template: `<div data-test="${testId}">${testId}</div>`,
  })
  return {
    component,
    get mounts() {
      return mounts
    },
    get unmounts() {
      return unmounts
    },
  }
}

let fake: FakeStoresContext

beforeEach(() => {
  fake = createFakeStores()
})

afterEach(() => {
  document.documentElement.removeAttribute('data-theme')
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

async function mountApp(initialPath: string) {
  const router = createTestRouter([
    { path: '/', name: 'home', component: framePage(false) },
    { path: '/groups/:groupId/lists/:listId', name: 'list', component: framePage(true) },
    { path: '/groups/:groupId/settings', name: 'group-settings', component: PlainPage },
    { path: '/invite/:token', name: 'invite', component: PlainPage },
    { path: '/login', name: 'login', component: PlainPage },
  ])
  await router.push(initialPath)
  await router.isReady()

  const i18n = createAppI18n(['en'], null)
  const wrapper = mount(App, {
    global: {
      plugins: [fake.pinia, i18n, router],
      stubs: { AppSidebar: true, CreateGroupDialog: true },
    },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router, i18n }
}

function setupOverlayApp(isDesktop: boolean) {
  const media = stubMatchMedia(isDesktop)
  const homePage = createCounterPage('home-page')
  const listPage = createCounterPage('list-page')

  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: homePage.component },
      { path: '/groups/:groupId/lists/:listId', name: 'list', component: listPage.component },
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

  function mountOverlayApp() {
    return mount(App, {
      global: { plugins: [fake.pinia, createAppI18n(['en'], null), router] },
      attachTo: document.body,
    })
  }

  return { media, homePage, listPage, router, mountOverlayApp }
}

describe('App', () => {
  it('renders toasts on pages without AppFrame and drops the sidebar offset', async () => {
    const { wrapper, router } = await mountApp('/groups/g1/settings')

    useToastsStore().show({ kind: 'info', text: 'You were removed' })
    await flushPromises()

    const stack = wrapper.get('.toasts')
    expect(wrapper.get('.toast .text').text()).toBe('You were removed')
    expect(stack.classes()).not.toContain('toasts--sidebar')
    expect(stack.classes()).not.toContain('toasts--bottom-bar')

    await router.push('/invite/token-1')
    await flushPromises()
    expect(wrapper.get('.toast .text').text()).toBe('You were removed')
    expect(stack.classes()).not.toContain('toasts--sidebar')
  })

  it('adapts the toast stack classes to AppFrame and its bottomBar across routes', async () => {
    const { wrapper, router } = await mountApp('/')

    expect(wrapper.get('.toasts').classes()).toContain('toasts--sidebar')
    expect(wrapper.get('.toasts').classes()).not.toContain('toasts--bottom-bar')

    await router.push('/groups/g1/lists/l1')
    await flushPromises()
    expect(wrapper.get('.toasts').classes()).toContain('toasts--sidebar')
    expect(wrapper.get('.toasts').classes()).toContain('toasts--bottom-bar')

    await router.push('/groups/g1/settings')
    await flushPromises()
    expect(wrapper.get('.toasts').classes()).not.toContain('toasts--sidebar')
    expect(wrapper.get('.toasts').classes()).not.toContain('toasts--bottom-bar')
  })

  it('mirrors preferences to vue-i18n, <html lang>, and data-theme, and shows rejection toasts', async () => {
    const { wrapper, i18n } = await mountApp('/login')

    fake.stores.preferences.setLocale('de')
    fake.stores.preferences.setTheme('dark')
    await flushPromises()

    expect(i18n.global.locale.value).toBe('de')
    expect(document.documentElement.lang).toBe('de')
    expect(document.documentElement.getAttribute('data-theme')).toBe('dark')

    fake.stores.preferences.setTheme('system')
    await flushPromises()
    expect(document.documentElement.hasAttribute('data-theme')).toBe(false)

    // A rejected preference save triggers an error toast.
    fake.services.auth.getMe.mockResolvedValueOnce(makeUser({ locale: 'en', theme: 'system' }))
    await fake.stores.auth.load()
    await flushPromises()

    fake.services.auth.updateMe.mockRejectedValueOnce(new ApiError('INVALID_REQUEST', 400))
    fake.stores.preferences.setTheme('light')
    await flushPromises()

    expect(wrapper.get('.toast .text').text()).toBe(
      'Your setting could not be saved to your profile.',
    )
  })
})

describe('App settings overlay', () => {
  it('keeps the origin page mounted behind the desktop settings window and never remounts on open or close', async () => {
    const { homePage, listPage, router, mountOverlayApp } = setupOverlayApp(true)
    await router.push('/groups/g1/lists/l1')

    const wrapper = mountOverlayApp()
    await flushPromises()

    expect(wrapper.find('[data-test="list-page"]').exists()).toBe(true)
    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(listPage.mounts).toBe(1)
    expect(listPage.unmounts).toBe(0)

    await router.push('/settings/general')
    await flushPromises()

    expect(wrapper.find('[data-test="list-page"]').exists()).toBe(true)
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    expect(listPage.mounts).toBe(1)
    expect(listPage.unmounts).toBe(0)
    expect(homePage.mounts).toBe(0)

    await router.replace('/settings/account')
    await flushPromises()

    expect(wrapper.find('[data-test="list-page"]').exists()).toBe(true)
    expect(listPage.mounts).toBe(1)
    expect(homePage.mounts).toBe(0)

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    expect(wrapper.find('[data-test="list-page"]').exists()).toBe(true)
    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(listPage.mounts).toBe(1)
    expect(listPage.unmounts).toBe(0)
    expect(homePage.mounts).toBe(0)
  })

  it('renders the home page behind the window on direct desktop entry to /settings/general', async () => {
    const { homePage, router, mountOverlayApp } = setupOverlayApp(true)
    await router.push('/settings/general')

    const wrapper = mountOverlayApp()
    await flushPromises()

    expect(wrapper.find('[data-test="home-page"]').exists()).toBe(true)
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    expect(homePage.mounts).toBe(1)

    await router.replace('/settings/account')
    await flushPromises()
    expect(homePage.mounts).toBe(1)

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
    expect(wrapper.find('[data-test="home-page"]').exists()).toBe(true)
    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(homePage.mounts).toBe(1)
    expect(homePage.unmounts).toBe(0)
  })

  it('renders only the settings page on phone width', async () => {
    const { listPage, router, mountOverlayApp } = setupOverlayApp(false)
    await router.push('/groups/g1/lists/l1')

    const wrapper = mountOverlayApp()
    await flushPromises()
    expect(wrapper.find('[data-test="list-page"]').exists()).toBe(true)

    await router.push('/settings')
    await flushPromises()

    expect(wrapper.find('[data-test="list-page"]').exists()).toBe(false)
    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(wrapper.find('.phone-shell').exists()).toBe(true)
    expect(listPage.unmounts).toBe(1)
  })

  it('drops the background when resizing desktop to phone and restores it when resizing back', async () => {
    const { media, listPage, router, mountOverlayApp } = setupOverlayApp(true)
    await router.push('/groups/g1/lists/l1')

    const wrapper = mountOverlayApp()
    await flushPromises()

    await router.push('/settings/general')
    await flushPromises()
    expect(wrapper.find('[data-test="list-page"]').exists()).toBe(true)
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()

    media.change(false)
    await flushPromises()

    expect(wrapper.find('[data-test="list-page"]').exists()).toBe(false)
    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(wrapper.find('.phone-shell').exists()).toBe(true)
    expect(listPage.unmounts).toBe(1)

    media.change(true)
    await flushPromises()

    expect(wrapper.find('[data-test="list-page"]').exists()).toBe(true)
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    expect(listPage.mounts).toBe(2)
  })

  it('shows the home page behind the window when resizing from phone to desktop after direct entry', async () => {
    const { media, homePage, router, mountOverlayApp } = setupOverlayApp(false)
    await router.push('/settings/general')

    const wrapper = mountOverlayApp()
    await flushPromises()
    expect(wrapper.find('[data-test="home-page"]').exists()).toBe(false)

    media.change(true)
    await flushPromises()

    expect(wrapper.find('[data-test="home-page"]').exists()).toBe(true)
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    expect(homePage.mounts).toBe(1)
  })
})
