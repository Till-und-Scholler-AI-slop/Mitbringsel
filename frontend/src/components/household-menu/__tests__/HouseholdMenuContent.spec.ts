import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { useAuthStore } from '@/stores/auth'
import { useGroupInvitesStore } from '@/stores/groupInvites'
import { deferred, createTestRouter } from '@/test/helpers'
import { makeGroup, makeInviteCreated, makeMember, makeUser } from '@/test/fixtures'
import { createFakeStores, type FakeServices } from '@/test/stores'
import type { Group, InviteCreated, Role } from '@/types/api'

import HouseholdMenuContent from '../HouseholdMenuContent.vue'

let service: FakeServices['groupInvites']

beforeEach(() => {
  service = createFakeStores({ userId: 'u1' }).services.groupInvites
  service.create.mockResolvedValue(makeInviteCreated({ id: 'i1' }))
  useAuthStore().user = makeUser({ id: 'u1' })
})

afterEach(() => {
  vi.restoreAllMocks()
})

function household(role: Role, members = 4): Group {
  const others: Role[] = ['admin', 'member', 'member', 'member', 'member', 'member']
  return makeGroup({
    role,
    members: [
      makeMember({ userId: 'u1', displayName: 'Lena', role }),
      ...others.slice(0, members - 1).map((r, i) =>
        makeMember({
          userId: `u${i + 2}`,
          displayName: ['Mehmet', 'Jonas', 'Sophie', 'Tim', 'Marie', 'Paul'][i]!,
          role: role === 'owner' || r !== 'admin' ? r : 'owner',
        }),
      ),
    ],
  })
}

async function mountContent(group: Group, variant: 'sheet' | 'popover' = 'sheet', locale = 'en') {
  const router = createTestRouter()
  await router.push('/groups/g1/lists/l1')
  return mount(HouseholdMenuContent, {
    props: { group, variant, titleId: 'title' },
    global: { plugins: [createAppI18n([locale], null), router] },
    attachTo: document.body,
  })
}

type Mounted = Awaited<ReturnType<typeof mountContent>>
const inviteButton = (w: Mounted) => w.get('button.invite-button')
const renameButton = (w: Mounted) => w.get('button.action')

