import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent } from 'vue'

import { createAppI18n } from '@/i18n'
import type { AccountDeletionService } from '@/services/api/accountDeletion'
import { ApiError } from '@/services/api/client'
import { contentOf, type RecipeDraft } from '@/services/recipeContent'
import { useAuthStore } from '@/stores/auth'
import { makeMember, makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter, deferred } from '@/test/helpers'
import { createFakeStores, type FakeServices } from '@/test/stores'
import type { AccountDeletionPreview, Recipe } from '@/types/api'

import { useAccountDeletion, type UnsentReader } from '../useAccountDeletion'

let authService: FakeServices['auth']

const JONAS = makeMember({ userId: 'jonas', displayName: 'Jonas', role: 'admin' })
const SOPHIE = makeMember({ userId: 'sophie', displayName: 'Sophie' })

const WITH_GROUPS: AccountDeletionPreview = {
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
  leaves: [],
}

const SOPHIE_ONLY: AccountDeletionPreview = {
  ...WITH_GROUPS,
  transfers: [
    {
      groupId: 'g1',
      groupName: 'WG Kaiserstraße',
      listCount: 3,
      members: [SOPHIE],
      suggestedSuccessorId: 'sophie',
    },
  ],
}

const SAVED = makeRecipe({ id: 'r1', title: 'Pfannkuchen' })

function draftOf(recipe: Recipe, title = recipe.title): RecipeDraft {
  return {
    id: recipe.id,
    baseSeq: recipe.serverSeq,
    content: { ...contentOf(recipe), title },
    editor: null,
    createdAt: '2026-01-02T10:00:00Z',
    updatedAt: '2026-01-02T10:00:00Z',
  }
}

function setOnline(value: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value)
}

async function setup(
  previews: AccountDeletionPreview[] = [WITH_GROUPS],
  pending = 0,
  local: { recipes?: Recipe[]; drafts?: RecipeDraft[] } = {},
) {
  const queue = [...previews]
  const service = {
    getPreview: vi.fn<AccountDeletionService['getPreview']>(() =>
      Promise.resolve(queue.length > 1 ? queue.shift()! : queue[0]!),
    ),
  }
  const storage: UnsentReader = {
    readOutbox: vi
      .fn<UnsentReader['readOutbox']>()
      .mockResolvedValue(Array.from({ length: pending }, (_, seq) => ({ seq }) as never)),
    readRecipes: vi.fn<UnsentReader['readRecipes']>().mockResolvedValue(local.recipes ?? null),
    readRecipeDrafts: vi
      .fn<UnsentReader['readRecipeDrafts']>()
      .mockResolvedValue(local.drafts ?? null),
  }
  const router = createTestRouter()
  await router.push('/settings/account')
  await useAuthStore().load()

  let result!: ReturnType<typeof useAccountDeletion>
  const Probe = defineComponent({
    setup() {
      result = useAccountDeletion(service, storage)
      return () => null
    },
  })
  mount(Probe, { global: { plugins: [createAppI18n(['en'], null), router] } })
  return { service, storage, router, d: result }
}

