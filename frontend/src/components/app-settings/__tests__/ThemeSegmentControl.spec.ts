import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import type { Theme } from '@/types/api'

import ThemeSegmentControl from '../ThemeSegmentControl.vue'

function mountControl(modelValue: Theme = 'system') {
  return mount(ThemeSegmentControl, {
    props: {
      modelValue,
      labelledBy: 'theme-label',
      describedBy: 'theme-desc',
    },
    global: { plugins: [createAppI18n(['en'], null)] },
    attachTo: document.body,
  })
}

describe('ThemeSegmentControl', () => {
  it('renders an accessible radiogroup with roving tabindex', () => {
    const wrapper = mountControl('dark')

    const group = wrapper.get('[role="radiogroup"]')
    expect(group.attributes('aria-labelledby')).toBe('theme-label')
    expect(group.attributes('aria-describedby')).toBe('theme-desc')

    const radios = wrapper.findAll('[role="radio"]')
    expect(radios.map((r) => r.text())).toEqual(['Light', 'Dark', 'System'])
    expect(radios.map((r) => r.attributes('aria-checked'))).toEqual(['false', 'true', 'false'])
    expect(radios.map((r) => r.attributes('tabindex'))).toEqual(['-1', '0', '-1'])
    wrapper.unmount()
  })

  it('emits the clicked theme option', async () => {
    const wrapper = mountControl('system')

    await wrapper.findAll('[role="radio"]')[0]!.trigger('click')

    expect(wrapper.emitted('update:modelValue')).toEqual([['light']])
    wrapper.unmount()
  })

  it.each([
    { start: 'light', key: 'ArrowRight', want: 'dark', focusIndex: 1 },
    { start: 'system', key: 'ArrowRight', want: 'light', focusIndex: 0 },
    { start: 'light', key: 'ArrowDown', want: 'dark', focusIndex: 1 },
    { start: 'light', key: 'ArrowLeft', want: 'system', focusIndex: 2 },
    { start: 'dark', key: 'ArrowUp', want: 'light', focusIndex: 0 },
    { start: 'system', key: 'Home', want: 'light', focusIndex: 0 },
    { start: 'light', key: 'End', want: 'system', focusIndex: 2 },
  ] as const)(
    'moves selection and focus on $key from $start to $want',
    async ({ start, key, want, focusIndex }) => {
      const wrapper = mountControl(start)
      const radios = wrapper.findAll('[role="radio"]')
      const startIndex = ['light', 'dark', 'system'].indexOf(start)

      await radios[startIndex]!.trigger('keydown', { key })

      expect(wrapper.emitted('update:modelValue')).toEqual([[want]])
      expect(document.activeElement).toBe(radios[focusIndex]!.element)
      wrapper.unmount()
    },
  )
})
