import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, onMounted, onUnmounted, ref, watch } from 'vue'
import { createMemoryHistory, createRouter } from 'vue-router'

import BaseDialog from '@/components/base/BaseDialog.vue'
import SettingsSectionList from '@/components/app-settings/SettingsSectionList.vue'
import AppFrame from '@/components/layout/AppFrame.vue'
import { recipesViewProps } from '@/components/recipes/recipeAreas'
import { SEARCH_ADDRESS_DELAY_MS } from '@/composables/useRecipeArea'
import { createAppI18n } from '@/i18n'
import {
  closeOverlay,
  HOUSEHOLD_BEHIND,
  installOverlayReturn,
  overlayBackground,
  START_BEHIND,
} from '@/router/overlayReturn'
import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import { useAuthStore } from '@/stores/auth'
import { useToastsStore } from '@/stores/toasts'
import { makeGroup, makeList, makeUser } from '@/test/fixtures'
import { createTestRouter, stubMatchMedia } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { ServerMessage } from '@/types/api'
import GroupSettingsView from '@/views/GroupSettingsView.vue'
import ListView from '@/views/ListView.vue'
import RecipesView from '@/views/RecipesView.vue'
import SettingsView from '@/views/SettingsView.vue'
import StartView from '@/views/StartView.vue'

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

const NestedDialogAccount = defineComponent({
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
            component: NestedDialogAccount,
          },
        ],
      },
    ],
  })
  installOverlayReturn(router)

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