beforeEach(() => {
  vi.clearAllMocks()
  authService = createFakeStores().services.auth
  setOnline(true)
  authService.getMe.mockResolvedValue(makeUser({ locale: 'en' }))
  authService.deleteMe.mockResolvedValue()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useAccountDeletion', () => {
  it('loads the preview and selects the suggestions when opened', async () => {
    const { d } = await setup()

    d.open()
    expect(d.phase.value).toBe('loading')
    await flushPromises()

    expect(d.phase.value).toBe('ready')
    expect(d.preview.value).toEqual(WITH_GROUPS)
    expect({ ...d.selection }).toEqual({ g1: 'jonas' })
  })

  it('counts the unsent changes of the signed-in user', async () => {
    const { d, storage } = await setup([WITH_GROUPS], 3)

    d.open()
    await flushPromises()

    expect(storage.readOutbox).toHaveBeenCalledWith('u1')
    expect(d.pendingCount.value).toBe(3)
  })

  it('treats an unreadable outbox as empty', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { d, storage } = await setup()
    vi.mocked(storage.readOutbox).mockRejectedValue(new Error('idb'))

    d.open()
    await flushPromises()

    expect(d.phase.value).toBe('ready')
    expect(d.pendingCount.value).toBe(0)
    expect(warn).toHaveBeenCalled()
  })

  it('counts the recipe drafts that change something', async () => {
    const other = makeRecipe({ id: 'r2', title: 'Linsensuppe' })
    const neverSaved = { ...draftOf(makeRecipe({ id: 'r3' })), baseSeq: null }
    const { d, storage } = await setup([WITH_GROUPS], 0, {
      recipes: [SAVED, other],
      // Edited, opened and left as it was, never saved, and of a recipe
      // deleted elsewhere (not stored any more).
      drafts: [
        draftOf(SAVED, 'Pfannkuchen mit Apfel'),
        draftOf(other),
        neverSaved,
        draftOf(makeRecipe({ id: 'r4' })),
      ],
    })

    d.open()
    await flushPromises()

    expect(storage.readRecipeDrafts).toHaveBeenCalledWith('u1')
    expect(storage.readRecipes).toHaveBeenCalledWith('u1')
    expect(d.unsavedDrafts.value).toBe(3)
    expect(d.pendingCount.value).toBe(0)
  })

  it('treats unreadable recipe drafts as none', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { d, storage } = await setup([WITH_GROUPS], 2)
    vi.mocked(storage.readRecipeDrafts).mockRejectedValue(new Error('idb'))

    d.open()
    await flushPromises()

    expect(d.phase.value).toBe('ready')
    expect(d.unsavedDrafts.value).toBe(0)
    expect(d.pendingCount.value).toBe(2)
    expect(warn).toHaveBeenCalled()
  })

  it('shows a load error and loads again on retry', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { d, service } = await setup()
    service.getPreview.mockRejectedValueOnce(new ApiError('NETWORK'))

    d.open()
    await flushPromises()
    expect(d.phase.value).toBe('loadError')
    expect(d.canDelete.value).toBe(false)

    await d.load()
    expect(d.phase.value).toBe('ready')
  })

  it('does not ask the server while offline and loads once back online', async () => {
    setOnline(false)
    const { d, service } = await setup()

    d.open()
    await flushPromises()
    expect(service.getPreview).not.toHaveBeenCalled()
    expect(d.phase.value).toBe('loadError')

    setOnline(true)
    window.dispatchEvent(new Event('online'))
    await flushPromises()

    expect(service.getPreview).toHaveBeenCalledTimes(1)
    expect(d.phase.value).toBe('ready')
  })

  it('needs the confirmation word of the current language, in any case', async () => {
    const { d } = await setup()
    d.open()
    await flushPromises()
    expect(d.canDelete.value).toBe(false)

    d.confirmText.value = 'löschen'
    expect(d.canDelete.value).toBe(false)
    d.confirmText.value = '  Delete '
    expect(d.canDelete.value).toBe(true)
  })

  it('cannot delete while offline', async () => {
    const { d } = await setup()
    d.open()
    await flushPromises()
    d.confirmText.value = 'delete'

    setOnline(false)
    window.dispatchEvent(new Event('offline'))

    expect(d.canDelete.value).toBe(false)
  })

  it('sends the choice and goes to the login page', async () => {
    const { d, router } = await setup()
    d.open()
    await flushPromises()
    d.selection.g1 = 'sophie'
    d.confirmText.value = 'delete'

    await d.submit()

    expect(authService.deleteMe).toHaveBeenCalledWith({
      successors: [{ groupId: 'g1', userId: 'sophie' }],
      deleteGroupIds: ['g2'],
    })
    expect(router.currentRoute.value.name).toBe('login')
    expect(router.currentRoute.value.query).toEqual({ reason: 'account_deleted' })
  })

  it('sends only once on a double click', async () => {
    const { d } = await setup()
    d.open()
    await flushPromises()
    d.confirmText.value = 'delete'
    const pending = deferred<void>()
    authService.deleteMe.mockReturnValue(pending.promise)

    const first = d.submit()
    const second = d.submit()
    expect(d.phase.value).toBe('sending')
    pending.resolve()
    await Promise.all([first, second])

    expect(authService.deleteMe).toHaveBeenCalledTimes(1)
  })

  it('does not send without the confirmation', async () => {
    const { d } = await setup()
    d.open()
    await flushPromises()

    await d.submit()

    expect(authService.deleteMe).not.toHaveBeenCalled()
  })

  it('keeps the input and shows the error when sending fails', async () => {
    const { d, router } = await setup()
    d.open()
    await flushPromises()
    d.confirmText.value = 'delete'
    authService.deleteMe.mockRejectedValue(new ApiError('INTERNAL_ERROR', 500))

    await d.submit()

    expect(d.phase.value).toBe('ready')
    expect(d.sendError.value).toContain('did not work')
    expect(d.confirmText.value).toBe('delete')
    expect(router.currentRoute.value.name).toBe('settings-account')
  })

  it('reloads on 409, shows what changed and asks for the confirmation again', async () => {
    const { d, service } = await setup([WITH_GROUPS, SOPHIE_ONLY])
    d.open()
    await flushPromises()
    d.confirmText.value = 'delete'
    authService.deleteMe.mockRejectedValueOnce(new ApiError('ACCOUNT_DELETION_OUTDATED', 409))
    service.getPreview.mockResolvedValue(SOPHIE_ONLY)

    await d.submit()
    await flushPromises()

    expect(d.phase.value).toBe('ready')
    expect(d.confirmText.value).toBe('')
    expect(d.sendError.value).toBeNull()
    expect({ ...d.selection }).toEqual({ g1: 'sophie' })
    expect(d.changes.value).toEqual([
      {
        kind: 'successorLeft',
        groupId: 'g1',
        groupName: 'WG Kaiserstraße',
        formerName: 'Jonas',
        suggestedName: 'Sophie',
      },
    ])
    expect([...d.changedGroupIds.value]).toEqual(['g1'])
  })

  it('shows the changes after a failed reload once the retry works', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { d, service } = await setup()
    d.open()
    await flushPromises()
    d.confirmText.value = 'delete'
    authService.deleteMe.mockRejectedValueOnce(new ApiError('ACCOUNT_DELETION_OUTDATED', 409))
    service.getPreview.mockRejectedValueOnce(new ApiError('NETWORK'))
    service.getPreview.mockResolvedValue(SOPHIE_ONLY)

    await d.submit()
    expect(d.phase.value).toBe('loadError')

    await d.load()
    expect(d.phase.value).toBe('ready')
    expect(d.changes.value.map((change) => change.kind)).toEqual(['successorLeft'])
  })

  it('forgets everything when closed and ignores a late answer', async () => {
    const { d, service } = await setup()
    const pending = deferred<AccountDeletionPreview>()
    service.getPreview.mockReturnValue(pending.promise)

    d.open()
    d.close()
    pending.resolve(WITH_GROUPS)
    await flushPromises()

    expect(d.preview.value).toBeNull()
    expect(d.phase.value).toBe('loading')
  })
})
