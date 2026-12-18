import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import BaseStepper from '../BaseStepper.vue'

describe('BaseStepper', () => {
  it('names the group and both buttons and announces the value', () => {
    const wrapper = mount(BaseStepper, {
      props: {
        modelValue: 2,
        label: 'Servings',
        decreaseLabel: 'One serving less',
        increaseLabel: 'One serving more',
        min: 1,
        max: 3,
      },
    })

    expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe('Servings')
    expect(wrapper.findAll('button').map((b) => b.attributes('aria-label'))).toEqual([
      'One serving less',
      'One serving more',
    ])
    expect(wrapper.get('[aria-live="polite"]').text()).toBe('2')
  })

  it('steps down and up within its limits', async () => {
    const wrapper = mount(BaseStepper, {
      props: {
        modelValue: 2,
        label: 'Servings',
        decreaseLabel: 'less',
        increaseLabel: 'more',
        min: 1,
        max: 3,
      },
    })
    const [down, up] = wrapper.findAll('button')

    await up!.trigger('click')
    await down!.trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([[3], [2]])
  })

  it('stays focusable at a limit but does nothing there', async () => {
    const wrapper = mount(BaseStepper, {
      props: {
        modelValue: 3,
        label: 'Servings',
        decreaseLabel: 'less',
        increaseLabel: 'more',
        min: 1,
        max: 3,
      },
    })
    const up = wrapper.findAll('button')[1]!

    await up.trigger('click')

    expect(up.attributes('aria-disabled')).toBe('true')
    expect(up.attributes('disabled')).toBeUndefined()
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('shows the value as text if given', () => {
    const wrapper = mount(BaseStepper, {
      props: {
        modelValue: 30,
        label: 'Duration',
        decreaseLabel: 'less',
        increaseLabel: 'more',
        min: 5,
        max: 600,
        step: 5,
        valueText: '30 min',
      },
    })

    expect(wrapper.get('[aria-live="polite"]').text()).toBe('30 min')
  })
})
