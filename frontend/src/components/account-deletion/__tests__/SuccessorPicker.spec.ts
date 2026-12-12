import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { makeMember } from '@/test/fixtures'
import type { DeletionTransfer } from '@/types/api'

import SuccessorPicker from '../SuccessorPicker.vue'

const TRANSFER: DeletionTransfer = {
  groupId: 'g1',
  groupName: 'WG Kaiserstraße',
  listCount: 3,
  suggestedSuccessorId: 'jonas',
  members: [
    makeMember({
      userId: 'jonas',
      displayName: 'Jonas',
      role: 'admin',
      joinedAt: '2024-03-10T10:00:00Z',
    }),
    makeMember({ userId: 'sophie', displayName: 'Sophie', joinedAt: '2024-10-10T10:00:00Z' }),
  ],
}

function mountPicker(props: { modelValue?: string; changed?: boolean } = {}) {
  return mount(SuccessorPicker, {
    props: { transfer: TRANSFER, modelValue: 'jonas', ...props },
    global: { plugins: [createAppI18n(['en'], null)] },
    attachTo: document.body,
  })
}

describe('SuccessorPicker', () => {
  it('shows the household and the chosen person folded', () => {
    const wrapper = mountPicker()

    expect(wrapper.text()).toContain('WG Kaiserstraße')
    expect(wrapper.text()).toContain('3 members · 3 lists')
    expect(wrapper.text()).toContain('Takes over as founder')
    expect(wrapper.text()).toContain('Jonas')
    expect(wrapper.text()).not.toContain('Sophie')
    expect(wrapper.find('input[type="radio"]').exists()).toBe(false)
  })

  it('shows the person who was picked, not the first one', () => {
    const wrapper = mountPicker({ modelValue: 'sophie' })

    expect(wrapper.text()).toContain('Sophie')
    expect(wrapper.text()).not.toContain('Jonas')
  })

  it('opens a radio list with the suggestion marked', async () => {
    const wrapper = mountPicker()

    await wrapper.get('button').trigger('click')

    const radios = wrapper.findAll('input[type="radio"]')
    expect(radios.map((radio) => (radio.element as HTMLInputElement).value)).toEqual([
      'jonas',
      'sophie',
    ])
    expect((radios[0]!.element as HTMLInputElement).checked).toBe(true)
    expect(wrapper.findAll('.badge').map((badge) => badge.text())).toEqual(['Suggested'])
    expect(wrapper.text()).toContain('member since Mar 2024')
    expect(wrapper.get('fieldset legend').text()).toBe('Takes over as founder')
  })

  it('moves the focus to the chosen person when the list opens', async () => {
    const wrapper = mountPicker({ modelValue: 'sophie' })

    await wrapper.get('button').trigger('click')

    expect(document.activeElement).toBe(wrapper.get('input[type="radio"]:checked').element)
    wrapper.unmount()
  })

  it('reports the person that was picked', async () => {
    const wrapper = mountPicker()
    await wrapper.get('button').trigger('click')

    await wrapper.findAll('input[type="radio"]')[1]!.setValue(true)

    expect(wrapper.emitted('update:modelValue')).toEqual([['sophie']])
  })

  it('marks a household that changed', () => {
    const wrapper = mountPicker({ changed: true })

    expect(wrapper.get('.card').classes()).toContain('card--changed')
    expect(wrapper.text()).toContain('Changed')
  })
})
