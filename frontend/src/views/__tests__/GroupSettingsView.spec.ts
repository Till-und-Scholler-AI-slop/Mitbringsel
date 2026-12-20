import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import {
  createMemoryHistory,
  createWebHistory,
  RouterView,
  type Router,
  type RouterHistory,
} from 'vue-router'

import { createAppI18n } from '@/i18n'
import { HOUSEHOLD_BEHIND, installOverlayReturn } from '@/router/overlayReturn'
import { ApiError } from '@/services/api/client'
import { useAuthStore } from '@/stores/auth'
import { makeGroup, makeMember, makeUser } from '@/test/fixtures'
import { useToastsStore } from '@/stores/toasts'
import { createTestRouter, stubMatchMedia } from '@/test/helpers'
import { createFakeStores, type FakeServices } from '@/test/stores'
import type { Group, GroupMember, Role } from '@/types/api'

import GroupSettingsView from '../GroupSettingsView.vue'

let service: FakeServices['groups']
let invitesService: FakeServices['groupInvites']
let listsService: FakeServices['lists']
const histories: RouterHistory[] = []

function createWebTestRouter() {
  const history = createWebHistory()
  histories.push(history)
  return createTestRouter(undefined, history)
}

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
  vi.clearAllMocks()
  window.history.replaceState(null, '', '/')
  const { services } = createFakeStores({ userId: 'user-1' })
  service = services.groups
  invitesService = services.groupInvites
  listsService = services.lists
  invitesService.list.mockResolvedValue([])
  listsService.list.mockResolvedValue([])
  useAuthStore().user = makeUser({
    id: 'user-1',
    email: 'jonas@example.com',
    displayName: 'Jonas',
    locale: 'en',
  })
})

