import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import BaseInlineError from '../BaseInlineError.vue'

describe('BaseInlineError', () => {
  it('tells the error as an alert, with a decorative icon', () => {
    const wrapper = mount(BaseInlineError, { props: { text: 'The server cannot be reached.' } })

    expect(wrapper.attributes('role')).toBe('alert')
    expect(wrapper.text()).toBe('The server cannot be reached.')
    expect(wrapper.get('svg').attributes('aria-hidden')).toBe('true')
  })

  it('is a plain line unless boxed', async () => {
    const wrapper = mount(BaseInlineError, { props: { text: 'Failed' } })
    expect(wrapper.classes()).not.toContain('inline-error--boxed')

    await wrapper.setProps({ boxed: true })

    expect(wrapper.classes()).toContain('inline-error--boxed')
  })

  it('takes class and attributes from the caller', () => {
    const wrapper = mount(BaseInlineError, {
      props: { text: 'Failed' },
      attrs: { class: 'problem', tabindex: '-1' },
    })

    expect(wrapper.classes()).toContain('problem')
    expect(wrapper.attributes('tabindex')).toBe('-1')
  })

  it('can take the focus', () => {
    const wrapper = mount(BaseInlineError, {
      props: { text: 'Failed' },
      attrs: { tabindex: '-1' },
      attachTo: document.body,
    })

    wrapper.vm.focus()

    expect(document.activeElement).toBe(wrapper.element)
    wrapper.unmount()
  })
})
