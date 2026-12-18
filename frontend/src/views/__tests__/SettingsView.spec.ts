import { defineComponent, ref } from 'vue'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import {
  createMemoryHistory,
  createRouter,
  createWebHistory,
  RouterView,
  type RouterHistory,
} from 'vue-router'

import BaseDialog from '@/components/base/BaseDialog.vue'
import SettingsSectionList from '@/components/app-settings/SettingsSectionList.vue'
import { createAppI18n } from '@/i18n'
import { installOverlayReturn, START_BEHIND } from '@/router/overlayReturn'
import { APP_VERSION } from '@/services/appVersion'
import { stubMatchMedia } from '@/test/helpers'
import { createFakeStores } from '@/test/stores'

import SettingsView from '../SettingsView.vue'

const histories: RouterHistory[] = []

const NestedDialogSection = defineComponent({
  components: { BaseDialog },
  setup() {
    const open = ref(false)
    return { open }
  },
  template: `
    <div>
      <button type="button" data-test="open-nested" @click="open = true">Open nested</button>
      <BaseDialog v-model:open="open" title="Nested dialog">
        <p>Inner body</p>
      </BaseDialog>
    </div>
  `,
})

function createSettingsRouter(history: RouterHistory = createMemoryHistory()) {
  const router = createRouter({
    history,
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
        meta: { overlay: START_BEHIND },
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
            component: NestedDialogSection,
          },
        ],
      },
    ],
  })
  installOverlayReturn(router)
  return router
}

function createWebSettingsRouter() {
  window.history.replaceState(null, '', '/')
  const history = createWebHistory()
  histories.push(history)
  return createSettingsRouter(history)
}

beforeEach(() => {
  createFakeStores()
})

