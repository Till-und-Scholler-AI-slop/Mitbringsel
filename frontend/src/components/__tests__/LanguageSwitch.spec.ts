import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { createFakeStores } from '@/test/stores'

import LanguageSwitch from '../LanguageSwitch.vue'

function mountSwitch() {
  const { pinia, stores, services } = createFakeStores()
  stores.preferences.setLocale('de')
  const i18n = createAppI18n(['de'], null)
  const wrapper = mount(LanguageSwitch, { global: { plugins: [pinia, i18n] } })
  return { wrapper, preferences: stores.preferences, services }
}

describe('LanguageSwitch', () => {
  it('marks the active language as pressed', () => {
    const { wrapper } = mountSwitch()

    const [de, en] = wrapper.findAll('button')
    expect(de?.attributes('aria-pressed')).toBe('true')
    expect(en?.attributes('aria-pressed')).toBe('false')
    expect(en?.attributes('aria-label')).toBe('English')
  })

  it('switches the language through the preferences store', async () => {
    const { wrapper, preferences, services } = mountSwitch()

    await wrapper.get('button[lang="en"]').trigger('click')

    expect(preferences.locale).toBe('en')
    const [de, en] = wrapper.findAll('button')
    expect(de?.attributes('aria-pressed')).toBe('false')
    expect(en?.attributes('aria-pressed')).toBe('true')
    expect(services.auth.updateMe).not.toHaveBeenCalled()
  })
})