// The stored database opened only after the start had failed (#489).
describe('App after a late start', () => {
  // Without a network: only the device answers, once `open`.
  async function mountStart(path: string) {
    const userId = ref<string | null>(null)
    fake = createFakeStores({ userId: () => userId.value })
    const { services, storage, stores } = fake
    const offline = new ApiError(ERROR_CODE_NETWORK)
    services.auth.getMe.mockRejectedValue(offline)
    services.groups.list.mockRejectedValue(offline)
    services.lists.list.mockRejectedValue(offline)
    services.items.list.mockRejectedValue(offline)
    services.suggestions.list.mockRejectedValue(offline)
    services.activity.list.mockRejectedValue(offline)
    watch(
      () => stores.auth.user?.id ?? null,
      (id) => (userId.value = id),
      { flush: 'sync' },
    )
    await stores.auth.load()

    const router = createTestRouter([
      { path: '/', name: 'home', component: StartView },
      {
        path: '/groups/:groupId/lists/:listId',
        name: 'list',
        component: ListView,
        props: true,
      },
      { path: '/groups/:groupId', name: 'group', component: PlainPage },
      { path: '/groups/:groupId/settings', name: 'group-settings', component: PlainPage },
      { path: '/settings', name: 'settings', component: PlainPage },
    ])
    await router.push(path)
    const wrapper = mount(App, {
      global: {
        plugins: [fake.pinia, createAppI18n(['en'], null), router],
        stubs: { AppSidebar: true },
      },
      attachTo: document.body,
    })
    await flushPromises()

    async function openLate() {
      storage.readMe.mockResolvedValue(makeUser({ id: 'u1' }))
      storage.readGroups.mockResolvedValue([makeGroup({ id: 'g1', name: 'Our flat' })])
      storage.readLists.mockResolvedValue([makeList({ id: 'l1', groupId: 'g1', name: 'Weekly' })])
      storage.readItems.mockResolvedValue([])
      for (const [listener] of storage.onOpenedLate.mock.calls) listener()
      await flushPromises()
    }
    return { wrapper, openLate }
  }

  it('shows the stored households by itself', async () => {
    const { wrapper, openLate } = await mountStart('/')
    expect(wrapper.text()).toContain('Nochmal versuchen')

    await openLate()

    expect(wrapper.text()).toContain('Our flat')
    expect(wrapper.text()).not.toContain('Nochmal versuchen')
  })

  it('shows the stored list by itself', async () => {
    const { wrapper, openLate } = await mountStart('/groups/g1/lists/l1')
    expect(wrapper.text()).not.toContain('Weekly')

    await openLate()

    expect(wrapper.get('main h1').text()).toBe('Weekly')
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

  it('closes the window on browser back and keeps the same background instance', async () => {
    const { listPage, router, mountOverlayApp } = setupOverlayApp(true)
    await router.push('/groups/g1/lists/l1')

    const wrapper = mountOverlayApp()
    await flushPromises()

    await router.push('/settings/general')
    await flushPromises()
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    expect(overlayBackground(router).value?.fullPath).toBe('/groups/g1/lists/l1')

    router.back() // what the browser back button does
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(wrapper.find('[data-test="list-page"]').exists()).toBe(true)
    expect(overlayBackground(router).value).toBeNull()
    expect(listPage.mounts).toBe(1)
    expect(listPage.unmounts).toBe(0)
  })
})

describe('App settings overlay with a page that leaves by itself', () => {
  const USER = 'user-1'
  const OTHER = 'user-2'

  // The real ListView behind the window, fed by fake services, as in the app.
  async function openSettingsOverArea(
    path: string,
    lists = [makeList({ id: 'l1', name: 'Supermarkt' }), makeList({ id: 'l2', name: 'Baumarkt' })],
  ) {
    fake = createFakeStores({ userId: USER, autoOutbox: true })
    fake.services.groups.list.mockResolvedValue([
      makeGroup({ id: 'g1', name: 'WG', role: 'member', members: [] }),
    ])
    fake.services.lists.list.mockResolvedValue(lists)
    fake.services.items.list.mockResolvedValue([])
    localStorage.clear()
    stubMatchMedia(true)

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/',
          name: 'home',
          component: { template: '<p data-test="home-page">home</p>' },
        },
        { path: '/groups/:groupId', name: 'group', component: ListView, props: true },
        { path: '/groups/:groupId/lists/:listId', name: 'list', component: ListView, props: true },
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
              component: { template: '<p data-test="account-body">account</p>' },
            },
          ],
        },
      ],
    })
    installOverlayReturn(router)
    await router.push('/')
    await router.push(path)

    const wrapper = mount(App, {
      global: { plugins: [fake.pinia, createAppI18n(['en'], null), router] },
      attachTo: document.body,
    })
    await flushPromises()

    await router.push('/settings/account')
    await flushPromises()
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    return { wrapper, router }
  }

  const listDeleted = (listId: string): ServerMessage => ({
    type: 'listDeleted',
    payload: { groupId: 'g1', listId, actorId: OTHER },
  })

  it('keeps the window open when another member deletes the list behind it, and closes onto the next list', async () => {
    const { wrapper, router } = await openSettingsOverArea('/groups/g1/lists/l1')
    const listViewBefore = wrapper.findComponent(ListView).vm.$.uid

    fake.events.emit(listDeleted('l1'))
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('settings-account')
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    expect(overlayBackground(router).value?.fullPath).toBe('/groups/g1/lists/l2')
    expect(wrapper.findComponent(ListView).vm.$.uid).toBe(listViewBefore)
    expect(wrapper.get('.page h1').text()).toBe('Baumarkt')

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l2')
    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(wrapper.findComponent(ListView).vm.$.uid).toBe(listViewBefore)
  })

  it('keeps the window open when the household behind it goes away, and closes onto the start page', async () => {
    const { wrapper, router } = await openSettingsOverArea('/groups/g1/lists/l1')

    fake.events.emit({
      type: 'groupRemoved',
      payload: { groupId: 'g1', reason: 'removed', actorId: OTHER },
    })
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('settings-account')
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    expect(overlayBackground(router).value?.name).toBe('home')
    expect(wrapper.find('[data-test="home-page"]').exists()).toBe(true)

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/')
    expect(wrapper.find('dialog.window').exists()).toBe(false)
  })

  it('opens a list that appears behind the window by itself, without leaving settings', async () => {
    const { wrapper, router } = await openSettingsOverArea('/groups/g1', [])
    expect(overlayBackground(router).value?.fullPath).toBe('/groups/g1')

    // Another member creates the first list: the household page opens it.
    fake.events.emit({
      type: 'listChanged',
      payload: { list: makeList({ id: 'l9', name: 'Neu' }), actorId: OTHER },
    })
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('settings-account')
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    expect(overlayBackground(router).value?.fullPath).toBe('/groups/g1/lists/l9')

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l9')
  })
})

