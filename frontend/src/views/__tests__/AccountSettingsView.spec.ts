import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { makeUser } from '@/test/fixtures'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { MeResponse } from '@/types/api'

import AccountSettingsView from '../AccountSettingsView.vue'

let fakeStores: FakeStoresContext

beforeEach(() => {
  fakeStores = createFakeStores()
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

function mountView() {
  return mount(AccountSettingsView, {
    global: { plugins: [createAppI18n(['en'], null)] },
    attachTo: document.body,
  })
}

// Signs the fake server's user in, as the app does at startup.
async function signIn(user: MeResponse) {
  fakeStores.services.auth.getMe.mockResolvedValue(user)
  await fakeStores.stores.auth.load()
}

const resetButton = (wrapper: ReturnType<typeof mountView>) => wrapper.find('.reset-button')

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
      'Your name is the same in all your households. Your picture comes from your Google account.',
    )
  })

  it('offers the Google name only when the user chose an own name', async () => {
    await signIn(makeUser({ displayName: 'Lena', displayNameSet: false }))
    expect(resetButton(mountView()).exists()).toBe(false)

    await signIn(makeUser({ displayName: 'Leni', displayNameSet: true }))
    expect(resetButton(mountView()).exists()).toBe(true)
  })

  it('goes back to the Google name', async () => {
    await signIn(makeUser({ displayName: 'Leni', displayNameSet: true }))
    fakeStores.services.auth.resetDisplayName.mockResolvedValue(
      makeUser({ displayName: 'Lena Hoffmann', displayNameSet: false }),
    )
    const wrapper = mountView()

    await resetButton(wrapper).trigger('click')
    await flushPromises()

    expect(fakeStores.services.auth.resetDisplayName).toHaveBeenCalledTimes(1)
    expect(wrapper.get('.name').text()).toBe('Lena Hoffmann')
    expect(resetButton(wrapper).exists()).toBe(false)
  })

  it('moves the focus to "Change" when the reset button goes away', async () => {
    await signIn(makeUser({ displayName: 'Leni', displayNameSet: true }))
    fakeStores.services.auth.resetDisplayName.mockResolvedValue(
      makeUser({ displayName: 'Lena Hoffmann', displayNameSet: false }),
    )
    const wrapper = mountView()
    ;(resetButton(wrapper).element as HTMLButtonElement).focus()

    await resetButton(wrapper).trigger('click')
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('button.edit').element)
  })

  it('keeps the focus on the reset button when going back fails', async () => {
    await signIn(makeUser({ displayName: 'Leni', displayNameSet: true }))
    fakeStores.services.auth.resetDisplayName.mockRejectedValue(new ApiError('NETWORK'))
    const wrapper = mountView()
    ;(resetButton(wrapper).element as HTMLButtonElement).focus()

    await resetButton(wrapper).trigger('click')
    await flushPromises()

    expect(document.activeElement).toBe(resetButton(wrapper).element)
  })

  it('shows why going back to the Google name failed', async () => {
    await signIn(makeUser({ displayName: 'Leni', displayNameSet: true }))
    fakeStores.services.auth.resetDisplayName.mockRejectedValue(new ApiError('NETWORK'))
    const wrapper = mountView()

    await resetButton(wrapper).trigger('click')
    await flushPromises()

    expect(wrapper.get('.problem').text()).toBe('The server cannot be reached.')
    expect(wrapper.get('.name').text()).toBe('Leni')
  })

  it('opens the name dialog with the current name', async () => {
    await signIn(makeUser({ displayName: 'Lena' }))
    const wrapper = mountView()

    await wrapper.get('button.edit').trigger('click')

    expect(wrapper.get('button.edit').attributes('aria-haspopup')).toBe('dialog')
    expect(wrapper.get('button.edit').attributes('aria-label')).toBe('Change name')
    expect((document.querySelector('dialog input') as HTMLInputElement).value).toBe('Lena')
    wrapper.unmount()
  })

  it('cannot change or reset the name offline', async () => {
    await signIn(makeUser({ displayName: 'Leni', displayNameSet: true }))
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    const wrapper = mountView()
    await flushPromises()

    expect(wrapper.get('button.edit').attributes('disabled')).toBeDefined()
    expect(resetButton(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('You can only change your name with an internet connection.')

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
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
