import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

import AppFrame from '@/components/layout/AppFrame.vue'
import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { useToastsStore } from '@/stores/toasts'
import { makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'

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

let fake: FakeStoresContext

beforeEach(() => {
  fake = createFakeStores()
})

afterEach(() => {
  document.documentElement.removeAttribute('data-theme')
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