afterEach(() => {
  while (histories.length > 0) {
    histories.pop()?.destroy()
  }
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function mountSettings(router: ReturnType<typeof createSettingsRouter>) {
  return mount(RouterView, {
    global: { plugins: [createAppI18n(['en'], null), router] },
    attachTo: document.body,
  })
}

describe('SettingsView', () => {
  it('renders an open modal dialog with navigation, title binding, version, and returns to the prior route on close', async () => {
    stubMatchMedia(true)
    const router = createSettingsRouter()
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/general')

    const wrapper = mountSettings(router)
    await flushPromises()

    const dialog = wrapper.get('dialog.window')
    expect(dialog.attributes('open')).toBeDefined()
    expect(dialog.attributes('aria-modal')).toBe('true')
    const heading = wrapper.get('h1.desktop-title')
    expect(dialog.attributes('aria-labelledby')).toBe(heading.attributes('id'))
    expect(heading.attributes('id')).toBeTruthy()

    expect(wrapper.findAll('h1')).toHaveLength(1)
    expect(wrapper.findAll('main')).toHaveLength(1)
    expect(wrapper.find('nav.sidebar').exists()).toBe(false)

    const nav = wrapper.get('nav')
    expect(nav.attributes('aria-label')).toBe('Settings sections')
    expect(nav.text()).toContain('Personal')
    expect(nav.text()).toContain(`Tuolino ${APP_VERSION}`)

    const links = nav.findAll('a')
    expect(links.map((l) => [l.text(), l.attributes('aria-current')])).toEqual([
      ['General', 'page'],
      ['Account', undefined],
    ])

    expect(heading.text()).toBe('General')
    expect(wrapper.get('.desktop-sub').text()).toBe('How the app looks and speaks to you.')
    expect(wrapper.get('[data-test="general-body"]').text()).toBe('general')

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
  })

  it('closes on Escape and backdrop click, but stays open when clicking inside the frame', async () => {
    stubMatchMedia(true)
    const router = createSettingsRouter()
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/general')

    const wrapper = mountSettings(router)
    await flushPromises()

    await wrapper.get('.frame').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('settings-general')

    const cancelEvent = new Event('cancel', { cancelable: true })
    wrapper.get('dialog.window').element.dispatchEvent(cancelEvent)
    expect(cancelEvent.defaultPrevented).toBe(true)
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')

    await router.push('/settings/general')
    await flushPromises()
    await wrapper.get('dialog.window').trigger('pointerdown')
    await wrapper.get('dialog.window').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
  })

  it('stays open when a press starts inside the window and the click ends on the backdrop', async () => {
    stubMatchMedia(true)
    const router = createSettingsRouter()
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/general')

    const wrapper = mountSettings(router)
    await flushPromises()

    // Selecting text in a field: pointerdown inside, click lands on the dialog.
    await wrapper.get('.frame').trigger('pointerdown')
    await wrapper.get('dialog.window').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('settings-general')

    // A click without any pointerdown on the backdrop does not close either, and a
    // press on the backdrop only counts for the click that follows it.
    await wrapper.get('dialog.window').trigger('pointerdown')
    await wrapper.get('dialog.window').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
  })

  it('follows the browser closing the dialog without cancel (Escape without user activation)', async () => {
    stubMatchMedia(true)
    const router = createSettingsRouter()
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/general')

    const wrapper = mountSettings(router)
    await flushPromises()

    ;(wrapper.get('dialog.window').element as HTMLDialogElement).close()
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
  })

  it('does not navigate again when the route closes the dialog itself', async () => {
    const media = stubMatchMedia(true)
    const router = createSettingsRouter()
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/general')
    const replaceSpy = vi.spyOn(router, 'replace')
    const backSpy = vi.spyOn(router, 'back')

    const wrapper = mountSettings(router)
    await flushPromises()

    // Unmount through the route: close() fires `close`, which must be ignored.
    await router.push('/')
    await flushPromises()
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(backSpy).not.toHaveBeenCalled()
    expect(replaceSpy).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('home')

    // Resizing to phone removes the dialog; that close must not leave settings.
    await router.push('/settings/general')
    await flushPromises()
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    media.change(false)
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('settings-general')
    expect(backSpy).not.toHaveBeenCalled()
  })

  it('restores focus to the previously focused element when the desktop dialog unmounts', async () => {
    stubMatchMedia(true)
    const trigger = document.createElement('button')
    document.body.appendChild(trigger)
    trigger.focus()
    expect(document.activeElement).toBe(trigger)

    const router = createSettingsRouter()
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/general')

    const wrapper = mountSettings(router)
    await flushPromises()

    const closeBtn = wrapper.get('.close-btn').element as HTMLButtonElement
    closeBtn.focus()
    expect(document.activeElement).toBe(closeBtn)

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    expect(document.activeElement).toBe(trigger)

    trigger.remove()
  })

  it('keeps settings open when a nested BaseDialog handles cancel or backdrop click', async () => {
    stubMatchMedia(true)
    const router = createSettingsRouter()
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/account')

    const wrapper = mountSettings(router)
    await flushPromises()

    await wrapper.get('[data-test="open-nested"]').trigger('click')
    await flushPromises()

    const dialogs = wrapper.findAll('dialog')
    expect(dialogs).toHaveLength(2)
    const outer = dialogs[0]!
    const inner = dialogs[1]!
    expect(outer.attributes('open')).toBeDefined()
    expect(inner.attributes('open')).toBeDefined()

    // In the browser, Escape fires cancel on the topmost dialog and then calls close().
    const innerCancel = new Event('cancel', { cancelable: true })
    inner.element.dispatchEvent(innerCancel)
    expect(innerCancel.defaultPrevented).toBe(false)
    ;(inner.element as HTMLDialogElement).close()
    await flushPromises()

    expect(inner.attributes('open')).toBeUndefined()
    expect(outer.attributes('open')).toBeDefined()
    expect(router.currentRoute.value.name).toBe('settings-account')

    // Re-open nested dialog and close via its backdrop click.
    await wrapper.get('[data-test="open-nested"]').trigger('click')
    await flushPromises()
    await inner.trigger('pointerdown')
    await inner.trigger('click')
    await flushPromises()

    expect(inner.attributes('open')).toBeUndefined()
    expect(outer.attributes('open')).toBeDefined()
    expect(router.currentRoute.value.name).toBe('settings-account')
  })

  it('goes home on close when opened directly without leaving a history entry to return to', async () => {
    stubMatchMedia(true)
    window.history.replaceState(null, '', '/settings/account')
    const router = createSettingsRouter(
      (() => {
        const history = createWebHistory()
        histories.push(history)
        return history
      })(),
    )
    await router.push('/settings/account')

    const wrapper = mountSettings(router)
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Account')
    expect(wrapper.get('.desktop-sub').text()).toBe('Your profile and account on Tuolino.')

    const lengthBefore = window.history.length
    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')
    expect(window.history.length).toBe(lengthBefore)
    expect(window.history.state.back).toBeNull()
  })

  it('closes the desktop dialog via history back so browser back does not reopen settings', async () => {
    stubMatchMedia(true)
    const router = createWebSettingsRouter()
    await router.push('/')
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings/general')

    const wrapper = mountSettings(router)
    await flushPromises()

    const lengthBefore = window.history.length
    await wrapper.get('.close-btn').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    })
    expect(window.history.length).toBe(lengthBefore)

    window.history.back()
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/')
    })
  })

  it('renders the phone layout and navigates back and close without adding history entries', async () => {
    stubMatchMedia(false)
    const router = createWebSettingsRouter()
    await router.push('/')
    await router.push('/groups/g1/lists/l1')
    await router.push('/settings')

    const wrapper = mountSettings(router)
    await flushPromises()

    expect(wrapper.find('dialog').exists()).toBe(false)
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
    const back = wrapper.get('button.circle-action')
    expect(back.attributes('aria-label')).toBe('Back to settings')

    const lengthBeforeBack = window.history.length
    await back.trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.name).toBe('settings')
    })
    expect(window.history.length).toBe(lengthBeforeBack)

    const lengthBeforeClose = window.history.length
    await wrapper.get('button.circle-action').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    })
    expect(window.history.length).toBe(lengthBeforeClose)

    window.history.back()
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/')
    })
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
