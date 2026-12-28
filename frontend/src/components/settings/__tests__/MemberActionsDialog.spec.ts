import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

import { ApiError } from '@/services/api/client'
import { makeGroup, makeMember } from '@/test/fixtures'
import { mountDialog as mountWithDialog, stopReadingClock, tap } from '@/test/helpers'
import { createFakeStores, type FakeServices } from '@/test/stores'
import type { GroupMember, Role } from '@/types/api'

import MemberActionsDialog from '../MemberActionsDialog.vue'

let service: FakeServices['groups']

function member(role: Role): GroupMember {
  return makeMember({ userId: 'u2', displayName: 'Mehmet', role })
}

beforeEach(() => {
  vi.clearAllMocks()
  service = createFakeStores({ userId: 'user-1' }).services.groups
  service.removeMember.mockResolvedValue(undefined)
  service.setMemberRole.mockResolvedValue(undefined)
})

function mountDialog(viewer: Role, target: Role) {
  const group = makeGroup({ role: viewer, members: [member(target)] })
  return mountWithDialog(MemberActionsDialog, {
    props: { group, member: member(target) },
  })
}

function actionTitles(wrapper: ReturnType<typeof mountDialog>) {
  return wrapper.findAll('.action-title').map((e) => e.text())
}

describe('MemberActionsDialog', () => {
  it('is named after the member and shows their role', () => {
    const wrapper = mountDialog('owner', 'admin')

    expect(wrapper.get('h2').text()).toBe('Mehmet')
    expect(wrapper.get('.heading .role').text()).toBe('Admin')
  })

  it.each([
    ['owner', 'member', ['Make admin', 'Remove from household']],
    ['owner', 'admin', ['Remove admin rights', 'Remove from household']],
    ['admin', 'member', ['Remove from household']],
  ] as const)('offers a %s the right actions for a %s', (viewer, target, titles) => {
    const wrapper = mountDialog(viewer, target)

    expect(wrapper.get('.question').text()).toBe('What should happen to Mehmet?')
    expect(actionTitles(wrapper)).toEqual(titles)
  })

  it('makes a member admin and closes', async () => {
    const wrapper = mountDialog('owner', 'member')

    await wrapper.findAll('.action')[0]!.trigger('click')
    await flushPromises()

    expect(service.setMemberRole).toHaveBeenCalledWith('g1', 'u2', 'admin')
    expect(wrapper.props('open')).toBe(false)
  })

  it('takes the admin rights away', async () => {
    const wrapper = mountDialog('owner', 'admin')

    await wrapper.findAll('.action')[0]!.trigger('click')
    await flushPromises()

    expect(service.setMemberRole).toHaveBeenCalledWith('g1', 'u2', 'member')
  })

  it('asks again before removing, and goes back without removing', async () => {
    const wrapper = mountDialog('admin', 'member')

    await wrapper.get('.action').trigger('click')

    expect(service.removeMember).not.toHaveBeenCalled()
    // The final "yes" is the filled red button.
    expect(wrapper.get('.remove').classes()).toContain('base-button--danger-solid')
    expect(wrapper.get('.confirm').text()).toContain(
      'Mehmet loses access to all lists of “WG Kaiserstraße”.',
    )

    await wrapper.get('.back').trigger('click')

    expect(wrapper.find('.confirm').exists()).toBe(false)
    expect(wrapper.find('.action').exists()).toBe(true)
  })

  it('removes the member after the confirmation and closes', async () => {
    const wrapper = mountDialog('admin', 'member')

    await wrapper.get('.action').trigger('click')
    await wrapper.get('.remove').trigger('click')
    await flushPromises()

    expect(service.removeMember).toHaveBeenCalledWith('g1', 'u2')
    expect(wrapper.props('open')).toBe(false)
  })

  // On a phone the second "Remove" lies where the first one was.
  it('does not remove for a double tap on "Remove"', async () => {
    const clock = stopReadingClock()
    const wrapper = mountDialog('admin', 'member')
    clock.pass()

    await tap(wrapper.get('.action').element)
    await tap(wrapper.get('.remove').element)
    expect(service.removeMember).not.toHaveBeenCalled()

    clock.pass()
    await tap(wrapper.get('.remove').element)
    expect(service.removeMember).toHaveBeenCalledWith('g1', 'u2')
  })

  it('disables back while removing is in flight and re-enables it afterwards', async () => {
    let rejectRemove!: (err: Error) => void
    service.removeMember.mockImplementation(
      () =>
        new Promise<void>((_, reject) => {
          rejectRemove = reject
        }),
    )
    const wrapper = mountDialog('admin', 'member')

    await wrapper.get('.action').trigger('click')
    await wrapper.get('.remove').trigger('click')

    expect(wrapper.get('.back').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.remove').attributes('aria-busy')).toBe('true')

    rejectRemove(new ApiError('NETWORK'))
    await flushPromises()

    expect(wrapper.get('.back').attributes('disabled')).toBeUndefined()
    expect(wrapper.find('.confirm').exists()).toBe(true)
    expect(wrapper.props('open')).toBe(true)
  })

  it('shows the message of a server error and stays open', async () => {
    service.setMemberRole.mockRejectedValue(new ApiError('FORBIDDEN', 403))
    const wrapper = mountDialog('owner', 'member')

    await wrapper.findAll('.action')[0]!.trigger('click')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain('You are not allowed to do this.')
    expect(wrapper.props('open')).toBe(true)
  })

  it('disables all actions with a hint while offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const wrapper = mountDialog('owner', 'member')

    expect(wrapper.get('[role="status"]').text()).toBe('Requires an internet connection.')
    const buttons = wrapper.findAll('.action')
    expect(buttons.map((b) => b.attributes('disabled'))).toEqual(['', ''])

    await buttons[0]!.trigger('click')
    expect(service.setMemberRole).not.toHaveBeenCalled()
  })

  it('disables confirming removal if the connection drops, keeping back active', async () => {
    const wrapper = mountDialog('admin', 'member')
    await wrapper.get('.action').trigger('click')

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    await flushPromises()

    expect(wrapper.get('[role="status"]').text()).toBe('Requires an internet connection.')
    expect(wrapper.get('.remove').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.back').attributes('disabled')).toBeUndefined()
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})
