import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import { createAppI18n } from '@/i18n'
import { useAuthStore } from '@/stores/auth'
import type { ActivityEntry } from '@/types/api'

import GroupCardActivity from '../GroupCardActivity.vue'

const CREATED = '2026-12-10T10:00:00Z'
const at = (minutesAfter: number) => new Date(Date.parse(CREATED) + minutesAfter * 60_000)

function entry(overrides: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    id: 'e1',
    groupId: 'g1',
    listId: 'l1',
    actorId: 'u2',
    actorName: 'Mehmet',
    actorAvatarUrl: null,
    kind: 'added',
    itemName: 'Hafermilch',
    detail: null,
    createdAt: CREATED,
    ...overrides,
  }
}

function mountRow(e: ActivityEntry, now: Date) {
  return mount(GroupCardActivity, {
    props: { entry: e, now },
    global: { plugins: [createAppI18n(['en'], 'en')] },
  })
}

beforeEach(() => {
  setActivePinia(createPinia())
  useAuthStore().user = {
    id: 'u1',
    displayName: 'Lena',
    email: 'lena@example.com',
    avatarUrl: null,
    locale: 'en',
    theme: 'system',
  }
})

describe('GroupCardActivity', () => {
  it('shows the sentence and the short relative time', () => {
    const wrapper = mountRow(entry(), at(4))

    expect(wrapper.get('.sentence').text()).toBe('Mehmet added Hafermilch')
    expect(wrapper.get('.sentence strong').text()).toBe('Mehmet')
    expect(wrapper.get('time').text()).toBe('4 min. ago')
    expect(wrapper.get('time').attributes('datetime')).toBe(CREATED)
    expect(wrapper.attributes('aria-hidden')).toBe('true')
  })

  it('is highlighted for another member under five minutes', () => {
    expect(mountRow(entry(), at(4)).classes()).toContain('activity--fresh')
  })

  it.each([
    ['an own entry', entry({ actorId: 'u1' }), 1],
    ['an entry of five minutes', entry(), 5],
    ['an older entry', entry(), 90],
    ['a deleted account', entry({ actorId: null, actorName: null }), 1],
  ])('is not highlighted for %s', (_name, e, minutes) => {
    expect(mountRow(e, at(minutes)).classes()).not.toContain('activity--fresh')
  })

  it('loses the highlight when the clock moves on', async () => {
    const wrapper = mountRow(entry(), at(4))
    expect(wrapper.classes()).toContain('activity--fresh')

    await wrapper.setProps({ now: at(5) })

    expect(wrapper.classes()).not.toContain('activity--fresh')
  })
})
