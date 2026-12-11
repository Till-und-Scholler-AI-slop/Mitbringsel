import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { makeUser } from '@/test/fixtures'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'

import AccountSettingsView from '../AccountSettingsView.vue'

let fakeStores: FakeStoresContext

beforeEach(() => {
  fakeStores = createFakeStores()
})

function mountView() {
  return mount(AccountSettingsView, {
    global: { plugins: [createAppI18n(['en'], null)] },
  })
}

describe('AccountSettingsView', () => {
  it('shows avatar initials, name, email, and the Google hint from the user profile (including cached offline)', async () => {
    const cached = makeUser({
      displayName: 'Lena Hoffmann',
      email: 'lena.hoffmann@example.com',
      avatarUrl: null,
    })
    fakeStores.storage.readMe.mockResolvedValue(cached)
    fakeStores.services.auth.getMe.mockRejectedValue(new ApiError('NETWORK'))

    await fakeStores.stores.auth.load()
    const wrapper = mountView()

    expect(fakeStores.stores.auth.fromCache).toBe(true)
    expect(wrapper.get('.avatar--initial').text()).toBe('L')
    expect(wrapper.get('.name').text()).toBe('Lena Hoffmann')
    expect(wrapper.get('.email').text()).toBe('lena.hoffmann@example.com')
    expect(wrapper.get('.hint').text()).toContain(
      'Your name and picture come from your Google account and update the next time you sign in.',
    )
  })

  it('shows a loading state when auth is still loading without a user', () => {
    createFakeStores({
      overrides: {
        auth: { status: 'loading', user: null, errorCode: null },
      },
    })
    const wrapper = mountView()

    expect(wrapper.get('[role="status"]').text()).toContain('Loading profile')
  })

  it('shows an error box and retries auth.load() when loading failed without a cached profile', async () => {
    const load = vi.fn(() => Promise.resolve())
    createFakeStores({
      overrides: {
        auth: { status: 'error', user: null, errorCode: 'NETWORK', load },
      },
    })
    const wrapper = mountView()

    const alert = wrapper.get('[role="alert"]')
    expect(alert.text()).toContain('Your profile could not be loaded.')
    expect(alert.text()).toContain('The server cannot be reached.')

    await alert.get('button').trigger('click')
    await flushPromises()

    expect(load).toHaveBeenCalledTimes(1)
  })
})
