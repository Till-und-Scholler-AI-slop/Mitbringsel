import { afterEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'

import AccountDangerSection from '../AccountDangerSection.vue'

afterEach(() => {
  vi.restoreAllMocks()
})

function mountSection(online = true) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(online)
  return mount(AccountDangerSection, { global: { plugins: [createAppI18n(['en'], null)] } })
}

describe('AccountDangerSection', () => {
  it('explains the deletion and asks to open the dialog', async () => {
    const wrapper = mountSection()

    expect(wrapper.get('h2').text()).toBe('Delete account')
    expect(wrapper.get('button').text()).toBe('Delete account …')
    expect(wrapper.find('[role="status"]').exists()).toBe(false)

    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('open')).toHaveLength(1)
  })

  it('is locked offline and says why', async () => {
    const wrapper = mountSection(false)

    expect(wrapper.get('button').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[role="status"]').text()).toContain(
      'only works with an internet connection',
    )

    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('open')).toBeUndefined()
  })
})
