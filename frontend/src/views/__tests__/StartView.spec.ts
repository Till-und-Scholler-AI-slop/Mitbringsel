import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import type { ActivityService } from '@/services/api/activity'
import type { AuthService } from '@/services/api/auth'
import type { GroupsService } from '@/services/api/groups'
import type { ListsService } from '@/services/api/lists'
import { localData } from '@/services/storage/localData'
import { useAuthStore } from '@/stores/auth'
import { useGroupsStore } from '@/stores/groups'
import { useToastsStore } from '@/stores/toasts'
import { makeActivityEntry, makeGroup, makeList, makeMember, makeUser } from '@/test/fixtures'
import type { ActivityEntry, Group, List } from '@/types/api'

import StartView from '../StartView.vue'

const ME = makeUser({
  id: 'user-1',
  displayName: 'Lena Müller',
  locale: 'en',
})

function group(id: string, name: string): Group {
  return makeGroup({
    id,
    name,
    members: [makeMember({ userId: 'user-1', displayName: 'Lena Müller', role: 'owner' })],
  })
}

function list(id: string, groupId: string, name: string, archivedAt: string | null = null): List {
  return makeList({ id, groupId, name, archivedAt })
}

// The view asks the real getters; replacing them hands it stores built
// around fakes, so the whole view -> store chain runs. vi.hoisted makes the
// fakes exist before the (hoisted) vi.mock factories run.
const serverEvents = await vi.hoisted(async () =>
  (await import('@/services/sync/__tests__/fakeServerEvents')).createFakeServerEvents(),
)

// Open items per list id the fake items store knows; a list that is not in it is unknown.
const openItemCounts = vi.hoisted(() => ({}) as Record<string, number>)

const { groupsService, listsService, authService, activityService } = vi.hoisted(() => ({
  activityService: { list: vi.fn<ActivityService['list']>() },
  groupsService: {
    list: vi.fn<GroupsService['list']>(),
    create: vi.fn<GroupsService['create']>(),
    rename: vi.fn<GroupsService['rename']>(),
    remove: vi.fn<GroupsService['remove']>(),
    removeMember: vi.fn<GroupsService['removeMember']>(),
    setMemberRole: vi.fn<GroupsService['setMemberRole']>(),
  },
  listsService: {
    list: vi.fn<ListsService['list']>(),
    create: vi.fn<ListsService['create']>(),
    update: vi.fn<ListsService['update']>(),
    setArchived: vi.fn<ListsService['setArchived']>(),
    remove: vi.fn<ListsService['remove']>(),
  },
  authService: {
    getMe: vi.fn<AuthService['getMe']>(),
    devLogin: vi.fn<AuthService['devLogin']>(),
    logout: vi.fn<AuthService['logout']>(),
  },
}))

// A signed-in user would start the real live socket and outbox; the chip stays hidden.
vi.mock('@/stores/sync', () => ({ useSyncStore: () => ({ indicator: 'hidden' }) }))
vi.mock('@/stores/items', () => ({
  useItemsStore: () => ({
    pendingCount: 0,
    statusOf: (listId: string) => (listId in openItemCounts ? 'ready' : 'idle'),
    itemsOf: () => [],
    openItems: (listId: string) => Array.from({ length: openItemCounts[listId] ?? 0 }),
  }),
}))
vi.mock('@/stores/auth', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/auth')>()
  return { ...original, useAuthStore: original.defineAuthStore(authService, null) }
})
vi.mock('@/stores/groups', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/groups')>()
  return {
    ...original,
    useGroupsStore: original.defineGroupsStore(groupsService, () => 'user-1'),
  }
})

vi.mock('@/stores/activity', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/activity')>()
  return {
    ...original,
    useActivityStore: original.defineActivityStore(activityService, () => 'user-1', serverEvents),
  }
})

vi.mock('@/stores/lists', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/lists')>()
  return { ...original, useListsStore: original.defineListsStore(listsService, () => 'user-1') }
})

function activityEntry(groupId: string): ActivityEntry {
  return makeActivityEntry({
    id: `e-${groupId}`,
    groupId,
    actorId: 'user-2',
    createdAt: new Date().toISOString(),
  })
}

