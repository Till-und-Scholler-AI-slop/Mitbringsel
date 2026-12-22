import { afterEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'
import { computed, defineComponent, ref } from 'vue'

import BaseCheckbox from '../BaseCheckbox.vue'

afterEach(() => {
  document.body.innerHTML = ''
})

type Props = { modelValue: boolean; indeterminate?: boolean; disabled?: boolean }

function mountBox(props: Props, attrs: Record<string, string> = {}) {
  const wrapper = mount(BaseCheckbox, {
    props,
    attrs,
    slots: { default: 'Mehl' },
    attachTo: document.body,
  })
  return { wrapper, input: wrapper.get<HTMLInputElement>('input') }
}

/** What the box says to the browser and to the eye. */
const stateOf = (root: ParentNode) => {
  const input = root.querySelector('input')!
  return {
    checked: input.checked,
    indeterminate: input.indeterminate,
    mark: root.querySelector('.mark path')?.getAttribute('d') ?? null,
  }
}
const CHECK = 'M20 6 9 17l-5-5'
const MINUS = 'M5 12h14'

describe('BaseCheckbox', () => {
  it('is a native checkbox named by its slot', () => {
    const { wrapper, input } = mountBox({ modelValue: false })

    expect(input.attributes('type')).toBe('checkbox')
    expect(input.element.labels?.[0]?.textContent?.trim()).toBe('Mehl')
    expect(wrapper.get('.label').text()).toBe('Mehl')
  })

  it.each([
    ['off', { modelValue: false }, { checked: false, indeterminate: false, mark: null }],
    ['on', { modelValue: true }, { checked: true, indeterminate: false, mark: CHECK }],
    [
      'some of several',
      { modelValue: false, indeterminate: true },
      { checked: false, indeterminate: true, mark: MINUS },
    ],
    [
      'some of several, whatever the value',
      { modelValue: true, indeterminate: true },
      { checked: true, indeterminate: true, mark: MINUS },
    ],
  ])('shows %s', (_, props, state) => {
    const { wrapper } = mountBox(props)

    expect(stateOf(wrapper.element)).toEqual(state)
  })

  it('follows its props', async () => {
    const { wrapper } = mountBox({ modelValue: false })

    await wrapper.setProps({ modelValue: true })
    expect(stateOf(wrapper.element)).toEqual({ checked: true, indeterminate: false, mark: CHECK })
    await wrapper.setProps({ modelValue: false, indeterminate: true })
    expect(stateOf(wrapper.element)).toEqual({ checked: false, indeterminate: true, mark: MINUS })
    await wrapper.setProps({ indeterminate: false })
    expect(stateOf(wrapper.element)).toEqual({ checked: false, indeterminate: false, mark: null })
  })

  it('asks for the other value on a click, also on the label', async () => {
    const { wrapper, input } = mountBox({ modelValue: false })

    input.element.click()
    await wrapper.setProps({ modelValue: true })
    wrapper.get<HTMLElement>('.label').element.click()

    expect(wrapper.emitted('update:modelValue')).toEqual([[true], [false]])
  })

  it('stays what the parent says when it does not follow a click', async () => {
    const { wrapper, input } = mountBox({ modelValue: false })
    await wrapper.setProps({ 'onUpdate:modelValue': () => {} } as object)

    input.element.click()
    await new Promise((resolve) => setTimeout(resolve))

    expect(stateOf(wrapper.element)).toEqual({ checked: false, indeterminate: false, mark: null })
  })

  it('shows none after "some" when "all" deselects everything', async () => {
    // The value is false before and after, only "some" goes: the browser has
    // checked the box in between.
    const All = defineComponent({
      components: { BaseCheckbox },
      setup() {
        const chosen = ref(['Mehl'])
        const all = computed(() => chosen.value.length === 2)
        const some = computed(() => chosen.value.length === 1)
        const toggle = () => (chosen.value = chosen.value.length > 0 ? [] : ['Mehl', 'Eier'])
        return { all, some, toggle }
      },
      template: `<BaseCheckbox :model-value="all" :indeterminate="some" @update:model-value="toggle">Alle</BaseCheckbox>`,
    })
    const wrapper = mount(All, { attachTo: document.body })
    const click = async () => {
      wrapper.get<HTMLInputElement>('input').element.click()
      await new Promise((resolve) => setTimeout(resolve))
      return stateOf(wrapper.element)
    }
    expect(stateOf(wrapper.element).mark).toBe(MINUS)

    expect(await click()).toEqual({ checked: false, indeterminate: false, mark: null })
    expect(await click()).toEqual({ checked: true, indeterminate: false, mark: CHECK })
    expect(await click()).toEqual({ checked: false, indeterminate: false, mark: null })
  })

  it('does nothing while disabled', () => {
    const { wrapper, input } = mountBox({ modelValue: true, disabled: true })

    input.element.click()
    wrapper.get<HTMLElement>('.label').element.click()

    expect(input.element.disabled).toBe(true)
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(stateOf(wrapper.element)).toEqual({ checked: true, indeterminate: false, mark: CHECK })
  })

  it('gives attributes to the input, class and style to the whole', () => {
    const { wrapper, input } = mountBox(
      { modelValue: false },
      { 'aria-describedby': 'hint', class: 'need', style: 'order: 1' },
    )

    expect(input.attributes('aria-describedby')).toBe('hint')
    expect(input.classes()).toEqual(['box'])
    expect(input.attributes('style')).toBeUndefined()
    expect(wrapper.classes()).toContain('need')
    expect(wrapper.attributes('style')).toBe('order: 1;')
    expect(wrapper.attributes('aria-describedby')).toBeUndefined()
  })
})
