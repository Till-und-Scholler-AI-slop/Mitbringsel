import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'

import BaseSearchField from '../BaseSearchField.vue'

function mountField(modelValue: string) {
  const wrapper = mount(BaseSearchField, {
    props: {
      modelValue,
      label: 'List or household',
      'onUpdate:modelValue': (value: string) => wrapper.setProps({ modelValue: value }),
    },
    global: { plugins: [createAppI18n(['en'], null)] },
    attachTo: document.body,
  })
  return wrapper
}

describe('BaseSearchField', () => {
  it('is a search field named by its label', async () => {
    const wrapper = mountField('')
    const input = wrapper.get('input')
    expect(input.attributes()).toMatchObject({
      type: 'search',
      'aria-label': 'List or household',
      placeholder: 'List or household',
    })
    expect(wrapper.find('button').exists()).toBe(false)

    await input.setValue('super')
    expect(wrapper.props('modelValue')).toBe('super')
  })

  it('empties the field and keeps the focus in it', async () => {
    const wrapper = mountField('super')
    const clear = wrapper.get('button')
    expect(clear.attributes('aria-label')).toBe('Clear search')

    await clear.trigger('click')
    expect(wrapper.props('modelValue')).toBe('')
    expect(wrapper.find('button').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('input').element)
  })
})
