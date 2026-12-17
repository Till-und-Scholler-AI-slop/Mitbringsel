import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import BaseLoadingState from '../BaseLoadingState.vue'

describe('BaseLoadingState', () => {
  it('shows the text with a spinner as a status', () => {
    const wrapper = mount(BaseLoadingState, { props: { text: 'Loading list …' } })

    const status = wrapper.get('[role="status"]')
    expect(status.text()).toBe('Loading list …')
    expect(status.find('.spinner').exists()).toBe(true)
  })
})
