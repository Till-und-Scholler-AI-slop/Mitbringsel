import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'

import BaseLoadError from '../BaseLoadError.vue'

function mountError() {
  return mount(BaseLoadError, {
    props: { title: 'The list could not be loaded.', message: 'The server cannot be reached.' },
    global: { plugins: [createAppI18n(['en'], null)] },
  })
}

describe('BaseLoadError', () => {
  it('shows title and message as an alert', () => {
    const wrapper = mountError()

    const alert = wrapper.get('[role="alert"]')
    expect(alert.get('.failed-title').text()).toBe('The list could not be loaded.')
    expect(alert.text()).toContain('The server cannot be reached.')
    expect(alert.get('button').text()).toBe('Try again')
  })

  it('emits retry when the button is clicked', async () => {
    const wrapper = mountError()

    await wrapper.get('button').trigger('click')

    expect(wrapper.emitted('retry')).toHaveLength(1)
  })
})
