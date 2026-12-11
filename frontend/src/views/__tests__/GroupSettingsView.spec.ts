import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { createMemoryHistory, createRouter } from 'vue-router'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import type { GroupInvitesService } from '@/services/api/groupInvites'
import type { GroupsService } from '@/services/api/groups'
import type { ListsService } from '@/services/api/lists'
import { useAuthStore } from '@/stores/auth'
import { makeGroup, makeMember, makeUser } from '@/test/fixtures'
import type { Group, GroupMember, Role } from '@/types/api'

import GroupSettingsView from '../GroupSettingsView.vue'

const service = vi.hoisted(() => ({
  list: vi.fn<GroupsService['list']>(),
  create: vi.fn<GroupsService['create']>(),
  rename: vi.fn<GroupsService['rename']>(),
  remove: vi.fn<GroupsService['remove']>(),
  removeMember: vi.fn<GroupsService['removeMember']>(),
  setMemberRole: vi.fn<GroupsService['setMemberRole']>(),
}))

const invitesService = vi.hoisted(() => ({
  list: vi.fn<GroupInvitesService['list']>(),
  create: vi.fn<GroupInvitesService['create']>(),
  revoke: vi.fn<GroupInvitesService['revoke']>(),
}))

// The danger zone counts the lists of the household it would delete.
const listsService = vi.hoisted(() => ({
  list: vi.fn<ListsService['list']>(),
  create: vi.fn<ListsService['create']>(),
  update: vi.fn<ListsService['update']>(),
  setArchived: vi.fn<ListsService['setArchived']>(),
  remove: vi.fn<ListsService['remove']>(),
}))

vi.mock('@/stores/lists', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/lists')>()
  return { ...original, useListsStore: original.defineListsStore(listsService, () => 'user-1') }
})

vi.mock('@/stores/groupInvites', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/groupInvites')>()
  return {
    ...original,
    useGroupInvitesStore: original.defineGroupInvitesStore(invitesService, () => 'user-1'),
  }
})
// A signed-in user would start the real live socket and outbox; the chip stays hidden.
vi.mock('@/stores/sync', () => ({ useSyncStore: () => ({ indicator: 'hidden' }) }))
vi.mock('@/stores/items', () => ({ useItemsStore: () => ({ pendingCount: 0 }) }))
vi.mock('@/stores/groups', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/groups')>()
  return { ...original, useGroupsStore: original.defineGroupsStore(service, () => 'user-1') }
})

function member(userId: string, displayName: string, role: Role): GroupMember {
  return makeMember({ userId, displayName, role })
}

// The viewer is always "user-1" (Jonas); the other members are given per test.
function group(role: Role, others: GroupMember[] = [], name = 'WG Kaiserstraße'): Group {
  return makeGroup({
    name,
    role,
    members: [member('user-1', 'Jonas', role), ...others],
  })
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  invitesService.list.mockResolvedValue([])
  listsService.list.mockResolvedValue([])
  useAuthStore().user = makeUser({
    id: 'user-1',
    email: 'jonas@example.com',
    displayName: 'Jonas',
    locale: 'en',
  })
})

async function mountView(groupId = 'g1') {
  const router = createRouter({
    history: createMemoryHistory(),
    routes: [
      { path: '/', name: 'home', component: { template: '<p />' } },
      { path: '/groups/:groupId', name: 'group', component: { template: '<p />' } },
      { path: '/groups/:groupId/settings', name: 'group-settings', component: {} },
    ],
  })
  await router.push(`/groups/${groupId}/settings`)
  const wrapper = mount(GroupSettingsView, {
    props: { groupId },
    global: { plugins: [createAppI18n(['en'], null), router] },
    attachTo: document.body,
  })
  await flushPromises()
  return { wrapper, router }
}

