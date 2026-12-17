import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { makeMember } from '@/test/fixtures'
import type { GroupMember } from '@/types/api'

import HouseholdMembersGrid from '../HouseholdMembersGrid.vue'

function membersOf(count: number): GroupMember[] {
  return Array.from({ length: count }, (_, i) =>
    makeMember({ userId: `u${i + 1}`, displayName: `Person ${i + 1}` }),
  )
}

function mountGrid(members: GroupMember[], currentUserId: string | null = null, locale = 'en') {
  return mount(HouseholdMembersGrid, {
    props: { members, currentUserId, avatarSize: 48 },
    global: { plugins: [createAppI18n([locale], null)] },
  })
}

const names = (w: ReturnType<typeof mountGrid>) => w.findAll('.name').map((e) => e.text())

describe('HouseholdMembersGrid', () => {
  it('lists the owner first, then admins, then members, with their roles', () => {
    const wrapper = mountGrid([
      makeMember({ userId: 'u1', displayName: 'Jonas', role: 'member' }),
      makeMember({ userId: 'u2', displayName: 'Mehmet', role: 'admin' }),
      makeMember({ userId: 'u3', displayName: 'Lena', role: 'owner' }),
    ])

    expect(names(wrapper)).toEqual(['Lena', 'Mehmet', 'Jonas'])
    expect(wrapper.findAll('.role').map((e) => e.text())).toEqual(['Founder', 'Admin', 'Member'])
    expect(wrapper.get('ul').attributes('aria-label')).toBe('3 members')
  })

  it('marks the viewer with "(du)"', () => {
    const wrapper = mountGrid(
      [makeMember({ userId: 'u1', displayName: 'Lena', role: 'owner' }), ...membersOf(1)],
      'u1',
      'de',
    )

    expect(names(wrapper)[0]).toBe('Lena (du)')
    expect(wrapper.get('.you-name').text()).toBe('Lena')
    expect(wrapper.get('ul').attributes('aria-label')).toBe('2 Mitglieder')
  })

  it('shows up to eight members without scrolling', () => {
    const wrapper = mountGrid(membersOf(8))

    expect(wrapper.findAll('li')).toHaveLength(8)
    expect(wrapper.get('ul').attributes('tabindex')).toBeUndefined()
    expect(wrapper.find('.fade').exists()).toBe(false)
  })

  it('scrolls from nine members on, with "n more" under a fade', () => {
    const wrapper = mountGrid(membersOf(12), null, 'de')

    const list = wrapper.get('ul')
    expect(wrapper.findAll('li')).toHaveLength(12)
    expect(list.attributes('tabindex')).toBe('0')
    expect(list.attributes('style')).toContain('max-height: 254px')
    const fade = wrapper.get('.fade')
    expect(fade.attributes('aria-hidden')).toBe('true')
    expect(fade.text()).toBe('Noch 4 weitere')
  })

  it('cuts the third row a little higher with the smaller avatars of the popover', () => {
    const wrapper = mount(HouseholdMembersGrid, {
      props: { members: membersOf(9), currentUserId: null, avatarSize: 44 },
      global: { plugins: [createAppI18n(['en'], null)] },
    })

    expect(wrapper.get('ul').attributes('style')).toContain('max-height: 244px')
  })

  it('drops the fade once the list is scrolled to the end', async () => {
    const wrapper = mountGrid(membersOf(12))
    const list = wrapper.get('ul').element
    Object.defineProperty(list, 'scrollHeight', { value: 400 })
    Object.defineProperty(list, 'clientHeight', { value: 254 })

    list.scrollTop = 100
    await wrapper.get('ul').trigger('scroll')
    expect(wrapper.find('.fade').exists()).toBe(true)

    list.scrollTop = 144
    await wrapper.get('ul').trigger('scroll')
    expect(wrapper.find('.fade').exists()).toBe(false)
  })
})
