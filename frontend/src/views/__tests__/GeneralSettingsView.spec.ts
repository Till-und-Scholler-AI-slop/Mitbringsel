import { beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n, LOCALE_NAMES, SUPPORTED_LOCALES } from '@/i18n'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'

import GeneralSettingsView from '../GeneralSettingsView.vue'

let fakeStores: FakeStoresContext

beforeEach(() => {
  fakeStores = createFakeStores({ languages: ['de'] })
})

function mountView() {
  return mount(GeneralSettingsView, {
    global: { plugins: [createAppI18n(['en'], null)] },
  })
}

describe('GeneralSettingsView', () => {
  it('renders all supported locales with lang attributes and updates preferences on change', async () => {
    const setLocale = vi.spyOn(fakeStores.stores.preferences, 'setLocale')
    const wrapper = mountView()

    const select = wrapper.get('select')
    expect((select.element as HTMLSelectElement).value).toBe('de')

    const options = select.findAll('option')
    expect(options.map((o) => [o.attributes('value'), o.attributes('lang'), o.text()])).toEqual(
      SUPPORTED_LOCALES.map((code) => [code, code, LOCALE_NAMES[code]]),
    )

    await select.setValue('en')

    expect(setLocale).toHaveBeenCalledWith('en')
    expect(fakeStores.stores.preferences.locale).toBe('en')
  })

  it('reflects the active theme and updates preferences when another option is picked', async () => {
    fakeStores.stores.preferences.setTheme('light')
    const setTheme = vi.spyOn(fakeStores.stores.preferences, 'setTheme')
    const wrapper = mountView()

    const radios = wrapper.findAll('[role="radio"]')
    expect(radios.map((r) => r.attributes('aria-checked'))).toEqual(['true', 'false', 'false'])

    await radios[1]!.trigger('click')

    expect(setTheme).toHaveBeenCalledWith('dark')
    expect(fakeStores.stores.preferences.theme).toBe('dark')
  })
})
