import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import SlipPaper from '../SlipPaper.vue'

describe('SlipPaper', () => {
  it('puts the content on the paper and is a section its parent can name', () => {
    const wrapper = mount(SlipPaper, {
      attrs: { 'aria-labelledby': 'title', class: 'slip' },
      slots: { default: '<h2 id="title">Zutaten</h2>' },
    })

    expect(wrapper.element.tagName).toBe('SECTION')
    expect(wrapper.attributes('aria-labelledby')).toBe('title')
    expect(wrapper.classes()).toContain('slip')
    expect(wrapper.get('.paper h2').text()).toBe('Zutaten')
    // Tape and torn edges are only for the eye.
    const look = wrapper.findAll(':scope > :not(.paper)')
    expect(look.map((e) => e.attributes('aria-hidden'))).toEqual(['true', 'true', 'true'])
  })
})