async function mountView(groupId = 'g1', router: Router = createTestRouter()) {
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

  it('returns to the origin list via history back so browser back does not reopen settings', async () => {
    service.list.mockResolvedValue([group('owner')])
    const router = createWebTestRouter()
    await router.push('/')
    await router.push('/groups/g1/lists/l1')
    const { wrapper } = await mountView('g1', router)

    const backSpy = vi.spyOn(router, 'back')
    const lengthBefore = window.history.length
    await wrapper.get('button[aria-label="Back to the household"]').trigger('click')
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    })

    expect(backSpy).toHaveBeenCalledTimes(1)
    expect(window.history.length).toBe(lengthBefore)

    window.history.back()
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/')
    })
  })

  it('replaces with the household on direct entry so browser back cannot return to settings', async () => {
    service.list.mockResolvedValue([group('owner')])
    window.history.replaceState(null, '', '/groups/g1/settings')
    const router = createWebTestRouter()
    const { wrapper } = await mountView('g1', router)

    const replaceSpy = vi.spyOn(router, 'replace')
    const lengthBefore = window.history.length
    await wrapper.get('button[aria-label="Back to the household"]').trigger('click')
    await flushPromises()

    expect(replaceSpy).toHaveBeenCalledWith({ name: 'group', params: { groupId: 'g1' } })
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1')
    expect(window.history.length).toBe(lengthBefore)
    expect(window.history.state.back).toBeNull()
  })

  it('replaces with the household when opened from outside the household', async () => {
    service.list.mockResolvedValue([group('owner')])
    const router = createWebTestRouter()
    await router.push('/')
    const { wrapper } = await mountView('g1', router)

    const lengthBefore = window.history.length
    await wrapper.get('button[aria-label="Back to the household"]').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1')
    expect(window.history.length).toBe(lengthBefore)

    window.history.back()
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/')
    })
  })

  it('returns to home via back or replace from the missing-household fallback', async () => {
    service.list.mockResolvedValue([group('owner')])
    window.history.replaceState(null, '', '/groups/other/settings')
    const directRouter = createWebTestRouter()
    const direct = await mountView('other', directRouter)

    const directLength = window.history.length
    await direct.wrapper.get('main button').trigger('click')
    await flushPromises()
    expect(directRouter.currentRoute.value.name).toBe('home')
    expect(window.history.length).toBe(directLength)
    expect(window.history.state.back).toBeNull()

    window.history.replaceState(null, '', '/')
    const fromHomeRouter = createWebTestRouter()
    await fromHomeRouter.push('/groups/g1/lists/l1')
    await fromHomeRouter.push('/')
    const fromHome = await mountView('other', fromHomeRouter)

    const fromHomeLength = window.history.length
    await fromHome.wrapper.get('main button').trigger('click')
    await vi.waitFor(() => {
      expect(fromHomeRouter.currentRoute.value.name).toBe('home')
    })
    expect(window.history.length).toBe(fromHomeLength)

    window.history.back()
    await vi.waitFor(() => {
      expect(fromHomeRouter.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    })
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

// The view behind its real route (meta.overlay) in a RouterView, as in the
// app, so closing the window unmounts it.
function createOverlayRouter(history: RouterHistory = createMemoryHistory()) {
  const stub = { template: '<p />' }
  const router = createTestRouter(
    [
      { path: '/', name: 'home', component: stub },
      { path: '/groups/:groupId', name: 'group', component: stub },
      { path: '/groups/:groupId/lists/:listId', name: 'list', component: stub },
      {
        path: '/groups/:groupId/settings',
        name: 'group-settings',
        component: GroupSettingsView,
        props: true,
        meta: { overlay: HOUSEHOLD_BEHIND },
      },
    ],
    history,
  )
  installOverlayReturn(router)
  return router
}

function createWebOverlayRouter() {
  const history = createWebHistory()
  histories.push(history)
  return createOverlayRouter(history)
}

async function openOverlay(router: Router, from: string[] = ['/groups/g1/lists/l1']) {
  for (const path of from) await router.push(path)
  await router.push('/groups/g1/settings')
  const wrapper = mount(RouterView, {
    global: { plugins: [createAppI18n(['en'], null), router] },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

describe('GroupSettingsView as a window on desktop', () => {
  beforeEach(() => {
    stubMatchMedia(true)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    document.body.innerHTML = ''
  })

  it('shows a window with the title, the household name and "Close" instead of the page head', async () => {
    service.list.mockResolvedValue([group('owner')])
    const wrapper = await openOverlay(createOverlayRouter())

    const dialog = wrapper.get('dialog.window')
    expect(dialog.attributes('open')).toBeDefined()
    expect(dialog.attributes('aria-labelledby')).toBe(wrapper.get('h1').attributes('id'))
    expect(wrapper.get('h1').text()).toBe('Manage household')
    expect(wrapper.get('.desktop-sub').text()).toBe('WG Kaiserstraße')
    expect(wrapper.get('.close-btn').text()).toBe('Close')
    // As high as its content, unlike the settings.
    expect(wrapper.get('.frame').classes()).toContain('frame--fit')
    expect(wrapper.find('.bar').exists()).toBe(false)
    expect(wrapper.find('button[aria-label="Back to the household"]').exists()).toBe(false)
    expect(wrapper.findAll('h1')).toHaveLength(1)
    expect(wrapper.findAll('main')).toHaveLength(1)
    expect(wrapper.findAll('.columns > .column')).toHaveLength(2)
  })

  it('shows the page with its own head on the phone', async () => {
    stubMatchMedia(false)
    service.list.mockResolvedValue([group('owner')])
    const wrapper = await openOverlay(createOverlayRouter())

    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(wrapper.find('.bar').exists()).toBe(true)
    expect(wrapper.get('h1').text()).toBe('Manage household')
  })

  it.each([
    [
      'the close button',
      async (w: Awaited<ReturnType<typeof openOverlay>>) => w.get('.close-btn').trigger('click'),
    ],
    [
      'Escape',
      async (w: Awaited<ReturnType<typeof openOverlay>>) =>
        w.get('dialog.window').element.dispatchEvent(new Event('cancel', { cancelable: true })),
    ],
    [
      'a press on the backdrop',
      async (w: Awaited<ReturnType<typeof openOverlay>>) => {
        await w.get('dialog.window').trigger('pointerdown')
        await w.get('dialog.window').trigger('click')
      },
    ],
  ])('closes with %s onto the list it was opened over', async (_, close) => {
    service.list.mockResolvedValue([group('owner')])
    const router = createWebOverlayRouter()
    const wrapper = await openOverlay(router, ['/', '/groups/g1/lists/l1'])
    const lengthBefore = window.history.length

    await close(wrapper)
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    })

    // Back, not a new entry: browser back does not open the window again.
    expect(window.history.length).toBe(lengthBefore)
    expect(window.history.state.back).toBe('/')
    expect(wrapper.find('dialog').exists()).toBe(false)
  })

  // Chrome groups dialogs opened without a user activation in between: one
  // Escape then closes them all, with a cancel that cannot be prevented,
  // followed by close. That must go back once, not twice.
  it('goes back once when the browser closes it after a cancel it cannot prevent', async () => {
    service.list.mockResolvedValue([group('owner')])
    const router = createWebOverlayRouter()
    const wrapper = await openOverlay(router, ['/', '/groups/g1/lists/l1'])
    const back = vi.spyOn(router, 'back')
    const dialog = wrapper.get('dialog.window').element as HTMLDialogElement

    dialog.dispatchEvent(new Event('cancel', { cancelable: false }))
    dialog.close()
    await vi.waitFor(() => {
      expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    })

    expect(back).toHaveBeenCalledTimes(1)
  })

  it('closes onto the household on direct entry', async () => {
    service.list.mockResolvedValue([group('owner')])
    const router = createOverlayRouter()
    const wrapper = await openOverlay(router, [])

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1')
  })

  it('stays open when Escape closes a dialog inside it', async () => {
    service.list.mockResolvedValue([group('owner')])
    const router = createOverlayRouter()
    const wrapper = await openOverlay(router)

    await wrapper.get('button.rename').trigger('click')
    await flushPromises()
    const inner = wrapper.findAll('dialog.dialog').find((d) => d.text().includes('Rename'))!
    expect(inner.attributes('open')).toBeDefined()

    // In the browser, Escape fires cancel on the topmost dialog and then closes it.
    const cancel = new Event('cancel', { cancelable: true })
    inner.element.dispatchEvent(cancel)
    ;(inner.element as HTMLDialogElement).close()
    await flushPromises()

    expect(inner.attributes('open')).toBeUndefined()
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
    expect(router.currentRoute.value.name).toBe('group-settings')
  })

  it('gives the focus back to where it was when it closes', async () => {
    service.list.mockResolvedValue([group('owner')])
    const name = document.createElement('button')
    document.body.appendChild(name)
    name.focus()
    const router = createOverlayRouter()
    const wrapper = await openOverlay(router)
    const close = wrapper.get('.close-btn').element as HTMLButtonElement
    close.focus()
    expect(document.activeElement).toBe(close)

    await wrapper.get('.close-btn').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('list')
    expect(document.activeElement).toBe(name)
  })

  it('turns into the page on a resize to the phone and back into the window', async () => {
    const media = stubMatchMedia(true)
    service.list.mockResolvedValue([group('owner')])
    const router = createOverlayRouter()
    const wrapper = await openOverlay(router)

    media.change(false)
    await flushPromises()
    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(wrapper.find('.bar').exists()).toBe(true)
    expect(router.currentRoute.value.name).toBe('group-settings')

    media.change(true)
    await flushPromises()
    expect(wrapper.get('dialog.window').attributes('open')).toBeDefined()
  })

  it.each([
    ['member', 'leave', 'desktop'],
    ['owner', 'delete', 'desktop'],
    ['member', 'leave', 'phone'],
  ] as const)(
    'closes onto the start page when a %s leaves (%s, %s), without a toast and without the household in the history',
    async (role, _, screen) => {
      stubMatchMedia(screen === 'desktop')
      service.list.mockResolvedValue([group(role)])
      service.removeMember.mockResolvedValue(undefined)
      service.remove.mockResolvedValue(undefined)
      const router = createWebOverlayRouter()
      const wrapper = await openOverlay(router, ['/groups/g2/lists/l9', '/', '/groups/g1/lists/l1'])
      const lengthBefore = window.history.length

      await wrapper.get('.danger button.open').trigger('click')
      await wrapper.get('dialog .confirm').trigger('click')
      await vi.waitFor(() => {
        expect(router.currentRoute.value.name).toBe('home')
      })

      expect(wrapper.find('dialog').exists()).toBe(false)
      expect(useToastsStore().toasts).toEqual([])
      // Back past the list to the start page it was opened from (#365): the
      // start page once, not twice, and Back leaves it.
      expect(window.history.length).toBe(lengthBefore)
      expect(window.history.state.current).toBe('/')
      expect(window.history.state.back).toBe('/groups/g2/lists/l9')

      window.history.back()
      await vi.waitFor(() => {
        expect(router.currentRoute.value.fullPath).toBe('/groups/g2/lists/l9')
      })
      window.history.forward()
      await vi.waitFor(() => {
        expect(router.currentRoute.value.fullPath).toBe('/')
      })
    },
  )

  // Going back is asynchronous in the browser (popstate). Until it arrives the
  // window must not show "not found" for the household that is gone.
  it.each([
    ['the user leaves', 'leave'],
    ['the user is removed', 'removed'],
  ] as const)('is gone at once when %s, before the browser went back', async (_, how) => {
    service.list.mockResolvedValue([group('member')])
    service.removeMember.mockResolvedValue(undefined)
    const router = createWebOverlayRouter()
    const wrapper = await openOverlay(router, ['/', '/groups/g1/lists/l1'])
    // Back past the list to the start page (#365); held so the window is checked before.
    const go = vi.spyOn(router, 'go').mockImplementation(() => {})

    if (how === 'leave') {
      await wrapper.get('.danger button.open').trigger('click')
      await wrapper.get('dialog .confirm').trigger('click')
    } else {
      const { useGroupsStore } = await import('@/stores/groups')
      service.list.mockResolvedValue([])
      await useGroupsStore().load()
    }
    await flushPromises()

    expect(go).toHaveBeenCalledExactlyOnceWith(-2)
    expect(router.currentRoute.value.name).toBe('group-settings')
    expect(wrapper.find('dialog.window').exists()).toBe(false)
    expect(wrapper.find('.settings').exists()).toBe(false)
    expect(wrapper.text()).not.toContain('Household not found')
  })

  it('closes onto the start page with a toast when the user is removed', async () => {
    service.list.mockResolvedValue([group('member')])
    const router = createOverlayRouter()
    const wrapper = await openOverlay(router)

    const { useGroupsStore } = await import('@/stores/groups')
    service.list.mockResolvedValue([])
    await useGroupsStore().load()
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
    expect(wrapper.find('dialog').exists()).toBe(false)
    expect(useToastsStore().toasts.map((toast) => toast.text)).toEqual([
      'You are no longer in ‘WG Kaiserstraße’',
    ])
  })
})

afterEach(() => {
  while (histories.length > 0) {
    histories.pop()?.destroy()
  }
  vi.restoreAllMocks()
})
