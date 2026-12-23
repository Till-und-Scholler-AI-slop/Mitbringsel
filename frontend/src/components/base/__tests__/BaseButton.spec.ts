import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import BaseButton from '../BaseButton.vue'

describe('BaseButton', () => {
  it('is a plain primary button in medium size by default, so it never submits a form by accident', () => {
    const wrapper = mount(BaseButton, { slots: { default: 'Save' } })

    const button = wrapper.get('button')
    expect(button.text()).toBe('Save')
    expect(button.attributes('type')).toBe('button')
    expect(button.classes()).toContain('base-button--primary')
    expect(button.classes()).toContain('base-button--md')
  })

  it.each(['sm', 'md', 'lg'] as const)('applies the size %s', (size) => {
    const wrapper = mount(BaseButton, { props: { size } })

    expect(wrapper.get('button').classes()).toContain(`base-button--${size}`)
  })

  it.each([
    ['sm', '16px'],
    ['md', '18px'],
    ['lg', '20px'],
  ] as const)('scales the loading spinner for size %s', (size, expectedSize) => {
    const wrapper = mount(BaseButton, { props: { size, loading: true } })

    const style = wrapper.get('.spinner').attributes('style')
    expect(style).toContain(`width: ${expectedSize}`)
    expect(style).toContain(`height: ${expectedSize}`)
  })

  // Only on request: two buttons side by side must not wrap inside a word.
  it('lets a long label wrap only with `wraps`', () => {
    expect(mount(BaseButton).get('button').classes()).not.toContain('base-button--wraps')
    expect(
      mount(BaseButton, { props: { wraps: true } })
        .get('button')
        .classes(),
    ).toContain('base-button--wraps')
  })

  it('combines size and variant classes without dropping press feedback', () => {
    const classes = mount(BaseButton, {
      props: { variant: 'danger-solid', size: 'sm' },
    })
      .get('button')
      .classes()

    expect(classes).toContain('base-button--danger-solid')
    expect(classes).toContain('base-button--sm')
    expect(classes).toContain('press-inset')
  })

  it('emits clicks', async () => {
    const wrapper = mount(BaseButton)

    await wrapper.get('button').trigger('click')

    expect(wrapper.emitted('click')).toHaveLength(1)
  })

  it('cannot be clicked while loading and tells screen readers it is busy', async () => {
    const wrapper = mount(BaseButton, { props: { loading: true } })

    const button = wrapper.get('button')
    expect(button.attributes('disabled')).toBeDefined()
    expect(button.attributes('aria-busy')).toBe('true')
    expect(wrapper.find('.spinner').exists()).toBe(true)
  })

  it.each(['ghost', 'danger', 'danger-solid'] as const)('applies the variant %s', (variant) => {
    const wrapper = mount(BaseButton, { props: { variant } })

    expect(wrapper.get('button').classes()).toContain(`base-button--${variant}`)
  })

  it.each([
    ['primary', 'press-sticker'],
    ['danger', 'press-sticker'],
    ['danger-solid', 'press-inset'],
  ] as const)('gives %s the press feedback %s', (variant, press) => {
    expect(mount(BaseButton, { props: { variant } }).get('button').classes()).toContain(press)
  })

  it('gives a ghost button no press class', () => {
    const classes = mount(BaseButton, { props: { variant: 'ghost' } })
      .get('button')
      .classes()

    expect(classes).not.toContain('press-sticker')
    expect(classes).not.toContain('press-inset')
  })
})