describe('App settings overlay over a framed page', () => {
  // The real AppFrame and AppSidebar behind the desktop window: the sidebar
  // keeps marking the page behind it, not the settings route.
  async function openSettingsOver(path: string) {
    fake.services.auth.getMe.mockResolvedValue(
      makeUser({ locale: 'en', features: { recipes: true } }),
    )
    await useAuthStore().load()
    stubMatchMedia(true)

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        { path: '/', name: 'home', component: framePage() },
        {
          path: '/recipes',
          name: 'recipes',
          component: defineComponent({
            setup: () => () => h(AppFrame, { section: 'recipes' }, () => h('p', 'Recipes')),
          }),
        },
        { path: '/groups/:groupId', name: 'group', component: PlainPage },
        {
          path: '/settings',
          component: SettingsView,
          meta: { overlay: START_BEHIND },
          children: [
            { path: '', name: 'settings', component: PlainPage },
            { path: 'general', name: 'settings-general', component: PlainPage },
            { path: 'account', name: 'settings-account', component: PlainPage },
          ],
        },
      ],
    })
    installOverlayReturn(router)
    await router.push(path)

    const wrapper = mount(App, {
      global: {
        plugins: [fake.pinia, createAppI18n(['en'], null), router],
        stubs: { CreateGroupDialog: true },
      },
      attachTo: document.body,
    })
    await flushPromises()
    await router.push('/settings/general')
    await flushPromises()
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    return wrapper
  }

  const currentEntries = (wrapper: Awaited<ReturnType<typeof openSettingsOver>>) =>
    wrapper.findAll('nav .entry[aria-current="page"]').map((e) => e.text())

  it('keeps start current behind the window over the start page', async () => {
    const wrapper = await openSettingsOver('/')

    expect(currentEntries(wrapper)).toEqual(['Start'])
  })

  it('keeps recipes current behind the window over the recipes', async () => {
    const wrapper = await openSettingsOver('/recipes')

    expect(currentEntries(wrapper)).toEqual(['Recipes'])
  })
})

describe('App settings overlay over the recipes area', () => {
  // The real RecipesView behind the desktop window, wired as in the app: it
  // gets area and search from its route, not from the window's route.
  async function openRecipes(path: string) {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    fake = createFakeStores({ userId: 'u1' })
    fake.services.auth.getMe.mockResolvedValue(
      makeUser({ id: 'u1', locale: 'en', features: { recipes: true } }),
    )
    fake.services.groups.list.mockResolvedValue([])
    fake.services.recipes.collection.mockResolvedValue([])
    fake.services.recipes.getMany.mockResolvedValue([])
    await useAuthStore().load()
    stubMatchMedia(true)

    const router = createTestRouter([
      { path: '/recipes', name: 'recipes', component: RecipesView, props: recipesViewProps },
      ...createTestRouter().options.routes.filter((r) => r.name !== 'recipes'),
    ])
    installOverlayReturn(router)
    await router.push(path)
    const wrapper = mount(App, {
      global: {
        plugins: [fake.pinia, createAppI18n(['en'], null), router],
        stubs: { CreateGroupDialog: true },
      },
      attachTo: document.body,
    })
    await flushPromises()
    return { router, wrapper }
  }

  it('keeps the area of the address behind the window', async () => {
    const { router, wrapper } = await openRecipes('/recipes?area=saved')
    const shownArea = () => wrapper.get('h1 .title-area').text()
    const current = () => wrapper.get('nav.area-bar a[aria-current="page"]').text()
    expect(shownArea()).toBe('Saved')

    await router.push('/settings/general')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('settings-general')
    expect(overlayBackground(router).value?.fullPath).toBe('/recipes?area=saved')
    expect(shownArea()).toBe('Saved')
    expect(current()).toContain('Saved')
    wrapper.unmount()
  })

  // Typed, and the window opened before the search reached the address.
  it('keeps the search behind the window and takes it to the way back', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    const { router, wrapper } = await openRecipes('/recipes?area=saved')
    await wrapper.get('input[type="search"]').setValue('linsen')

    await router.push('/settings/general')
    await flushPromises()
    vi.advanceTimersByTime(SEARCH_ADDRESS_DELAY_MS)
    await flushPromises()

    // The window stays; the page behind it and the way back have the search.
    expect(router.currentRoute.value.name).toBe('settings-general')
    expect(overlayBackground(router).value?.fullPath).toBe('/recipes?q=linsen&area=saved')
    expect(wrapper.get<HTMLInputElement>('input[type="search"]').element.value).toBe('linsen')

    await closeOverlay(router)
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/recipes?q=linsen&area=saved')
    wrapper.unmount()
    vi.useRealTimers()
  })
})

