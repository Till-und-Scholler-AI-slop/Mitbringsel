import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent } from 'vue'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { contentOf, type RecipeDraft } from '@/services/recipeContent'
import type { OutboxEntry } from '@/services/sync/outbox'
import type { UnsentReader } from '@/services/unsentData'
import { useAuthStore } from '@/stores/auth'
import { useToastsStore } from '@/stores/toasts'
import { makeNewImage, makeRecipe, makeUser } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeServices } from '@/test/stores'

import { useLogout } from '../useLogout'

let authService: FakeServices['auth']

function entry(seq: number): OutboxEntry {
  return {
    seq,
    queuedAt: 1_700_000_000_000,
    change: { kind: 'remove', itemId: `i${seq}` },
  }
}

function batch(seq: number, recipeId: string, recipeTitle: string): OutboxEntry {
  const request = { recipeId, clock: `clock-${seq}`, creates: [], updates: [] }
  return {
    seq,
    queuedAt: 1_700_000_000_000,
    change: { kind: 'addBatch', listId: 'l1', batch: request, recipeTitle },
  }
}

const SAVED = makeRecipe({ id: 'r1', title: 'Pfannkuchen' })

function draftOfSaved(title = SAVED.title): RecipeDraft {
  return {
    id: SAVED.id,
    baseSeq: SAVED.serverSeq,
    content: { ...contentOf(SAVED), title },
    editor: null,
    createdAt: '2026-01-02T10:00:00Z',
    updatedAt: '2026-01-02T10:00:00Z',
  }
}

async function setup(signedIn = true) {
  const storage: UnsentReader = {
    readOutbox: vi.fn<UnsentReader['readOutbox']>().mockResolvedValue([]),
    readRecipes: vi.fn<UnsentReader['readRecipes']>().mockResolvedValue([SAVED]),
    readRecipeDrafts: vi.fn<UnsentReader['readRecipeDrafts']>().mockResolvedValue([]),
    readRecipeImages: vi.fn<UnsentReader['readRecipeImages']>().mockResolvedValue([]),
  }
  const router = createTestRouter()
  await router.push('/')

  if (signedIn) {
    await useAuthStore().load()
  }

  let result!: ReturnType<typeof useLogout>
  const Probe = defineComponent({
    setup() {
      result = useLogout(storage)
      return () => null
    },
  })
  const wrapper = mount(Probe, {
    global: { plugins: [createAppI18n(['en'], null), router] },
  })
  return { wrapper, router, storage, ...result }
}

function setOnline(value: boolean) {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(value)
}

