import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

import { ApiError } from '@/services/api/client'
import { useAuthStore } from '@/stores/auth'
import { makeUser } from '@/test/fixtures'
import { openDialog } from '@/test/helpers'
import { createFakeStores, type FakeServices } from '@/test/stores'

import DisplayNameDialog from '../DisplayNameDialog.vue'

let service: FakeServices['auth']

const ANNA = makeUser({ id: 'user-1', displayName: 'Anna Schäfer', displayNameSet: false })

beforeEach(async () => {
  vi.clearAllMocks()
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  const fake = createFakeStores({ userId: 'user-1' })
  service = fake.services.auth
  service.getMe.mockResolvedValue(ANNA)
  await fake.stores.auth.load()
})

afterEach(() => {
  vi.restoreAllMocks()
})

const mountDialog = () => openDialog(DisplayNameDialog)
const input = (wrapper: Awaited<ReturnType<typeof mountDialog>>) =>
  wrapper.get('input').element as HTMLInputElement

describe('DisplayNameDialog', () => {
  it('starts with the current name', async () => {
    const wrapper = await mountDialog()

    expect(input(wrapper).value).toBe('Anna Schäfer')
    expect(input(wrapper).hasAttribute('maxlength')).toBe(false)
  })

  it('saves the normalised name and closes', async () => {
    service.setDisplayName.mockResolvedValue({ ...ANNA, displayName: 'Anni', displayNameSet: true })
    const wrapper = await mountDialog()

    await wrapper.get('input').setValue('  An\u00A0 ni  ')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(service.setDisplayName).toHaveBeenCalledWith({ displayName: 'An ni' })
    expect(wrapper.props('open')).toBe(false)
  })

  it('sends the name composed (NFC)', async () => {
    service.setDisplayName.mockResolvedValue({ ...ANNA, displayNameSet: true })
    const wrapper = await mountDialog()

    await wrapper.get('input').setValue('Ame\u0301lie')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(service.setDisplayName).toHaveBeenCalledWith({ displayName: 'Am\u00E9lie' })
  })

  it('closes without a request when the name did not change', async () => {
    const wrapper = await mountDialog()

    await wrapper.get('input').setValue(' Anna   Schäfer ')
    await wrapper.get('form').trigger('submit')

    expect(service.setDisplayName).not.toHaveBeenCalled()
    expect(wrapper.props('open')).toBe(false)
  })

  it('does not save an untouched Google name that is not normalised', async () => {
    useAuthStore().user = { ...ANNA, displayName: 'Anna  Scha\u0308fer' }
    const wrapper = await mountDialog()

    await wrapper.get('form').trigger('submit')

    expect(service.setDisplayName).not.toHaveBeenCalled()
    expect(wrapper.props('open')).toBe(false)
  })

  it('counts the name as it is saved', async () => {
    const wrapper = await mountDialog()
    const counter = () => wrapper.get('.counter')

    await wrapper.get('input').setValue('Anna' + ' '.repeat(40) + 'B')
    expect(counter().text()).toBe('6/40')
    expect(counter().classes()).not.toContain('counter--over')

    // Decomposed accents, e.g. copied on macOS.
    await wrapper.get('input').setValue('e\u0301'.repeat(25))
    expect(counter().text()).toBe('25/40')
    expect(counter().classes()).not.toContain('counter--over')
  })

  it('says by how many characters to shorten, counting an emoji once', async () => {
    const wrapper = await mountDialog()

    await wrapper.get('input').setValue('🍎'.repeat(40))
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)

    await wrapper.get('input').setValue('🍎'.repeat(42))

    expect(wrapper.get('[role="alert"]').text()).toBe(
      'The name can have at most 40 characters. Please shorten it by 2 characters.',
    )
    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
  })

  it('refuses invisible characters instead of removing them', async () => {
    const wrapper = await mountDialog()

    await wrapper.get('input').setValue('\u3164')

    expect(wrapper.get('[role="alert"]').text()).toBe(
      'The name contains invisible or control characters. Please remove them.',
    )
    await wrapper.get('form').trigger('submit')
    expect(service.setDisplayName).not.toHaveBeenCalled()
  })

  it('asks for a name when the field is left empty', async () => {
    const wrapper = await mountDialog()

    await wrapper.get('input').setValue('   ')
    await wrapper.get('input').trigger('blur')

    expect(wrapper.get('[role="alert"]').text()).toBe('Enter a name.')
  })

  it('shows the error of the server and stays open', async () => {
    service.setDisplayName.mockRejectedValue(new ApiError('DISPLAY_NAME_INVALID', 400))
    const wrapper = await mountDialog()

    await wrapper.get('input').setValue('Anni')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toBe(
      'Your name must be 1 to 40 characters long and must not contain invisible characters.',
    )
    expect(wrapper.props('open')).toBe(true)
  })

  it('cannot save offline', async () => {
    const wrapper = await mountDialog()
    await wrapper.get('input').setValue('Anni')

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    window.dispatchEvent(new Event('offline'))
    await flushPromises()

    expect(wrapper.get('button[type="submit"]').attributes('disabled')).toBeDefined()
    expect(wrapper.text()).toContain('Requires an internet connection.')
    await wrapper.get('form').trigger('submit')
    expect(service.setDisplayName).not.toHaveBeenCalled()

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
  })
})