describe('App manage household window', () => {
  const USER = 'user-1'
  const OTHER = 'user-2'

  // The real ListView behind the real manage window, fed by fake services.
  async function openApp(paths: string[], role: 'member' | 'owner' = 'member') {
    fake = createFakeStores({ userId: USER, autoOutbox: true })
    fake.services.groups.list.mockResolvedValue([
      makeGroup({ id: 'g1', name: 'WG', role, members: [] }),
    ])
    fake.services.groups.removeMember.mockResolvedValue(undefined)
    fake.services.groups.remove.mockResolvedValue(undefined)
    fake.services.groupInvites.list.mockResolvedValue([])
    fake.services.lists.list.mockResolvedValue([
      makeList({ id: 'l1', name: 'Supermarkt' }),
      makeList({ id: 'l2', name: 'Baumarkt' }),
    ])
    fake.services.items.list.mockResolvedValue([])
    localStorage.clear()
    const media = stubMatchMedia(true)

    const router = createRouter({
      history: createMemoryHistory(),
      routes: [
        {
          path: '/',
          name: 'home',
          component: { template: '<p data-test="home-page">home</p>' },
        },
        { path: '/groups/:groupId', name: 'group', component: ListView, props: true },
        { path: '/groups/:groupId/lists/:listId', name: 'list', component: ListView, props: true },
        {
          path: '/groups/:groupId/settings',
          name: 'group-settings',
          component: GroupSettingsView,
          props: true,
          meta: { overlay: HOUSEHOLD_BEHIND },
        },
      ],
    })
    installOverlayReturn(router)
    for (const path of paths) await router.push(path)

    const wrapper = mount(App, {
      global: { plugins: [fake.pinia, createAppI18n(['en'], null), router] },
      attachTo: document.body,
    })
    await flushPromises()
    return { wrapper, router, media }
  }

  const manage = () => '/groups/g1/settings'

  it('opens over the list, keeps it mounted and closes back onto it', async () => {
    const { wrapper, router } = await openApp(['/', '/groups/g1/lists/l1'])
    const listView = wrapper.findComponent(ListView).vm.$.uid

    await router.push(manage())
    await flushPromises()

    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    expect(wrapper.get('dialog.window h1').text()).toBe('Haushalt verwalten')
    expect(wrapper.get('dialog.window .desktop-sub').text()).toBe('WG')
    expect(wrapper.findComponent(ListView).vm.$.uid).toBe(listView)
    expect(wrapper.get('.page h1').text()).toBe('Supermarkt')

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(wrapper.findComponent(ListView).vm.$.uid).toBe(listView)
  })

  it('closes on browser back onto the same list instance', async () => {
    const { wrapper, router } = await openApp(['/', '/groups/g1/lists/l1', manage()])
    const listView = wrapper.findComponent(ListView).vm.$.uid

    router.back()
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(wrapper.findComponent(ListView).vm.$.uid).toBe(listView)
  })

  it('shows the list of the household behind it on a direct link and closes onto it', async () => {
    const { wrapper, router } = await openApp([manage()])

    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    // The household opens its first list behind the window by itself.
    expect(overlayBackground(router).value?.fullPath).toBe('/groups/g1/lists/l1')
    expect(wrapper.get('.page h1').text()).toBe('Supermarkt')
    expect(router.currentRoute.value.name).toBe('group-settings')

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    expect(wrapper.find('dialog.window').exists()).toBe(false)
  })

  it('turns into the page on a resize to the phone and back into the window', async () => {
    const { wrapper, media } = await openApp(['/', '/groups/g1/lists/l1', manage()])

    media.change(false)
    await flushPromises()

    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(wrapper.findComponent(ListView).exists()).toBe(false)
    expect(wrapper.find('.bar h1').text()).toBe('Haushalt verwalten')

    media.change(true)
    await flushPromises()

    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    expect(wrapper.findComponent(ListView).exists()).toBe(true)
  })

  it('closes onto the start page with one toast when the user is removed', async () => {
    const { wrapper, router } = await openApp(['/', '/groups/g1/lists/l1', manage()])

    fake.events.emit({
      type: 'groupRemoved',
      payload: { groupId: 'g1', reason: 'removed', actorId: OTHER },
    })
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/')
    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(wrapper.find('[data-test="home-page"]').exists()).toBe(true)
    expect(wrapper.findAll('.toast .text').map((toast) => toast.text())).toEqual([
      'Du wurdest aus ‚WG‘ entfernt',
    ])
  })

  // Both the list behind (retarget) and the window (close) react to the
  // household going; the user did it, so no toast.
  it.each([
    ['leaves', 'member'],
    ['deletes the household', 'owner'],
  ] as const)(
    'closes onto the start page without a toast when the user %s (%s)',
    async (_, role) => {
      const { wrapper, router } = await openApp(['/', '/groups/g1/lists/l1', manage()], role)

      await wrapper.get('dialog.window .danger button.open').trigger('click')
      await wrapper.get('dialog .confirm').trigger('click')
      await flushPromises()

      expect(router.currentRoute.value.fullPath).toBe('/')
      expect(wrapper.find('dialog.window').exists()).toBe(false)
      expect(wrapper.findComponent(ListView).exists()).toBe(false)
      expect(wrapper.find('[data-test="home-page"]').exists()).toBe(true)
      expect(wrapper.findAll('.toast').length).toBe(0)
      expect(overlayBackground(router).value).toBeNull()
    },
  )

  it('keeps the household and its list current in the sidebar behind the window', async () => {
    const { wrapper } = await openApp(['/', '/groups/g1/lists/l1', manage()])

    const current = wrapper
      .findAll('nav.sidebar [aria-current]')
      .map((entry) => [
        entry.attributes('aria-current'),
        entry.find('.entry-name, .list-name').text(),
      ])
    expect(current).toEqual([
      ['true', 'WG'],
      ['page', 'Supermarkt'],
    ])
  })
})