async function mountView() {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<p />' } },
      { path: '/login', name: 'login', component: { template: '<p />' } },
      { path: '/groups/:groupId', name: 'group', component: { template: '<p />' } },
      {
        path: '/groups/:groupId/settings',
        name: 'group-settings',
        component: { template: '<p />' },
      },
      { path: '/groups/:groupId/lists/:listId', name: 'list', component: { template: '<p />' } },
    ],
  })
  await useAuthStore().load()
  const wrapper = mount(StartView, {
    global: { plugins: [createAppI18n(['en'], null), router] },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
}

type Mounted = Awaited<ReturnType<typeof mountView>>['wrapper']
const cardNames = (w: Mounted) => w.findAll('.card .name').map((n) => n.text())

function setOnline(value: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value)
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  serverEvents.clear()
  for (const key of Object.keys(openItemCounts)) delete openItemCounts[key]
  authService.getMe.mockResolvedValue(ME)
  authService.devLogin.mockResolvedValue()
  authService.logout.mockResolvedValue()
  groupsService.list.mockResolvedValue([])
  listsService.list.mockResolvedValue([])
  activityService.list.mockResolvedValue({ entries: [], nextCursor: null })
  setOnline(true)
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('StartView', () => {
  it('greets the user by first name', async () => {
    const { wrapper } = await mountView()

    expect(wrapper.get('h1').text()).toBe('Hello Lena')
  })

  it('shows the groups of the user', async () => {
    groupsService.list.mockResolvedValue([group('g1', 'WG Kaiserstraße'), group('g2', 'Home')])
    const { wrapper } = await mountView()

    expect(cardNames(wrapper)).toEqual(['WG Kaiserstraße', 'Home'])
  })

  it('shows the active lists of each household on its card', async () => {
    groupsService.list.mockResolvedValue([group('g1', 'WG Kaiserstraße'), group('g2', 'Home')])
    listsService.list.mockImplementation(async (groupId) =>
      groupId === 'g1'
        ? [list('l1', 'g1', 'Supermarkt'), list('l2', 'g1', 'Alt', '2026-01-02T10:00:00Z')]
        : [list('l3', 'g2', 'Drogerie')],
    )
    const { wrapper } = await mountView()

    expect(listsService.list).toHaveBeenCalledTimes(2)
    const cards = wrapper.findAll('.card')
    expect(cards.map((c) => c.findAll('.list').map((l) => l.text()))).toEqual([
      ['Supermarkt'],
      ['Drogerie'],
    ])
  })

  it('loads the newest activity of every household once and shows it on the card', async () => {
    groupsService.list.mockResolvedValue([group('g1', 'WG'), group('g2', 'Home')])
    activityService.list.mockImplementation(async (groupId) => ({
      entries: groupId === 'g1' ? [activityEntry('g1')] : [],
      nextCursor: null,
    }))
    const { wrapper } = await mountView()

    expect(activityService.list).toHaveBeenCalledTimes(2)
    const cards = wrapper.findAll('.card')
    expect(cards[0]!.find('.activity .sentence').text()).toBe('Mehmet added Hafermilch')
    expect(cards[1]!.find('.activity').exists()).toBe(false)
  })

  it('loads the activity of a household that arrives later', async () => {
    groupsService.list.mockResolvedValue([group('g1', 'WG')])
    await mountView()
    expect(activityService.list).toHaveBeenCalledTimes(1)

    await useGroupsStore().load()
    await flushPromises()
    expect(activityService.list).toHaveBeenCalledTimes(1)

    groupsService.list.mockResolvedValue([group('g1', 'WG'), group('g2', 'Home')])
    await useGroupsStore().load()
    await flushPromises()

    expect(activityService.list.mock.calls.map((call) => call[0])).toEqual(['g1', 'g2'])
  })

  it('loads the activity of a household created from the start page', async () => {
    groupsService.list.mockResolvedValue([group('g1', 'WG')])
    await mountView()
    groupsService.create.mockResolvedValue(group('g2', 'Home'))

    await useGroupsStore().create('Home')
    await flushPromises()

    expect(activityService.list.mock.calls.map((call) => call[0])).toEqual(['g1', 'g2'])
    expect(listsService.list.mock.calls.map((call) => call[0])).toEqual(['g1', 'g2'])
  })

  it('shows the open items on the list chips and no count while unknown', async () => {
    groupsService.list.mockResolvedValue([group('g1', 'WG')])
    listsService.list.mockResolvedValue([
      list('l1', 'g1', 'Supermarkt'),
      list('l2', 'g1', 'Drogerie'),
      list('l3', 'g1', 'Baumarkt'),
    ])
    openItemCounts.l1 = 8
    openItemCounts.l2 = 0
    const { wrapper } = await mountView()

    expect(wrapper.findAll('.card .list').map((chip) => chip.text())).toEqual([
      'Supermarkt8',
      'Drogerie0',
      'Baumarkt',
    ])
  })

  it('shows an activity that arrives live on the card', async () => {
    groupsService.list.mockResolvedValue([group('g1', 'WG')])
    const { wrapper } = await mountView()
    expect(wrapper.find('.card .activity').exists()).toBe(false)

    serverEvents.emit({ type: 'activityCreated', payload: { entry: activityEntry('g1') } })
    await flushPromises()

    expect(wrapper.get('.card .activity .sentence').text()).toBe('Mehmet added Hafermilch')
  })

  it('shows the activity once the connection is ready again after a failed load', async () => {
    groupsService.list.mockResolvedValue([group('g1', 'WG')])
    activityService.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const { wrapper } = await mountView()
    expect(wrapper.find('.card .activity').exists()).toBe(false)

    activityService.list.mockResolvedValue({ entries: [activityEntry('g1')], nextCursor: null })
    serverEvents.emit({ type: 'ready' })
    await flushPromises()

    expect(wrapper.find('.card .activity').exists()).toBe(true)
  })

  it('keeps the card without an activity row when the activity cannot be loaded', async () => {
    groupsService.list.mockResolvedValue([group('g1', 'WG')])
    activityService.list.mockRejectedValue(new ApiError('NETWORK'))
    const { wrapper } = await mountView()

    expect(cardNames(wrapper)).toEqual(['WG'])
    expect(wrapper.find('.card .activity').exists()).toBe(false)
  })

  it('shows the cards without lists when those cannot be loaded', async () => {
    groupsService.list.mockResolvedValue([group('g1', 'WG Kaiserstraße')])
    listsService.list.mockRejectedValue(new ApiError('NETWORK'))
    const { wrapper } = await mountView()

    expect(cardNames(wrapper)).toEqual(['WG Kaiserstraße'])
    expect(wrapper.find('.card .lists').exists()).toBe(false)
    expect(wrapper.find('.failed').exists()).toBe(false)
  })

  it('offers to found or join another household below the cards', async () => {
    groupsService.list.mockResolvedValue([group('g1', 'WG')])
    const { wrapper } = await mountView()

    const buttons = wrapper.findAll('.create-box button')
    expect(buttons.map((b) => b.text())).toEqual(['Create household', 'Paste invite link'])
    await buttons[1]!.trigger('click')
    expect(wrapper.find('dialog[open]').exists()).toBe(true)
  })

  it('invites to create a household when there is none', async () => {
    const { wrapper } = await mountView()

    expect(wrapper.text()).toContain('No household yet')
  })

  it('opens the create dialog from the button', async () => {
    const { wrapper } = await mountView()

    await wrapper.get('.start-empty .option--create').trigger('click')

    expect(wrapper.get('dialog').attributes('open')).toBeDefined()
  })

  it('shows the translated error with a retry button when loading fails', async () => {
    groupsService.list.mockRejectedValueOnce(new ApiError('DB_UNAVAILABLE', 503))
    const { wrapper } = await mountView()

    const failed = wrapper.get('.failed')
    expect(failed.text()).toContain('The database is currently unavailable.')

    groupsService.list.mockResolvedValue([group('g1', 'WG')])
    await failed.get('button').trigger('click')
    await flushPromises()

    expect(wrapper.find('.failed').exists()).toBe(false)
    expect(cardNames(wrapper)).toHaveLength(1)
  })

  it('explains what works offline and disables founding or joining with households', async () => {
    setOnline(false)
    groupsService.list.mockResolvedValue([group('g1', 'WG Kaiserstraße')])
    const { wrapper } = await mountView()

    const banner = wrapper.get('.offline')
    expect(banner.text()).toContain('Offline')
    expect(banner.text()).toContain(
      'You can still open and edit your households. Changes go out as soon as you are back online.',
    )
    expect(wrapper.get('.card').attributes('href')).toBe('/groups/g1')
    const buttons = wrapper.findAll('.create-box button')
    expect(buttons.map((b) => b.attributes('disabled'))).toEqual(['', ''])
    expect(wrapper.get('.create-box [role="status"]').text()).toContain(
      'Creating or joining a household requires a connection.',
    )

    setOnline(true)
    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(wrapper.find('.offline').exists()).toBe(false)
    expect(wrapper.findAll('.create-box button').map((b) => b.attributes('disabled'))).toEqual([
      undefined,
      undefined,
    ])
  })

  it('uses an empty-state offline text and disables start options when there is no household', async () => {
    setOnline(false)
    const { wrapper } = await mountView()

    expect(wrapper.get('.offline').text()).toContain(
      'Without internet you can’t create or join a household right now.',
    )
    expect(wrapper.get('.start-empty .option--create').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.start-empty .option--join').attributes('disabled')).toBeDefined()
  })

  it('loads again when the connection comes back after a failed load', async () => {
    setOnline(false)
    groupsService.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const { wrapper } = await mountView()
    groupsService.list.mockResolvedValue([group('g1', 'WG')])

    setOnline(true)
    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(cardNames(wrapper)).toHaveLength(1)
  })

  it('logs out and goes to the login page', async () => {
    const { wrapper, router } = await mountView()

    await wrapper.get('.toggle').trigger('click')
    await wrapper.get('.panel button').trigger('click')
    await flushPromises()

    expect(authService.logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('login')
  })

  it('asks before logging out when the outbox has pending changes', async () => {
    vi.spyOn(localData, 'readOutbox').mockResolvedValue([
      { seq: 1, queuedAt: 1, change: { kind: 'remove', itemId: 'i1' } },
    ])
    const { wrapper, router } = await mountView()

    await wrapper.get('.bar .toggle').trigger('click')
    await wrapper.get('.bar .panel button').trigger('click')
    await flushPromises()

    expect(authService.logout).not.toHaveBeenCalled()
    const dialog = wrapper.get('dialog[open]')
    expect(dialog.get('h2').text()).toBe('Sign out?')
    expect(dialog.get('.message-text').text()).toBe(
      '1 change has not reached the server yet. If you sign out now, it will be lost.',
    )

    await dialog.get('.cancel').trigger('click')
    await flushPromises()
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(authService.logout).not.toHaveBeenCalled()

    await wrapper.get('.bar .toggle').trigger('click')
    await wrapper.get('.bar .panel button').trigger('click')
    await flushPromises()
    await wrapper.get('dialog[open] .confirm').trigger('click')
    await flushPromises()

    expect(authService.logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('login')
  })

  it('disables logging out with an offline hint in the header menu when offline', async () => {
    setOnline(false)
    const { wrapper } = await mountView()

    await wrapper.get('.bar .toggle').trigger('click')
    expect(wrapper.get('.bar .panel button').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.bar .panel [role="status"]').text()).toBe(
      'Signing out requires an internet connection so your session actually ends.',
    )
  })

  it('shows a persistent error toast when logging out fails without pending changes', async () => {
    authService.logout.mockRejectedValue(new ApiError('NETWORK'))
    const { wrapper, router } = await mountView()

    await wrapper.get('.bar .toggle').trigger('click')
    await wrapper.get('.bar .panel button').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
    expect(useAuthStore().user?.id).toBe('user-1')
    expect(useToastsStore().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        timed: false,
        text: 'Signing out didn’t work. You are still signed in.',
        detail: 'The server cannot be reached.',
      }),
    ])
  })

  it('keeps the logout confirm dialog open with an error when confirming fails', async () => {
    vi.spyOn(localData, 'readOutbox').mockResolvedValue([
      { seq: 1, queuedAt: 1, change: { kind: 'remove', itemId: 'i1' } },
    ])
    authService.logout.mockRejectedValue(new ApiError('NETWORK'))
    const { wrapper, router } = await mountView()

    await wrapper.get('.bar .toggle').trigger('click')
    await wrapper.get('.bar .panel button').trigger('click')
    await flushPromises()
    await wrapper.get('dialog[open] .confirm').trigger('click')
    await flushPromises()

    expect(wrapper.get('dialog[open] [role="alert"]').text()).toContain(
      'The server cannot be reached.',
    )
    expect(useAuthStore().user?.id).toBe('user-1')
    expect(router.currentRoute.value.name).toBe('home')
  })
})