describe('GroupSettingsView', () => {
  it('loads the households when it is opened directly and shows the name', async () => {
    service.list.mockResolvedValue([group('owner')])

    const { wrapper } = await mountView()

    expect(service.list).toHaveBeenCalledTimes(1)
    expect(wrapper.get('h1').text()).toBe('Manage household')
    expect(wrapper.get('.name').text()).toBe('WG Kaiserstraße')
  })

  it('puts name and members in the first column, invites and danger zone in the second', async () => {
    service.list.mockResolvedValue([group('owner')])

    const { wrapper } = await mountView()

    const [first, second] = wrapper.findAll('.columns > .column')
    expect(first!.find('.name-card').exists()).toBe(true)
    expect(first!.find('.members-card').exists()).toBe(true)
    expect(second!.find('.invites').exists()).toBe(true)
    expect(second!.find('.danger').exists()).toBe(true)
  })

  it('shows a spinner while loading', async () => {
    service.list.mockReturnValue(new Promise(() => undefined))

    const { wrapper } = await mountView()

    expect(wrapper.get('[role="status"]').text()).toBe('Loading household …')
  })

  it('says so and offers a retry when the households cannot be loaded', async () => {
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const { wrapper } = await mountView()

    expect(wrapper.get('[role="alert"]').text()).toContain('The household could not be loaded.')
    expect(wrapper.get('[role="alert"]').text()).toContain('The server cannot be reached.')

    service.list.mockResolvedValueOnce([group('member')])
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(wrapper.get('.name').text()).toBe('WG Kaiserstraße')
  })

  it('says that the household is not found when it is not among the loaded ones', async () => {
    service.list.mockResolvedValue([group('owner')])

    const { wrapper, router } = await mountView('other')

    expect(wrapper.get('h2').text()).toBe('Household not found')
    await wrapper.get('main button').trigger('click')
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')
  })

  it.each([
    ['owner', true],
    ['admin', true],
    ['member', false],
  ] as const)('%s may rename: %s', async (role, mayRename) => {
    service.list.mockResolvedValue([group(role)])

    const { wrapper } = await mountView()

    const rename = wrapper.findAll('main button').find((b) => b.text() === 'Rename')
    expect(rename !== undefined).toBe(mayRename)
  })

  it('renames the household and shows the new name', async () => {
    service.list.mockResolvedValue([group('owner')])
    service.rename.mockResolvedValue(group('owner', [], 'WG Süd'))
    const { wrapper } = await mountView()

    await wrapper
      .findAll('main button')
      .find((b) => b.text() === 'Rename')!
      .trigger('click')
    await wrapper.get('dialog input').setValue('WG Süd')
    await wrapper.get('dialog form').trigger('submit')
    await flushPromises()

    expect(service.rename).toHaveBeenCalledWith('g1', 'WG Süd')
    expect(wrapper.get('.name').text()).toBe('WG Süd')
  })

  it('lists the members, owner first, and marks the signed-in user', async () => {
    service.list.mockResolvedValue([
      group('admin', [member('u-mehmet', 'Mehmet', 'member'), member('u-lena', 'Lena', 'owner')]),
    ])

    const { wrapper } = await mountView()

    const count = wrapper.get('.members-card .count')
    expect(count.text()).toBe('3')
    expect(count.attributes('aria-label')).toBe('3 members')
    expect(wrapper.findAll('.member .name').map((e) => e.text())).toEqual([
      'Lena',
      'Jonas (You)',
      'Mehmet',
    ])
  })

  it.each([
    ['owner', ['Actions for Anna', 'Actions for Mehmet']],
    ['admin', ['Actions for Mehmet']],
    ['member', []],
  ] as const)('a %s can open the actions of: %j', async (role, labels) => {
    // Lena is the owner; for an owner viewer she is replaced by Anna, an admin.
    const others = [member('u-mehmet', 'Mehmet', 'member')]
    others.unshift(
      role === 'owner' ? member('u-anna', 'Anna', 'admin') : member('u-lena', 'Lena', 'owner'),
    )
    service.list.mockResolvedValue([group(role, others)])

    const { wrapper } = await mountView()

    expect(wrapper.findAll('.member button').map((b) => b.attributes('aria-label'))).toEqual(labels)
  })

  it('makes a member admin from the actions dialog', async () => {
    service.list.mockResolvedValue([group('owner', [member('u-mehmet', 'Mehmet', 'member')])])
    service.setMemberRole.mockResolvedValue(undefined)
    const { wrapper } = await mountView()

    await wrapper.get('.member button').trigger('click')
    await wrapper.findAll('dialog .action')[0]!.trigger('click')
    await flushPromises()

    expect(service.setMemberRole).toHaveBeenCalledWith('g1', 'u-mehmet', 'admin')
    expect(wrapper.findAll('.member .role').map((e) => e.text())).toEqual(['Founder', 'Admin'])
    expect(wrapper.find('dialog .action').exists()).toBe(false)
  })

  it('drops a removed member from the list', async () => {
    service.list.mockResolvedValue([
      group('admin', [member('u-lena', 'Lena', 'owner'), member('u-mehmet', 'Mehmet', 'member')]),
    ])
    service.removeMember.mockResolvedValue(undefined)
    const { wrapper } = await mountView()

    await wrapper.get('.member button').trigger('click')
    await wrapper.get('dialog .action').trigger('click')
    await wrapper.get('dialog .remove').trigger('click')
    await flushPromises()

    expect(service.removeMember).toHaveBeenCalledWith('g1', 'u-mehmet')
    expect(wrapper.findAll('.member .name').map((e) => e.text())).toEqual(['Lena', 'Jonas (You)'])
    expect(wrapper.find('dialog .action').exists()).toBe(false)
  })

  it.each([
    ['owner', 'Delete household'],
    ['admin', 'Leave household'],
    ['member', 'Leave household'],
  ] as const)('a %s sees "%s"', async (role, title) => {
    service.list.mockResolvedValue([group(role)])

    const { wrapper } = await mountView()

    expect(wrapper.get('.card--danger h2').text()).toBe(title)
  })

  it.each([
    ['owner', true],
    ['admin', true],
    ['member', false],
  ] as const)('a %s sees the invite link section: %s', async (role, sees) => {
    service.list.mockResolvedValue([group(role)])

    const { wrapper } = await mountView()

    expect(wrapper.find('.invites').exists()).toBe(sees)
    expect(invitesService.list).toHaveBeenCalledTimes(sees ? 1 : 0)
  })

  it('goes back to the household', async () => {
    service.list.mockResolvedValue([group('owner')])
    const { wrapper, router } = await mountView()

    await wrapper.get('button[aria-label="Back to the household"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('group')
    expect(router.currentRoute.value.params.groupId).toBe('g1')
  })

  it('goes to the start page when the household disappears', async () => {
    service.list.mockResolvedValue([group('member')])
    const { router } = await mountView()
    service.list.mockResolvedValue([])

    const { useGroupsStore } = await import('@/stores/groups')
    await useGroupsStore().load()
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
  })

  it('stays on a household it does not know and shows "not found"', async () => {
    service.list.mockResolvedValue([group('member')])

    const { wrapper, router } = await mountView('unknown')

    expect(router.currentRoute.value.name).toBe('group-settings')
    expect(wrapper.text()).toContain('not found')
  })

  it('shows an offline card, disables management actions and reloads open links when back online', async () => {
    const { useGroupsStore } = await import('@/stores/groups')
    service.list.mockResolvedValue([group('owner', [member('u-mehmet', 'Mehmet', 'member')])])
    await useGroupsStore().load()

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { wrapper } = await mountView()

    expect(wrapper.get('.offline-notice--card').text()).toContain(
      'You can view these details, but changes and invites require an internet connection.',
    )
    expect(wrapper.get('.name').text()).toBe('WG Kaiserstraße')
    expect(wrapper.findAll('.member .name').map((e) => e.text())).toEqual(['Jonas (You)', 'Mehmet'])
    expect(wrapper.get('button.rename').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.member button.act').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.invites button.create').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.danger button.open').attributes('disabled')).toBeDefined()
    expect(wrapper.find('.invites [role="alert"]').exists()).toBe(false)
    expect(wrapper.get('.invites .list [role="status"]').text()).toBe(
      'Open links are only visible with an internet connection.',
    )
    expect(invitesService.list).not.toHaveBeenCalled()

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(wrapper.find('.offline-notice--card').exists()).toBe(false)
    expect(wrapper.get('button.rename').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('.member button.act').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('.invites button.create').attributes('disabled')).toBeUndefined()
    expect(wrapper.get('.danger button.open').attributes('disabled')).toBeUndefined()
    expect(invitesService.list).toHaveBeenCalledWith('g1')
  })

  it('reloads the household automatically when back online after a failed load', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const { wrapper } = await mountView()
    expect(wrapper.find('[role="alert"]').exists()).toBe(true)

    service.list.mockResolvedValueOnce([group('member')])
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(wrapper.get('.name').text()).toBe('WG Kaiserstraße')
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})
