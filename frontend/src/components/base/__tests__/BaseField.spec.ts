import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import BaseField from '../BaseField.vue'

// A plain control in the slot that takes what the field hands it.
const control = `<template #default="{ id, invalid, describedBy }">
  <input :id="id" :aria-invalid="invalid" :aria-describedby="describedBy" />
</template>`

function mountField(props: Record<string, unknown> = {}, slots: Record<string, string> = {}) {
  return mount(BaseField, {
    props: { label: 'Name', ...props },
    slots: { default: control, ...slots },
  })
}

describe('BaseField', () => {
  it('labels the control in its slot', () => {
    const wrapper = mountField()

    const input = wrapper.get('input')
    expect(input.attributes('id')).toBeTruthy()
    expect(wrapper.get('label').attributes('for')).toBe(input.attributes('id'))
    expect(wrapper.get('label').text()).toBe('Name')
  })

  it('gives each field on a page its own id', () => {
    const wrapper = mount({
      components: { BaseField },
      template: `<div><BaseField label="A">${control}</BaseField><BaseField label="B">${control}</BaseField></div>`,
    })

    const [first, second] = wrapper.findAll('input').map((input) => input.attributes('id'))
    expect(first).not.toBe(second)
  })

  it('describes the control with the hint', () => {
    const wrapper = mountField({ hint: 'Up to 30 characters' })

    const hint = wrapper.get(`#${wrapper.get('input').attributes('aria-describedby')}`)
    expect(hint.text()).toBe('Up to 30 characters')
    expect(hint.attributes('role')).toBeUndefined()
    expect(wrapper.get('input').attributes('aria-invalid')).toBeUndefined()
  })

  it('shows the error instead of the hint, as an alert, and marks the control invalid', () => {
    const wrapper = mountField({ hint: 'Up to 30 characters', error: 'Too long' })

    const input = wrapper.get('input')
    const error = wrapper.get(`#${input.attributes('aria-describedby')}`)
    expect(error.text()).toBe('Too long')
    expect(error.attributes('role')).toBe('alert')
    expect(wrapper.text()).not.toContain('Up to 30 characters')
    expect(input.attributes('aria-invalid')).toBe('true')
  })

  it('describes nothing without hint and error', () => {
    const wrapper = mountField({ error: null })

    expect(wrapper.get('input').attributes('aria-describedby')).toBeUndefined()
    expect(wrapper.get('input').attributes('aria-invalid')).toBeUndefined()
    expect(wrapper.find('p').exists()).toBe(false)
  })

  it('shows the aside and the label-end slot next to the label', () => {
    const wrapper = mountField(
      { aside: 'optional' },
      { 'label-end': '<span class="extra">2/30</span>' },
    )

    const row = wrapper.get('label').element.parentElement!
    expect(row.textContent).toContain('optional')
    expect(row.querySelector('.extra')?.textContent).toBe('2/30')
  })
})
