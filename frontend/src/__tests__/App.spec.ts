import { beforeEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, h } from 'vue'

import AppFrame from '@/components/layout/AppFrame.vue'
import { createAppI18n } from '@/i18n'
import { useToastsStore } from '@/stores/toasts'
import { createTestRouter } from '@/test/helpers'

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

beforeEach(() => {
  setActivePinia(createPinia())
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

  const wrapper = mount(App, {
    global: {
      plugins: [createAppI18n(['en'], null), router],
      stubs: { AppSidebar: true, CreateGroupDialog: true },
    },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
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
})
