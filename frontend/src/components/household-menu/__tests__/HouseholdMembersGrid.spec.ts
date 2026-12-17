import { describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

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

// The list's max-height is a calc() in px, rem and spacing tokens; this
// works it out in px at a root font size of 16px.
const SPACES: Record<string, number> = { '--space-1': 4, '--space-1-5': 6, '--space-3': 12 }
function maxHeightPx(list: { attributes(name: string): string | undefined }): number {
  const value = /max-height: calc\((.*)\);/.exec(list.attributes('style') ?? '')?.[1] ?? ''
  const sum = value
    .replace(/var\((--[\w-]+)\)/g, (_, name: string) => String(SPACES[name]))
    .replace(/([\d.]+)rem/g, (_, rem: string) => String(Number(rem) * 16))
    .replace(/px/g, '')
  return evaluate(sum)
}

// Enough arithmetic for maxHeightPx: + * / and parentheses.
function evaluate(expression: string): number {
  const tokens = expression.match(/[\d.]+|[-+*/()]/g) ?? []
  let i = 0
  const factor = (): number => {
    const token = tokens[i++]!
    if (token !== '(') return Number(token)
    const value = sum()
    i++ // ')'
    return value
  }
  const product = (): number => {
    let value = factor()
    while (tokens[i] === '*' || tokens[i] === '/') {
      value = tokens[i++] === '*' ? value * factor() : value / factor()
    }
    return value
  }
  const sum = (): number => {
    let value = product()
    while (tokens[i] === '+' || tokens[i] === '-') {
      value = tokens[i++] === '+' ? value + product() : value - product()
    }
    return value
  }
  return sum()
}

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

  it('marks the viewer with "du" in place of the role', () => {
    const wrapper = mountGrid(
      [
        makeMember({ userId: 'u1', displayName: 'Lena', role: 'owner' }),
        makeMember({ userId: 'u2', displayName: 'Jonas', role: 'member' }),
      ],
      'u1',
      'de',
    )

    expect(names(wrapper)).toEqual(['Lena', 'Jonas'])
    expect(wrapper.findAll('.role').map((e) => e.text())).toEqual(['du', 'Mitglied'])
    expect(wrapper.get('ul').attributes('aria-label')).toBe('2 Mitglieder')
  })

  it('shows first names, with the full name in the title', () => {
    const wrapper = mountGrid([
      makeMember({ userId: 'u1', displayName: 'Lena Hoffmann', role: 'owner' }),
      makeMember({ userId: 'u2', displayName: ' Jonas ', role: 'member' }),
    ])

    expect(names(wrapper)).toEqual(['Lena', 'Jonas'])
    expect(wrapper.findAll('li').map((e) => e.attributes('title'))).toEqual([
      'Lena Hoffmann',
      ' Jonas ',
    ])
  })

  it('adds the initial of the last name when a first name occurs twice', () => {
    const wrapper = mountGrid([
      makeMember({ userId: 'u1', displayName: 'Anna Schmidt', role: 'owner' }),
      makeMember({ userId: 'u2', displayName: 'anna Maria Müller', role: 'admin' }),
      makeMember({ userId: 'u3', displayName: 'Anna', role: 'member' }),
      makeMember({ userId: 'u4', displayName: 'Jonas Weber', role: 'member' }),
    ])

    expect(names(wrapper)).toEqual(['Anna S.', 'anna M.', 'Anna', 'Jonas'])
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
    expect(maxHeightPx(list)).toBe(254)
    const fade = wrapper.get('.fade')
    expect(fade.attributes('aria-hidden')).toBe('true')
    expect(fade.text()).toBe('Noch 4 weitere')
  })

  it('cuts the third row a little higher with the smaller avatars of the popover', () => {
    const wrapper = mount(HouseholdMembersGrid, {
      props: { members: membersOf(9), currentUserId: null, avatarSize: 44 },
      global: { plugins: [createAppI18n(['en'], null)] },
    })

    expect(maxHeightPx(wrapper.get('ul'))).toBe(244)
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

  it('brings the fade back when members join while scrolled to the end', async () => {
    const wrapper = mountGrid(membersOf(12))
    const list = wrapper.get('ul').element
    let scrollHeight = 400
    Object.defineProperty(list, 'scrollHeight', { get: () => scrollHeight })
    Object.defineProperty(list, 'clientHeight', { value: 254 })
    list.scrollTop = 146
    await wrapper.get('ul').trigger('scroll')
    expect(wrapper.find('.fade').exists()).toBe(false)

    scrollHeight = 492
    await wrapper.setProps({ members: membersOf(16) })
    await flushPromises()

    expect(wrapper.get('.fade').text()).toBe('8 more')
  })
})
