import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

import { ApiError } from '@/services/api/client'
import { useAuthStore } from '@/stores/auth'
import { makeMember, makeUser } from '@/test/fixtures'
import { createTestRouter, deferred, mountDialog } from '@/test/helpers'
import { createFakeStores, type FakeServices } from '@/test/stores'
import type { AccountDeletionPreview } from '@/types/api'

import AccountDeletionDialog from '../AccountDeletionDialog.vue'

const getPreview = vi.fn<() => Promise<AccountDeletionPreview>>()
const readOutbox = vi.fn()

vi.mock('@/services/api/accountDeletion', () => ({
  accountDeletionService: { getPreview: () => getPreview() },
}))
vi.mock('@/services/storage/localData', () => ({
  localData: { readOutbox: (userId: string) => readOutbox(userId) },
}))

let authService: FakeServices['auth']

const JONAS = makeMember({ userId: 'jonas', displayName: 'Jonas', role: 'admin' })
const SOPHIE = makeMember({ userId: 'sophie', displayName: 'Sophie' })

const SHARED: AccountDeletionPreview = {
  transfers: [
    {
      groupId: 'g1',
      groupName: 'WG Kaiserstraße',
      listCount: 3,
      members: [JONAS, SOPHIE],
      suggestedSuccessorId: 'jonas',
    },
  ],
  deletions: [{ groupId: 'g2', groupName: 'Ferienhaus', listCount: 2 }],
  leaves: [{ groupId: 'g3', groupName: 'Kletterteam', role: 'admin' }],
}

const WITHOUT_JONAS = {
  ...SHARED,
  transfers: [{ ...SHARED.transfers[0]!, members: [SOPHIE], suggestedSuccessorId: 'sophie' }],
}

const EMPTY: AccountDeletionPreview = { transfers: [], deletions: [], leaves: [] }

function setOnline(value: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value)
}

async function openDialog() {
  const router = createTestRouter()
  await router.push('/settings/account')
  await useAuthStore().load()
  const wrapper = mountDialog(AccountDeletionDialog, {
    props: { open: false },
    router,
  })
  await wrapper.setProps({ open: true })
  await flushPromises()
  return { wrapper, router }
}

const confirmButton = (wrapper: Awaited<ReturnType<typeof openDialog>>['wrapper']) =>
  wrapper.get('button[type="submit"]')