describe('App toasts over modal dialogs', () => {
  it('teleports toasts into the open desktop settings dialog without offsets and keeps settings open when closing a toast', async () => {
    const { router, mountOverlayApp } = setupOverlayApp(true)
    await router.push('/groups/g1/lists/l1')

    const wrapper = mountOverlayApp()
    await flushPromises()

    await router.push('/settings/general')
    await flushPromises()

    const dialog = wrapper.get('dialog.window')
    const closeSettingsBtn = wrapper.get('.close-btn').element as HTMLButtonElement
    closeSettingsBtn.focus()
    expect(document.activeElement).toBe(closeSettingsBtn)

    // A rejected preference save triggers an error toast; also check focus stays inside the dialog.
    fake.services.auth.getMe.mockResolvedValueOnce(makeUser({ locale: 'en', theme: 'system' }))
    await fake.stores.auth.load()
    await flushPromises()
    fake.services.auth.updateMe.mockRejectedValueOnce(new ApiError('INVALID_REQUEST', 400))
    fake.stores.preferences.setTheme('light')
    await flushPromises()

    const stack = wrapper.get('.toasts')
    expect(dialog.element.contains(stack.element)).toBe(true)
    expect(stack.classes()).not.toContain('toasts--sidebar')
    expect(stack.classes()).not.toContain('toasts--bottom-bar')
    expect(wrapper.get('.toast .text').text()).toBe(
      'Your setting could not be saved to your profile.',
    )

    useToastsStore().show({
      kind: 'success',
      text: 'Action toast',
      actionLabel: 'Undo',
      focusAction: true,
    })
    await flushPromises()
    expect(document.activeElement).toBe(closeSettingsBtn)

    // Clicking a toast close button (pointerdown + click) only closes the toast, not settings.
    const closeToastBtn = wrapper.findAll('.toasts .close')[0]!
    await closeToastBtn.trigger('pointerdown')
    await closeToastBtn.trigger('click')
    await flushPromises()

    expect(wrapper.findAll('.toast')).toHaveLength(1)
    expect(dialog.attributes('open')).toBeDefined()
    expect(router.currentRoute.value.name).toBe('settings-general')
  })

  it('moves toasts into a nested BaseDialog and unwinds back to SettingsView and App on close', async () => {
    const { router, mountOverlayApp } = setupOverlayApp(true)
    await router.push('/groups/g1/lists/l1')

    const wrapper = mountOverlayApp()
    await flushPromises()

    await router.push('/settings/account')
    await flushPromises()

    useToastsStore().show({ kind: 'info', text: 'Layer toast' })
    await flushPromises()

    const outer = wrapper.get('dialog.window').element
    const stack = wrapper.get('.toasts').element
    expect(stack.parentElement).toBe(outer)
    expect(stack.classList.contains('toasts--modal')).toBe(true)

    await wrapper.get('[data-test="open-nested"]').trigger('click')
    await flushPromises()

    const inner = wrapper.get('dialog.dialog').element
    expect(stack.parentElement).toBe(inner)
    expect(stack.classList.contains('toasts--modal')).toBe(true)
    expect(wrapper.get('.toast .text').text()).toBe('Layer toast')

    await wrapper.get('dialog.dialog .header button').trigger('click')
    await flushPromises()
    expect(stack.parentElement).toBe(outer)
    expect(stack.classList.contains('toasts--modal')).toBe(true)
    expect(wrapper.get('.toast .text').text()).toBe('Layer toast')

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(wrapper.element.contains(stack)).toBe(true)
    expect(stack.classList.contains('toasts--modal')).toBe(false)
    expect(wrapper.get('.toast .text').text()).toBe('Layer toast')
  })

  it('keeps toasts mounted when resizing from desktop settings to phone', async () => {
    const { media, router, mountOverlayApp } = setupOverlayApp(true)
    await router.push('/settings/general')

    const wrapper = mountOverlayApp()
    await flushPromises()

    useToastsStore().show({ kind: 'info', text: 'Survives resize' })
    await flushPromises()

    const outer = wrapper.get('dialog.window').element
    expect(outer.contains(wrapper.get('.toasts').element)).toBe(true)

    media.change(false)
    await flushPromises()

    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(wrapper.find('.phone-shell').exists()).toBe(true)
    expect(wrapper.find('.toasts').exists()).toBe(true)
    expect(wrapper.get('.toasts').classes()).not.toContain('toasts--modal')
    expect(wrapper.get('.toast .text').text()).toBe('Survives resize')
  })

  it('teleports toasts with toasts--modal into a phone BaseDialog and restores layout classes on close', async () => {
    const { router, mountOverlayApp } = setupOverlayApp(false)
    await router.push('/settings/account')

    const wrapper = mountOverlayApp()
    await flushPromises()

    useToastsStore().show({ kind: 'info', text: 'Phone toast' })
    await flushPromises()

    const stack = wrapper.get('.toasts').element
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(stack.classList.contains('toasts--modal')).toBe(false)

    await wrapper.get('[data-test="open-nested"]').trigger('click')
    await flushPromises()

    const sheet = wrapper.get('dialog.dialog').element
    expect(stack.parentElement).toBe(sheet)
    expect(stack.classList.contains('toasts--modal')).toBe(true)
    expect(stack.classList.contains('toasts--sidebar')).toBe(false)
    expect(stack.classList.contains('toasts--bottom-bar')).toBe(false)
    expect(wrapper.get('.toast .text').text()).toBe('Phone toast')

    await wrapper.get('dialog.dialog .header button').trigger('click')
    await flushPromises()

    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(wrapper.element.contains(stack)).toBe(true)
    expect(stack.classList.contains('toasts--modal')).toBe(false)
    expect(wrapper.get('.toast .text').text()).toBe('Phone toast')
  })

  it('drops toasts--bottom-bar and adds toasts--modal while a phone BaseDialog is open over AppFrame', async () => {
    stubMatchMedia(false)
    const ListWithDialog = defineComponent({
      components: { AppFrame, BaseDialog },
      setup() {
        const open = ref(false)
        return { open }
      },
      template: `
        <AppFrame bottom-bar>
          <button type="button" data-test="open-sheet" @click="open = true">Open sheet</button>
          <BaseDialog v-model:open="open" title="Edit item">
            <p>Item form</p>
          </BaseDialog>
        </AppFrame>
      `,
    })

    const router = createTestRouter([
      { path: '/groups/:groupId/lists/:listId', name: 'list', component: ListWithDialog },
    ])
    await router.push('/groups/g1/lists/l1')
    await router.isReady()

    const wrapper = mount(App, {
      global: {
        plugins: [fake.pinia, createAppI18n(['en'], null), router],
        stubs: { AppSidebar: true, CreateGroupDialog: true },
      },
      attachTo: document.body,
    })
    await flushPromises()

    useToastsStore().show({ kind: 'success', text: 'Cleared done items', actionLabel: 'Undo' })
    await flushPromises()

    const stack = wrapper.get('.toasts').element
    expect(stack.classList.contains('toasts--bottom-bar')).toBe(true)
    expect(stack.classList.contains('toasts--modal')).toBe(false)

    await wrapper.get('[data-test="open-sheet"]').trigger('click')
    await flushPromises()

    const sheet = wrapper.get('dialog.dialog').element
    expect(stack.parentElement).toBe(sheet)
    expect(stack.classList.contains('toasts--modal')).toBe(true)
    expect(stack.classList.contains('toasts--sidebar')).toBe(false)
    expect(stack.classList.contains('toasts--bottom-bar')).toBe(false)

    await wrapper.get('dialog.dialog .header button').trigger('click')
    await flushPromises()

    expect(wrapper.element.contains(stack)).toBe(true)
    expect(stack.classList.contains('toasts--modal')).toBe(false)
    expect(stack.classList.contains('toasts--bottom-bar')).toBe(true)
  })
})
