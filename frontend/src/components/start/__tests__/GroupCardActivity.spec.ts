import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { makeActivityEntry, makeGroup, makeList, makeMember, makeUser } from '@/test/fixtures'
import { createFakeStores, type StoreOverrides } from '@/test/stores'
import type { ActivityEntry } from '@/types/api'

import GroupCardActivity from '../GroupCardActivity.vue'

const CREATED = '2026-12-10T10:00:00Z'
const at = (minutesAfter: number) => new Date(Date.parse(CREATED) + minutesAfter * 60_000)

function entry(overrides: Partial<ActivityEntry> = {}): ActivityEntry {
  return makeActivityEntry({ createdAt: CREATED, ...overrides })
}

function mountRow(
  e: ActivityEntry,
  now: Date,
  locale: 'en' | 'de' = 'en',
  overrides: StoreOverrides = {},
) {
  const { pinia } = createFakeStores({
    overrides: {
      auth: { user: makeUser({ locale }) },
      preferences: { locale },
      ...overrides,
    },
  })
  return mount(GroupCardActivity, {
    props: { entry: e, now },
    global: { plugins: [pinia, createAppI18n([locale], locale)] },
  })
}

describe('GroupCardActivity', () => {
  it('shows the sentence and the short relative time', () => {
    const wrapper = mountRow(entry(), at(4))

    expect(wrapper.get('.sentence').text()).toBe('Mehmet added Hafermilch')
    expect(wrapper.get('.sentence strong').text()).toBe('Mehmet')
    expect(wrapper.get('time').text()).toBe('4 min. ago')
    expect(wrapper.get('time').attributes('datetime')).toBe(CREATED)
    expect(wrapper.attributes('aria-hidden')).toBe('true')
  })

  it('fills in the ingredients and the recipe', () => {
    const detail = { count: 9, recipeId: 'r1', recipeName: 'Lasagne' }
    const wrapper = mountRow(entry({ kind: 'recipeAdded', itemName: null, detail }), at(4))

    expect(wrapper.get('.sentence').text()).toBe('Mehmet added 9 ingredients from “Lasagne”')
  })

  it('shows the current name and picture of a member who renamed themselves', () => {
    const group = makeGroup({
      id: 'g1',
      members: [
        makeMember({ userId: 'u2', displayName: 'Memo', avatarUrl: 'https://example.com/m.png' }),
      ],
    })
    const wrapper = mountRow(entry(), at(4), 'en', { groups: { byId: () => group } })

    expect(wrapper.get('.sentence').text()).toBe('Memo added Hafermilch')
    expect(wrapper.get('img').attributes('src')).toBe('https://example.com/m.png')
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

  it('says "You" for an own entry and names a deleted account', () => {
    expect(
      mountRow(entry({ actorId: 'u1', actorName: 'Lena' }), at(1))
        .get('.sentence')
        .text(),
    ).toBe('You added Hafermilch')

    const deleted = mountRow(entry({ actorId: null, actorName: null }), at(1))
    expect(deleted.get('.sentence').text()).toBe('Deleted account added Hafermilch')
  })

  it('shows "?" as the avatar for a deleted account', () => {
    const wrapper = mountRow(entry({ actorId: null, actorName: null, actorAvatarUrl: null }), at(1))

    expect(wrapper.get('.avatar--initial').text()).toBe('?')
  })

  it('reads in German', () => {
    const wrapper = mountRow(entry({ actorId: 'u1', actorName: 'Lena' }), at(4), 'de')

    expect(wrapper.get('.sentence').text()).toContain('Hafermilch')
    expect(wrapper.get('.sentence').text()).toMatch(/^Du /)
    expect(wrapper.get('time').text()).toBe('vor 4 Min.')
  })

  it('fills the quantity slot of a changed quantity', () => {
    const wrapper = mountRow(
      entry({ kind: 'changed', detail: { fields: ['quantity'], quantity: 3, unit: null } }),
      at(1),
    )

    expect(wrapper.get('.sentence').text()).toContain('3')
  })

  it('fills the list slot of a moved item', () => {
    const wrapper = mountRow(entry({ kind: 'moved' }), at(1), 'en', {
      lists: {
        byId: () =>
          makeList({ name: 'Drogerie', icon: 'drugstore', createdAt: CREATED, updatedAt: CREATED }),
      },
    })

    expect(wrapper.get('.sentence').text()).toBe('Mehmet moved Hafermilch to Drogerie')
  })

  it('fills the from slot of a renamed list', () => {
    const wrapper = mountRow(
      entry({
        kind: 'listRenamed',
        itemName: null,
        listName: 'Drinks',
        detail: { fromName: 'Groceries' },
      }),
      at(1),
    )

    expect(wrapper.get('.sentence').text()).toBe('Mehmet renamed the list Groceries to Drinks')
    expect(wrapper.findAll('.sentence strong').map((s) => s.text())).toEqual(['Mehmet', 'Drinks'])
  })
})