beforeEach(() => {
  vi.clearAllMocks()
  authService = createFakeStores().services.auth
  setOnline(true)
  authService.getMe.mockResolvedValue(makeUser({ locale: 'en' }))
  authService.deleteMe.mockResolvedValue()
  getPreview.mockResolvedValue(SHARED)
  readOutbox.mockResolvedValue([])
})

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('AccountDeletionDialog', () => {
  it('shows a spinner box while the households load', async () => {
    getPreview.mockReturnValue(deferred<AccountDeletionPreview>().promise)

    const { wrapper } = await openDialog()

    expect(wrapper.get('.loading').text()).toContain('Loading your households')
    expect(confirmButton(wrapper).attributes('disabled')).toBeDefined()
  })

  it('shows a load error with a retry that loads again', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    getPreview.mockRejectedValueOnce(new ApiError('NETWORK'))
    const { wrapper } = await openDialog()

    expect(wrapper.get('[role="alert"]').text()).toContain('could not be loaded')
    expect(confirmButton(wrapper).attributes('disabled')).toBeDefined()

    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('WG Kaiserstraße')
  })

  it('shows the households, the deletions and the leaves', async () => {
    const { wrapper } = await openDialog()

    expect(wrapper.text()).toContain('What happens when you delete')
    expect(wrapper.text()).toContain('Who takes over your households?')
    expect(wrapper.text()).toContain('WG Kaiserstraße')
    expect(wrapper.text()).toContain('Ferienhaus')
    expect(wrapper.text()).toContain('with 2 lists and all items')
    expect(wrapper.text()).toContain('You leave')
    expect(wrapper.text()).toContain('Kletterteam')
    expect(wrapper.text()).toContain('Type “delete” to confirm')
    expect(confirmButton(wrapper).attributes('disabled')).toBeDefined()
  })

  it('has a short text without any household', async () => {
    getPreview.mockResolvedValue(EMPTY)

    const { wrapper } = await openDialog()

    expect(wrapper.text()).toContain('Your account and your profile are deleted.')
    expect(wrapper.text()).not.toContain('Who takes over')
    expect(wrapper.text()).not.toContain('You leave all households.')
  })

  it('warns about unsent changes', async () => {
    readOutbox.mockResolvedValue([{ seq: 1 }, { seq: 2 }, { seq: 3 }])

    const { wrapper } = await openDialog()

    expect(wrapper.get('.outbox').text()).toContain('3 changes have not been sent yet')
  })

  it('has no outbox warning when everything is sent', async () => {
    const { wrapper } = await openDialog()

    expect(wrapper.find('.outbox').exists()).toBe(false)
  })

  it('unlocks the button once the word is typed', async () => {
    const { wrapper } = await openDialog()

    await wrapper.get('input[type="text"]').setValue('delet')
    expect(confirmButton(wrapper).attributes('disabled')).toBeDefined()

    await wrapper.get('input[type="text"]').setValue('Delete')
    expect(confirmButton(wrapper).attributes('disabled')).toBeUndefined()
  })

  it('deletes with the chosen successor and goes to the login page', async () => {
    const { wrapper, router } = await openDialog()
    await wrapper.get('.chosen button').trigger('click')
    await wrapper.findAll('input[type="radio"]')[1]!.setValue(true)
    await wrapper.get('input[type="text"]').setValue('delete')

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(authService.deleteMe).toHaveBeenCalledWith({
      successors: [{ groupId: 'g1', userId: 'sophie' }],
      deleteGroupIds: ['g2'],
    })
    expect(router.currentRoute.value.fullPath).toBe('/login?reason=account_deleted')
  })

  it('locks the dialog while sending', async () => {
    const pending = deferred<void>()
    authService.deleteMe.mockReturnValue(pending.promise)
    const { wrapper } = await openDialog()
    await wrapper.get('input[type="text"]').setValue('delete')

    await wrapper.get('form').trigger('submit')

    expect(confirmButton(wrapper).text()).toBe('Deleting …')
    expect(confirmButton(wrapper).attributes('disabled')).toBeDefined()
    expect(wrapper.get('.cancel').attributes('disabled')).toBeDefined()
    expect(wrapper.get('button[aria-label="Close"]').attributes('disabled')).toBeDefined()
    await wrapper.get('dialog').trigger('click')
    expect(wrapper.get('dialog').attributes('open')).toBeDefined()
    pending.resolve()
  })

  it('marks what changed after the server found the data outdated', async () => {
    const { wrapper } = await openDialog()
    await wrapper.get('input[type="text"]').setValue('delete')
    authService.deleteMe.mockRejectedValueOnce(new ApiError('ACCOUNT_DELETION_OUTDATED', 409))
    getPreview.mockResolvedValue(WITHOUT_JONAS)

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    const note = wrapper.get('.changed')
    expect(note.text()).toContain('Something has changed in the meantime')
    expect(note.text()).toContain(
      'Jonas is no longer a member of “WG Kaiserstraße”. Sophie is suggested now.',
    )
    expect(wrapper.get('.card--changed').text()).toContain('Changed')
    expect((wrapper.get('input[type="text"]').element as HTMLInputElement).value).toBe('')
    expect(confirmButton(wrapper).attributes('disabled')).toBeDefined()
  })

  it('still shows the notice when the comparison finds nothing specific', async () => {
    const { wrapper } = await openDialog()
    await wrapper.get('input[type="text"]').setValue('delete')
    authService.deleteMe.mockRejectedValueOnce(new ApiError('ACCOUNT_DELETION_OUTDATED', 409))
    getPreview.mockResolvedValue({ ...SHARED })

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('.changed').text()).toContain('Your households have changed.')
    expect(document.activeElement).toBe(wrapper.get('.changed').element)
    expect((wrapper.get('input[type="text"]').element as HTMLInputElement).value).toBe('')
  })

  it('explains that the user now owns a household they only left', async () => {
    getPreview.mockResolvedValue({
      transfers: [],
      deletions: [],
      leaves: [{ groupId: 'g1', groupName: 'Familie', role: 'admin' }],
    })
    const { wrapper } = await openDialog()
    await wrapper.get('input[type="text"]').setValue('delete')
    authService.deleteMe.mockRejectedValueOnce(new ApiError('ACCOUNT_DELETION_OUTDATED', 409))
    getPreview.mockResolvedValue({
      transfers: [{ ...SHARED.transfers[0]!, groupId: 'g1', groupName: 'Familie' }],
      deletions: [],
      leaves: [],
    })

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('.changed').text()).toContain('You are the founder of “Familie” now.')
    expect(wrapper.get('.card--changed').text()).toContain('Familie')
  })

  it('moves the focus to the error when deleting fails', async () => {
    const { wrapper } = await openDialog()
    await wrapper.get('input[type="text"]').setValue('delete')
    authService.deleteMe.mockRejectedValue(new ApiError('INTERNAL_ERROR', 500))

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('.problem').element)
  })

  it('styles the confirm field on a wrapper once the word is right', async () => {
    const { wrapper } = await openDialog()
    expect(wrapper.get('.confirm-field').classes()).not.toContain('confirm--ok')

    await wrapper.get('input[type="text"]').setValue('delete')

    expect(wrapper.get('.confirm-field').classes()).toContain('confirm--ok')
    expect(wrapper.get('.confirm-field').text()).toContain('Confirmed')
  })

  it('keeps everything and shows the problem when deleting fails', async () => {
    const { wrapper, router } = await openDialog()
    await wrapper.get('input[type="text"]').setValue('delete')
    authService.deleteMe.mockRejectedValue(new ApiError('INTERNAL_ERROR', 500))

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('.problem').text()).toContain('Your account and your data are unchanged')
    expect((wrapper.get('input[type="text"]').element as HTMLInputElement).value).toBe('delete')
    expect(router.currentRoute.value.name).toBe('settings-account')
  })

  it('says that deleting needs a connection when offline', async () => {
    setOnline(false)

    const { wrapper } = await openDialog()

    expect(wrapper.get('[role="status"]').text()).toContain(
      'only works with an internet connection',
    )
    expect(confirmButton(wrapper).attributes('disabled')).toBeDefined()
  })

  it('forgets its state when closed', async () => {
    const { wrapper } = await openDialog()
    await wrapper.get('input[type="text"]').setValue('delete')

    await wrapper.setProps({ open: false })
    await wrapper.setProps({ open: true })
    await flushPromises()

    expect((wrapper.get('input[type="text"]').element as HTMLInputElement).value).toBe('')
  })
})
