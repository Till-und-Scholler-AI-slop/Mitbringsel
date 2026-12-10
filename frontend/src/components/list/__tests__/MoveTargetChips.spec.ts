import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import type { List } from '@/types/api'

import MoveTargetChips from '../MoveTargetChips.vue'

function list(id: string, name: string, icon: List['icon']): List {
  return {
    id,
    groupId: 'g1',
    name,
    icon,
    archivedAt: null,
    createdAt: '2026-01-01T10:00:00Z',
    updatedAt: '2026-01-01T10:00:00Z',
    serverSeq: 1,
  }
}

const lists = [list('l2', 'Gartenmarkt', 'garden'), list('l3', 'Apotheke', 'pharmacy')]

function mountChips(locale: 'de' | 'en' = 'de') {
  return mount(MoveTargetChips, {
    props: { lists },
    global: { plugins: [createAppI18n([locale], null)] },
  })
}

describe('MoveTargetChips', () => {
  it('shows one chip per list, in a group named by the heading', () => {
    const wrapper = mountChips()

    const heading = wrapper.get('h3')
    expect(heading.text()).toBe('In andere Liste verschieben')
    const group = wrapper.get('[role="group"]')
    expect(group.attributes('aria-labelledby')).toBe(heading.attributes('id'))
    const chips = wrapper.findAll('button')
    expect(chips.map((chip) => chip.text())).toEqual(['Gartenmarkt', 'Apotheke'])
    expect(chips.map((chip) => chip.attributes('aria-label'))).toEqual([
      'Nach Gartenmarkt verschieben',
      'Nach Apotheke verschieben',
    ])
    // An action, not a toggle.
    expect(chips[0]!.attributes('aria-pressed')).toBeUndefined()
  })

  it('emits the list of the tapped chip', async () => {
    const wrapper = mountChips()

    await wrapper.findAll('button')[1]!.trigger('click')

    expect(wrapper.emitted('move')).toEqual([['l3']])
  })

  it('speaks English', () => {
    const wrapper = mountChips('en')

    expect(wrapper.get('h3').text()).toBe('Move to another list')
    expect(wrapper.get('button').attributes('aria-label')).toBe('Move to Gartenmarkt')
  })
})