describe('HouseholdMenuContent', () => {
  describe('for owner and admins', () => {
    it('offers inviting, renaming and managing', async () => {
      const wrapper = await mountContent(household('owner'))

      expect(inviteButton(wrapper).text()).toBe('Invite people')
      const hint = wrapper.get(`#${inviteButton(wrapper).attributes('aria-describedby')}`)
      expect(hint.text()).toBe('Creates an invite link to share right away.')
      expect(renameButton(wrapper).text()).toBe('Rename')
      expect(renameButton(wrapper).attributes('aria-haspopup')).toBe('dialog')
      const manage = wrapper.get('a.action')
      expect(manage.text()).toBe('Manage')
      expect(manage.attributes('href')).toBe('/groups/g1/settings')
      expect(wrapper.text()).not.toContain('Household & members')
    })

    it('asks for renaming and closes when going to manage', async () => {
      const wrapper = await mountContent(household('admin'))

      await renameButton(wrapper).trigger('click')
      expect(wrapper.emitted('rename')).toHaveLength(1)

      await wrapper.get('a.action').trigger('click')
      expect(wrapper.emitted('close')).toHaveLength(1)
    })

    it('greys out inviting and renaming while offline, with a hint', async () => {
      vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
      const wrapper = await mountContent(household('owner'), 'sheet', 'de')

      expect(inviteButton(wrapper).attributes('disabled')).toBeDefined()
      expect(renameButton(wrapper).attributes('disabled')).toBeDefined()
      const ids = renameButton(wrapper).attributes('aria-describedby')!
      expect(wrapper.get(`#${ids}`).text()).toBe('Einladen und Umbenennen gehen nur online.')
      expect(inviteButton(wrapper).attributes('aria-describedby')).toContain(ids)
      expect(wrapper.get('a.action').attributes('href')).toBe('/groups/g1/settings')
    })

    it('locks and unlocks inviting and renaming live when the connection drops and returns', async () => {
      const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
      const wrapper = await mountContent(household('owner'))
      expect(inviteButton(wrapper).attributes('disabled')).toBeUndefined()

      onLine.mockReturnValue(false)
      window.dispatchEvent(new Event('offline'))
      await flushPromises()
      expect(inviteButton(wrapper).attributes('disabled')).toBeDefined()
      expect(renameButton(wrapper).attributes('disabled')).toBeDefined()
      expect(wrapper.text()).toContain('Inviting and renaming only work online.')

      onLine.mockReturnValue(true)
      window.dispatchEvent(new Event('online'))
      await flushPromises()
      expect(inviteButton(wrapper).attributes('disabled')).toBeUndefined()
      expect(renameButton(wrapper).attributes('disabled')).toBeUndefined()
      expect(renameButton(wrapper).attributes('aria-describedby')).toBeUndefined()
    })

    it('creates a link for this household and shows it in place of the actions', async () => {
      const invites = useGroupInvitesStore()
      const select = vi.spyOn(invites, 'select')
      const wrapper = await mountContent(household('owner'))

      await inviteButton(wrapper).trigger('click')
      await flushPromises()

      expect(select).toHaveBeenCalledWith('g1')
      expect(service.create).toHaveBeenCalledWith('g1')
      expect(wrapper.get('.link').text()).toBe(`${window.location.host}/invite/secret-token`)
      expect(wrapper.find('button.invite-button').exists()).toBe(false)
      expect(wrapper.find('.actions').exists()).toBe(false)
      expect(document.activeElement?.textContent).toContain('Copy')
    })

    it('goes back to the actions with "Done"', async () => {
      const wrapper = await mountContent(household('owner'))
      await inviteButton(wrapper).trigger('click')
      await flushPromises()

      await wrapper.get('button.done').trigger('click')
      await flushPromises()

      expect(wrapper.find('.link').exists()).toBe(false)
      expect(document.activeElement).toBe(inviteButton(wrapper).element)
    })

    it('shows a loading button while the link is being created', async () => {
      const pending = deferred<InviteCreated>()
      service.create.mockReturnValue(pending.promise)
      const wrapper = await mountContent(household('owner'))

      await inviteButton(wrapper).trigger('click')
      expect(inviteButton(wrapper).attributes('aria-busy')).toBe('true')

      pending.resolve(makeInviteCreated({ id: 'i1' }))
      await flushPromises()
      expect(wrapper.find('.link').exists()).toBe(true)
    })

    it('says so when ten links are open already', async () => {
      service.create.mockRejectedValue(new ApiError('TOO_MANY_INVITES', 409))
      const wrapper = await mountContent(household('owner'))

      await inviteButton(wrapper).trigger('click')
      await flushPromises()

      expect(wrapper.get('[role="alert"]').text()).toContain('There are already 10 open links.')
      expect(wrapper.find('.link').exists()).toBe(false)
    })

    it('shows other errors as their message', async () => {
      service.create.mockRejectedValue(new ApiError('FORBIDDEN', 403))
      const wrapper = await mountContent(household('admin'))

      await inviteButton(wrapper).trigger('click')
      await flushPromises()

      expect(wrapper.get('[role="alert"]').text()).toBe('You are not allowed to do this.')
    })

    it('shows no link that belongs to another household', async () => {
      const wrapper = await mountContent(household('owner'))
      await inviteButton(wrapper).trigger('click')
      await flushPromises()
      expect(wrapper.find('.link').exists()).toBe(true)

      await wrapper.setProps({ group: { ...household('owner'), id: 'g2' } })

      expect(wrapper.find('.link').exists()).toBe(false)
      expect(wrapper.find('button.invite-button').exists()).toBe(true)
    })

    it('falls back to the member view when the admin role goes away while the link shows', async () => {
      const wrapper = await mountContent(household('admin'))
      await inviteButton(wrapper).trigger('click')
      await flushPromises()

      await wrapper.setProps({ group: household('member') })

      expect(wrapper.find('.link').exists()).toBe(false)
      expect(wrapper.get('a.action').text()).toBe('Household & members')
    })
  })

  describe('for members', () => {
    it('only links to the household settings and says who may do more', async () => {
      const wrapper = await mountContent(household('member'), 'sheet', 'de')

      expect(wrapper.find('button.invite-button').exists()).toBe(false)
      expect(wrapper.find('button.action').exists()).toBe(false)
      const link = wrapper.get('a.action')
      expect(link.text()).toBe('Haushalt & Mitglieder')
      expect(link.attributes('href')).toBe('/groups/g1/settings')
      expect(wrapper.get('.managers').text()).toBe('Einladen und Umbenennen darf Mehmet.')
    })

    it('does not touch the invite links', async () => {
      await mountContent(household('member'))

      expect(service.list).not.toHaveBeenCalled()
      expect(service.create).not.toHaveBeenCalled()
      expect(service.revoke).not.toHaveBeenCalled()
    })

    it('names several owners and admins in the order of their roles', async () => {
      const group = makeGroup({
        role: 'member',
        members: [
          makeMember({ userId: 'u1', displayName: 'Jonas', role: 'member' }),
          makeMember({ userId: 'u2', displayName: 'Aylin', role: 'admin' }),
          makeMember({ userId: 'u3', displayName: 'Lena', role: 'owner' }),
          makeMember({ userId: 'u4', displayName: 'Mehmet', role: 'admin' }),
        ],
      })
      const wrapper = await mountContent(group, 'sheet', 'de')

      expect(wrapper.get('.managers').text()).toBe(
        'Einladen und Umbenennen dürfen Lena, Aylin und Mehmet.',
      )
    })
  })

  describe('head', () => {
    it('has its own head with name and role in the popover', async () => {
      const wrapper = await mountContent(household('admin'), 'popover', 'de')

      const title = wrapper.get('h2')
      expect(title.text()).toBe('WG Kaiserstraße')
      expect(title.attributes('id')).toBe('title')
      expect(wrapper.get('.viewer').text()).toBe('4 Mitglieder · du bist Admin')
    })

    it('counts a household of one in the singular', async () => {
      const wrapper = await mountContent(household('owner', 1), 'popover')

      expect(wrapper.get('.viewer').text()).toBe('1 member · you are Founder')
      expect(wrapper.findAll('li')).toHaveLength(1)
    })

    it('leaves the head to the dialog in the sheet', async () => {
      const wrapper = await mountContent(household('admin'))

      expect(wrapper.find('h2').exists()).toBe(false)
    })
  })
})