beforeEach(() => {
  vi.clearAllMocks()
  authService = createFakeStores().services.auth
  setOnline(true)
  authService.getMe.mockResolvedValue(makeUser({ locale: 'en' }))
  authService.logout.mockResolvedValue()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useLogout', () => {
  it('signs out immediately when nothing would be lost', async () => {
    const { router, storage, logout, confirmOpen } = await setup()

    await logout()

    expect(storage.readOutbox).toHaveBeenCalledWith('u1', { anyVersion: true })
    expect(confirmOpen.value).toBe(false)
    expect(authService.logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('login')
  })

  it('signs out immediately when the outbox is unavailable (null)', async () => {
    const { router, storage, logout, confirmOpen } = await setup()
    vi.mocked(storage.readOutbox).mockResolvedValue(null)

    await logout()

    expect(confirmOpen.value).toBe(false)
    expect(authService.logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('login')
  })

  it('signs out immediately and warns when reading the outbox fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { router, storage, logout, confirmOpen } = await setup()
    vi.mocked(storage.readOutbox).mockRejectedValue(new Error('idb broken'))

    await logout()

    expect(warn).toHaveBeenCalled()
    expect(confirmOpen.value).toBe(false)
    expect(authService.logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('login')
  })

  it('asks for confirmation when the outbox has pending entries, and stays signed in on cancel', async () => {
    const { router, storage, logout, confirmOpen, pendingCount } = await setup()
    vi.mocked(storage.readOutbox).mockResolvedValue([entry(1), entry(2)])

    await logout()

    expect(confirmOpen.value).toBe(true)
    expect(pendingCount.value).toBe(2)
    expect(authService.logout).not.toHaveBeenCalled()
    expect(router.currentRoute.value.name).toBe('home')

    confirmOpen.value = false

    expect(authService.logout).not.toHaveBeenCalled()
    expect(useAuthStore().user?.id).toBe('u1')
  })

  it('asks for confirmation when only recipe drafts would be lost', async () => {
    const { storage, logout, confirmOpen, pendingCount, unsavedDrafts } = await setup()
    vi.mocked(storage.readRecipeDrafts).mockResolvedValue([draftOfSaved('Crêpes')])

    await logout()

    expect(confirmOpen.value).toBe(true)
    expect(pendingCount.value).toBe(0)
    expect(unsavedDrafts.value).toBe(1)
    expect(authService.logout).not.toHaveBeenCalled()
  })

  it('asks for confirmation when only a recipe image would be lost', async () => {
    const { storage, logout, confirmOpen, pendingCount, unsentImages } = await setup()
    vi.mocked(storage.readRecipeImages).mockResolvedValue([
      { id: SAVED.id, waiting: makeNewImage(), attempts: [] },
    ])

    await logout()

    expect(confirmOpen.value).toBe(true)
    expect(pendingCount.value).toBe(0)
    expect(unsentImages.value).toBe(1)
    expect(authService.logout).not.toHaveBeenCalled()
  })

  it('counts pending entries and recipe drafts separately', async () => {
    const { storage, logout, confirmOpen, pendingCount, unsavedDrafts } = await setup()
    vi.mocked(storage.readOutbox).mockResolvedValue([entry(1), entry(2)])
    vi.mocked(storage.readRecipeDrafts).mockResolvedValue([draftOfSaved('Crêpes')])

    await logout()

    expect(confirmOpen.value).toBe(true)
    expect(pendingCount.value).toBe(2)
    expect(unsavedDrafts.value).toBe(1)
  })

  it('names the recipes whose ingredients are not sent yet, anew on every try', async () => {
    const { storage, logout, confirmOpen, pendingCount, unsentRecipes } = await setup()
    vi.mocked(storage.readOutbox).mockResolvedValueOnce([entry(1), batch(2, 'r1', 'Lasagne')])

    await logout()
    expect(confirmOpen.value).toBe(true)
    expect(pendingCount.value).toBe(2)
    expect(unsentRecipes.value).toEqual(['Lasagne'])
    confirmOpen.value = false

    // The batch is sent, another change is not.
    vi.mocked(storage.readOutbox).mockResolvedValueOnce([entry(1)])
    await logout()
    expect(confirmOpen.value).toBe(true)
    expect(unsentRecipes.value).toEqual([])
  })

  it('signs out immediately when a recipe draft changes nothing', async () => {
    const { storage, logout, confirmOpen } = await setup()
    vi.mocked(storage.readRecipeDrafts).mockResolvedValue([draftOfSaved()])

    await logout()

    expect(confirmOpen.value).toBe(false)
    expect(authService.logout).toHaveBeenCalledTimes(1)
  })

  it('counts again on every try, so saved drafts no longer ask', async () => {
    const { storage, logout, confirmOpen } = await setup()
    vi.mocked(storage.readRecipeDrafts).mockResolvedValueOnce([draftOfSaved('Crêpes')])

    await logout()
    expect(confirmOpen.value).toBe(true)
    confirmOpen.value = false

    await logout()
    expect(confirmOpen.value).toBe(false)
    expect(authService.logout).toHaveBeenCalledTimes(1)
  })

  it('signs out immediately and warns when reading the recipe drafts fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { storage, logout, confirmOpen } = await setup()
    vi.mocked(storage.readRecipeDrafts).mockRejectedValue(new Error('idb broken'))

    await logout()

    expect(warn).toHaveBeenCalled()
    expect(confirmOpen.value).toBe(false)
    expect(authService.logout).toHaveBeenCalledTimes(1)
  })

  it('signs out and navigates to login after confirmation', async () => {
    const { router, storage, logout, confirmOpen, confirmLogout } = await setup()
    vi.mocked(storage.readOutbox).mockResolvedValue([entry(1)])

    await logout()
    expect(confirmOpen.value).toBe(true)

    await confirmLogout()

    expect(confirmOpen.value).toBe(false)
    expect(authService.logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('login')
  })

  it('does nothing when offline', async () => {
    setOnline(false)
    const { router, storage, logout, confirmOpen } = await setup()

    await logout()

    expect(storage.readOutbox).not.toHaveBeenCalled()
    expect(authService.logout).not.toHaveBeenCalled()
    expect(confirmOpen.value).toBe(false)
    expect(useAuthStore().user?.id).toBe('u1')
    expect(router.currentRoute.value.name).toBe('home')
  })

  it('does not confirm logout once the browser goes offline', async () => {
    const { router, storage, logout, confirmOpen, confirmLogout } = await setup()
    vi.mocked(storage.readOutbox).mockResolvedValue([entry(1)])

    await logout()
    expect(confirmOpen.value).toBe(true)

    setOnline(false)
    window.dispatchEvent(new Event('offline'))
    await confirmLogout()

    expect(authService.logout).not.toHaveBeenCalled()
    expect(confirmOpen.value).toBe(true)
    expect(useAuthStore().user?.id).toBe('u1')
    expect(router.currentRoute.value.name).toBe('home')
  })

  it('stays signed in and shows a persistent error toast when logout fails with an empty outbox', async () => {
    authService.logout.mockRejectedValue(new ApiError('NETWORK'))
    const { router, logout } = await setup()

    await logout()

    expect(useAuthStore().user?.id).toBe('u1')
    expect(router.currentRoute.value.name).toBe('home')
    expect(useToastsStore().toasts).toEqual([
      expect.objectContaining({
        kind: 'error',
        timed: false,
        text: 'Signing out didn’t work. You are still signed in.',
        detail: 'The server cannot be reached.',
      }),
    ])
  })

  it('keeps the dialog open with an inline error when confirming logout fails, and succeeds on retry', async () => {
    authService.logout.mockRejectedValueOnce(new ApiError('NETWORK'))
    const { router, storage, logout, confirmOpen, error, confirmLogout } = await setup()
    vi.mocked(storage.readOutbox).mockResolvedValue([entry(1)])

    await logout()
    await confirmLogout()

    expect(confirmOpen.value).toBe(true)
    expect(error.value).toBe('The server cannot be reached.')
    expect(useToastsStore().toasts).toHaveLength(0)
    expect(useAuthStore().user?.id).toBe('u1')
    expect(router.currentRoute.value.name).toBe('home')

    authService.logout.mockResolvedValueOnce()
    await confirmLogout()

    expect(error.value).toBeNull()
    expect(confirmOpen.value).toBe(false)
    expect(useAuthStore().user).toBeNull()
    expect(router.currentRoute.value.name).toBe('login')
  })

  it('skips reading local data when nobody is signed in', async () => {
    const { router, storage, logout } = await setup(false)

    await logout()

    expect(storage.readOutbox).not.toHaveBeenCalled()
    expect(storage.readRecipeDrafts).not.toHaveBeenCalled()
    expect(authService.logout).toHaveBeenCalledTimes(1)
    expect(router.currentRoute.value.name).toBe('login')
  })
})
