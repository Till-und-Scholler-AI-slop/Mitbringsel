import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'

import { ApiError } from '@/services/api/client'
import { emptyRecipeContent, type RecipeDraft } from '@/services/recipeContent'
import type { OutboxEntry } from '@/services/sync/outbox'
import { useAuthStore } from '@/stores/auth'
import { makeMember, makeNewImage, makeUser } from '@/test/fixtures'
import { createTestRouter, deferred, mountDialog } from '@/test/helpers'
import { createFakeStores, type FakeServices } from '@/test/stores'
import type { AccountDeletionPreview } from '@/types/api'

import AccountDeletionDialog from '../AccountDeletionDialog.vue'

const getPreview = vi.fn<() => Promise<AccountDeletionPreview>>()
const readOutbox = vi.fn()
const readRecipes = vi.fn()
const readRecipeDrafts = vi.fn()
const readRecipeImages = vi.fn()

vi.mock('@/services/api/accountDeletion', () => ({
  accountDeletionService: { getPreview: () => getPreview() },
}))
vi.mock('@/services/storage/localData', () => ({
  localData: {
    readOutbox: (userId: string) => readOutbox(userId),
    readRecipes: (userId: string) => readRecipes(userId),
    readRecipeDrafts: (userId: string) => readRecipeDrafts(userId),
    readRecipeImages: (userId: string) => readRecipeImages(userId),
  },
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

// A recipe never saved: its draft always changes something.
function newDraft(id: string): RecipeDraft {
  return {
    id,
    baseSeq: null,
    content: { ...emptyRecipeContent(), title: 'Linsensuppe' },
    editor: null,
    createdAt: '2026-01-02T10:00:00Z',
    updatedAt: '2026-01-02T10:00:00Z',
  }
}

function change(seq: number): OutboxEntry {
  return { seq, queuedAt: 1, change: { kind: 'remove', itemId: `i${seq}` } }
}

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
  readRecipes.mockResolvedValue([])
  readRecipeDrafts.mockResolvedValue([])
  readRecipeImages.mockResolvedValue([])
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

  it('says that the recipes go too, with and without a household', async () => {
    const recipesLine = 'Your recipes are deleted, including for everyone who can see them'

    const { wrapper } = await openDialog()
    expect(wrapper.text()).toContain(recipesLine)
    // Not at once everywhere: others may have saved them on their device.
    expect(wrapper.text()).toContain('they only disappear with the next connection')
    expect(wrapper.text()).toContain('activity in the lists stay visible')
    wrapper.unmount()

    getPreview.mockResolvedValue(EMPTY)
    const solo = await openDialog()
    expect(solo.wrapper.text()).toContain(recipesLine)
  })

  it('has a short text without any household', async () => {
    getPreview.mockResolvedValue(EMPTY)

    const { wrapper } = await openDialog()

    expect(wrapper.text()).toContain('Your account and your profile are deleted.')
    expect(wrapper.text()).not.toContain('Who takes over')
    expect(wrapper.text()).not.toContain('You leave all households.')
  })

  it('warns about unsent changes', async () => {
    readOutbox.mockResolvedValue([change(1), change(2), change(3)])

    const { wrapper } = await openDialog()

    expect(wrapper.get('.outbox').text()).toContain('3 changes have not been sent yet')
  })

  it('warns about unsaved recipe drafts without the hint to wait', async () => {
    readRecipeDrafts.mockResolvedValue([newDraft('r9')])

    const { wrapper } = await openDialog()

    const box = wrapper.get('.outbox').text()
    expect(box).toContain('1 unsaved recipe draft on this device is deleted too.')
    expect(box).not.toContain('not been sent')
    expect(box).not.toContain('All synced')
  })

  it('warns about a recipe image that is not sent yet', async () => {
    readRecipeImages.mockResolvedValue([{ id: 'r1', waiting: makeNewImage(), attempts: [] }])

    const { wrapper } = await openDialog()

    expect(wrapper.findAll('.outbox-text > *').map((line) => line.text())).toEqual([
      '1 recipe picture on this device that has not been sent yet is deleted too.',
    ])
  })

  it('names unsent changes and unsaved drafts together', async () => {
    readOutbox.mockResolvedValue([change(1)])
    readRecipeDrafts.mockResolvedValue([newDraft('r8'), newDraft('r9')])

    const { wrapper } = await openDialog()

    const box = wrapper.get('.outbox').text()
    expect(box).toContain('1 change has not been sent yet')
    expect(box).toContain('All synced')
    expect(box).toContain('2 unsaved recipe drafts on this device are deleted too.')
  })

  it('names the recipes among the unsent changes, before the hint and the drafts', async () => {
    const request = { recipeId: 'r1', clock: 'clock-2', creates: [], updates: [] }
    readOutbox.mockResolvedValue([
      change(1),
      {
        seq: 2,
        queuedAt: 1,
        change: { kind: 'addBatch', listId: 'l1', batch: request, recipeTitle: 'Lasagne' },
      } satisfies OutboxEntry,
    ])
    readRecipeDrafts.mockResolvedValue([newDraft('r9')])

    const { wrapper } = await openDialog()

    expect(wrapper.findAll('.outbox-text > *').map((line) => line.text())).toEqual([
      '2 changes have not been sent yet and will be lost.',
      'This includes the ingredients of “Lasagne”.',
      'If you want to keep them, wait until “All synced” is shown.',
      '1 unsaved recipe draft on this device is deleted too.',
    ])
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
