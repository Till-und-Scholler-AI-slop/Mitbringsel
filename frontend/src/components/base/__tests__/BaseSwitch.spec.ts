import { mount } from '@vue/test-utils'
import { afterEach, describe, expect, it } from 'vitest'

import BaseSwitch from '../BaseSwitch.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

const mountSwitch = (modelValue: boolean) =>
  mount(BaseSwitch, {
    props: { modelValue },
    slots: { default: 'Nach Kategorien' },
    attachTo: document.body,
  })

describe('BaseSwitch', () => {
  it.each([
    [false, 'false'],
    [true, 'true'],
  ])('is a switch with a fixed name, on: %s', (on, checked) => {
    const button = mountSwitch(on).get('button')

    expect(button.attributes()).toMatchObject({
      type: 'button',
      role: 'switch',
      'aria-checked': checked,
    })
    expect(button.text()).toBe('Nach Kategorien')
    expect(button.get('.track').attributes('aria-hidden')).toBe('true')
  })

  it.each([false, true])('asks for the other state on a click, on: %s', async (on) => {
    const wrapper = mountSwitch(on)

    await wrapper.get('button').trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([[!on]])
  })

  it('does not switch back and forth while Enter is held', () => {
    const button = mountSwitch(false).get('button').element
    const press = (repeat: boolean) => {
      const event = new KeyboardEvent('keydown', { key: 'Enter', repeat, cancelable: true })
      button.dispatchEvent(event)
      return event.defaultPrevented
    }

    expect(press(false)).toBe(false)
    expect(press(true)).toBe(true)
  })

  it('can be focused by its parent', () => {
    const wrapper = mountSwitch(false)

    wrapper.vm.focus()

    expect(document.activeElement).toBe(wrapper.get('button').element)
  })
})
