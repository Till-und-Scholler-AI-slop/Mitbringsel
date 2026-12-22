import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, disposePinia, setActivePinia, type Pinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'

import { LOCALE_STORAGE_KEY, type Locale } from '@/i18n'
import { authService as realAuthService, type AuthService } from '@/services/api/auth'
import { ApiError } from '@/services/api/client'
import { THEME_STORAGE_KEY, type PendingPreferences, type Theme } from '@/services/preferences'
import { createFakeServerEvents } from '@/services/sync/__tests__/fakeServerEvents'
import { defineAuthStore, type LocalProfile } from '@/stores/auth'
import { makeUser } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import { createFakePreferencesStorage } from '@/test/stores'
import type { MeResponse, UpdateMeRequest } from '@/types/api'

import { definePreferencesStore, PREFERENCES_RETRY_MS } from '../preferences'

function createFakeLocal(initial: MeResponse | null = null): LocalProfile {
  let stored = initial
  return {
    readMe: vi.fn(() => Promise.resolve(stored)),
    claim: vi.fn((me: MeResponse) => {
      stored = me
      return Promise.resolve()
    }),
    clear: vi.fn(() => {
      stored = null
      return Promise.resolve()
    }),
  }
}

interface SetupOptions {
  languages?: readonly string[]
  storedLocale?: Locale | null
  storedTheme?: Theme | null
  pending?: PendingPreferences | null
  cachedMe?: MeResponse | null
  serverMe?: MeResponse | null
}

let activePinia: Pinia | null = null

function setup(options: SetupOptions = {}) {
  const pinia = createPinia()
  setActivePinia(pinia)
  activePinia = pinia

  const events = createFakeServerEvents()
  const storage = createFakePreferencesStorage({
    locale: options.storedLocale,
    theme: options.storedTheme,
    pending: options.pending,
  })
  const local = createFakeLocal(options.cachedMe ?? null)

  let serverMe = options.serverMe ?? null
  const authService = {
    getMe: vi.fn(() =>
      serverMe ? Promise.resolve(serverMe) : Promise.reject(new ApiError('UNAUTHENTICATED', 401)),
    ),
    updateMe: vi.fn((body: UpdateMeRequest) => {
      const base = serverMe ?? makeUser()
      serverMe = {
        ...base,
        ...(body.locale !== undefined ? { locale: body.locale } : {}),
        ...(body.theme !== undefined ? { theme: body.theme } : {}),
        preferencesSet: true,
      }
      return Promise.resolve(serverMe)
    }),
    devLogin: vi.fn(() => Promise.resolve()),
    logout: vi.fn(() => Promise.resolve()),
    deleteMe: vi.fn(() => Promise.resolve()),
    setDisplayName: vi.fn(() => Promise.reject(new ApiError('UNAUTHENTICATED', 401))),
    resetDisplayName: vi.fn(() => Promise.reject(new ApiError('UNAUTHENTICATED', 401))),
  } satisfies AuthService

  const auth = defineAuthStore(authService, null, undefined, local, events)(pinia)
  const prefs = definePreferencesStore(
    authService,
    storage,
    events,
    () => options.languages ?? ['de'],
  )(pinia)

  return { pinia, auth, prefs, authService, storage, events }
}

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  if (activePinia) {
    disposePinia(activePinia)
    activePinia = null
  }
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

describe('preferences store startup', () => {
  it('uses stored locale over browser language and falls back to de', () => {
    expect(setup({ languages: ['fr-FR'] }).prefs.locale).toBe('de')
    expect(setup({ languages: ['en-US'] }).prefs.locale).toBe('en')
    expect(setup({ languages: ['de'], storedLocale: 'en' }).prefs.locale).toBe('en')
    expect(setup({ storedTheme: 'dark' }).prefs.theme).toBe('dark')
    expect(setup().prefs.theme).toBe('system')
  })

  it('ignores a cached profile from IndexedDB until the server answers', async () => {
    const answer = deferred<MeResponse>()
    const { auth, prefs, authService } = setup({
      languages: ['de'],
      cachedMe: makeUser({ locale: 'en', theme: 'dark', preferencesSet: true }),
    })
    authService.getMe.mockImplementationOnce(() => answer.promise)

    await auth.load()
    await flushPromises()

    expect(auth.fromCache).toBe(true)
    expect(prefs.locale).toBe('de')
    expect(prefs.theme).toBe('system')
    expect(authService.updateMe).not.toHaveBeenCalled()

    answer.resolve(makeUser({ locale: 'en', theme: 'dark', preferencesSet: true }))
    await flushPromises()

    expect(prefs.locale).toBe('en')
    expect(prefs.theme).toBe('dark')
  })

  it('queues changes while fromCache is true and flushes only after the real /me resolves', async () => {
    const answer = deferred<MeResponse>()
    const { auth, prefs, authService, storage } = setup({
      languages: ['de'],
      cachedMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    authService.getMe.mockImplementationOnce(() => answer.promise)

    await auth.load()
    await flushPromises()

    expect(auth.fromCache).toBe(true)

    prefs.setTheme('dark')
    await flushPromises()

    expect(authService.updateMe).not.toHaveBeenCalled()
    expect(storage.pending).toEqual({ userId: 'u1', theme: 'dark' })
    expect(prefs.theme).toBe('dark')

    answer.resolve(makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }))
    await flushPromises()

    expect(auth.fromCache).toBe(false)
    expect(authService.updateMe).toHaveBeenCalledTimes(1)
    expect(authService.updateMe).toHaveBeenCalledWith({ theme: 'dark' })
    expect(prefs.theme).toBe('dark')
    expect(storage.pending).toBeNull()
  })
})

describe('reconciliation with /me', () => {
  it('adopts the server profile when preferencesSet is true and nothing is pending', async () => {
    const { auth, prefs, authService, storage } = setup({
      languages: ['de'],
      serverMe: makeUser({ locale: 'en', theme: 'dark', preferencesSet: true }),
    })

    await auth.load()
    await flushPromises()

    expect(prefs.locale).toBe('en')
    expect(prefs.theme).toBe('dark')
    expect(storage.storedLocale).toBe('en')
    expect(storage.storedTheme).toBe('dark')
    expect(authService.updateMe).not.toHaveBeenCalled()
  })

  it('sends both local values when preferencesSet is false instead of adopting defaults', async () => {
    const { auth, prefs, authService, storage } = setup({
      storedLocale: 'en',
      storedTheme: 'dark',
      serverMe: makeUser({ locale: 'de', theme: 'system', preferencesSet: false }),
    })

    await auth.load()
    await flushPromises()

    expect(prefs.locale).toBe('en')
    expect(prefs.theme).toBe('dark')
    expect(authService.updateMe).toHaveBeenCalledTimes(1)
    expect(authService.updateMe).toHaveBeenCalledWith({ locale: 'en', theme: 'dark' })
    expect(storage.pending).toBeNull()
    expect(auth.user?.preferencesSet).toBe(true)
  })

  it('sends both fields with pending taking precedence when preferencesSet is false', async () => {
    const { auth, prefs, authService, storage } = setup({
      storedLocale: 'en',
      storedTheme: 'light',
      pending: { userId: 'u1', theme: 'dark' },
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: false }),
    })

    await auth.load()
    await flushPromises()

    expect(authService.updateMe).toHaveBeenCalledTimes(1)
    expect(authService.updateMe).toHaveBeenCalledWith({ locale: 'en', theme: 'dark' })
    expect(prefs.locale).toBe('en')
    expect(prefs.theme).toBe('dark')
    expect(storage.pending).toBeNull()
  })

  it('applies pending values locally before the PATCH answers when preferencesSet is true', async () => {
    const { auth, prefs, authService, storage } = setup({
      storedLocale: 'de',
      storedTheme: 'light',
      pending: { userId: 'u1', theme: 'dark' },
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    const request = deferred<MeResponse>()
    authService.updateMe.mockImplementationOnce(() => request.promise)

    await auth.load()
    await flushPromises()

    // PATCH still open: the pending value already counts locally.
    expect(prefs.theme).toBe('dark')
    expect(storage.storedTheme).toBe('dark')
    expect(authService.updateMe).toHaveBeenCalledWith({ theme: 'dark' })

    request.resolve(makeUser({ id: 'u1', locale: 'de', theme: 'dark', preferencesSet: true }))
    await flushPromises()
    expect(prefs.theme).toBe('dark')
  })

  it('keeps pending local values over the server profile and sends them', async () => {
    const { auth, prefs, authService, storage } = setup({
      storedLocale: 'en',
      storedTheme: 'system',
      pending: { userId: 'u1', locale: 'en' },
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'dark', preferencesSet: true }),
    })

    await auth.load()
    await flushPromises()

    expect(prefs.locale).toBe('en')
    expect(prefs.theme).toBe('dark')
    expect(authService.updateMe).toHaveBeenCalledTimes(1)
    expect(authService.updateMe).toHaveBeenCalledWith({ locale: 'en' })
    expect(storage.pending).toBeNull()
  })

  // #317: a GET /me that started before the own PATCH /me answers after it.
  it('keeps a new theme when an older /me answers after the PATCH', async () => {
    const { auth, prefs, authService, storage, events } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'light', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()
    const old = deferred<MeResponse>()
    authService.getMe.mockReturnValueOnce(old.promise)
    events.emit({ type: 'groupChanged', payload: { groupId: 'g1', actorId: 'u1' } })
    await flushPromises()

    prefs.setTheme('dark')
    await flushPromises()
    old.resolve(makeUser({ id: 'u1', locale: 'de', theme: 'light', preferencesSet: true }))
    await flushPromises()

    expect(prefs.theme).toBe('dark')
    expect(storage.storedTheme).toBe('dark')
    expect(storage.pending).toBeNull()
    expect(authService.getMe).toHaveBeenCalledTimes(3)
  })

  it('keeps a new locale when an older /me answers after the PATCH', async () => {
    const { auth, prefs, authService, storage, events } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()
    const old = deferred<MeResponse>()
    authService.getMe.mockReturnValueOnce(old.promise)
    events.emit({ type: 'groupChanged', payload: { groupId: 'g1', actorId: 'u1' } })
    await flushPromises()

    prefs.setLocale('en')
    await flushPromises()
    old.resolve(makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }))
    await flushPromises()

    expect(prefs.locale).toBe('en')
    expect(storage.storedLocale).toBe('en')
    expect(storage.pending).toBeNull()
    expect(authService.getMe).toHaveBeenCalledTimes(3)
  })

  it('discards pending preferences that belong to another user', async () => {
    const { auth, prefs, authService, storage } = setup({
      storedLocale: 'en',
      pending: { userId: 'u-other', locale: 'en', theme: 'dark' },
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'light', preferencesSet: true }),
    })

    await auth.load()
    await flushPromises()

    expect(storage.pending).toBeNull()
    expect(authService.updateMe).not.toHaveBeenCalled()
    expect(prefs.locale).toBe('de')
    expect(prefs.theme).toBe('light')
  })
})

describe('changing preferences', () => {
  it('stores locally without sending when anonymous (login page)', async () => {
    const { prefs, authService, storage } = setup({ languages: ['de'] })

    prefs.setLocale('en')
    prefs.setTheme('dark')
    await flushPromises()

    expect(prefs.locale).toBe('en')
    expect(prefs.theme).toBe('dark')
    expect(storage.storedLocale).toBe('en')
    expect(storage.storedTheme).toBe('dark')
    expect(storage.pending).toBeNull()
    expect(authService.updateMe).not.toHaveBeenCalled()
  })

  it('coalesces multiple offline changes into one request on ready', async () => {
    const { auth, prefs, authService, events, storage } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    authService.updateMe.mockRejectedValue(new ApiError('NETWORK'))
    prefs.setLocale('en')
    await flushPromises()
    prefs.setTheme('light')
    await flushPromises()
    prefs.setTheme('dark')
    await flushPromises()

    expect(storage.pending).toEqual({ userId: 'u1', locale: 'en', theme: 'dark' })

    authService.updateMe.mockClear()
    authService.updateMe.mockResolvedValueOnce(
      makeUser({ id: 'u1', locale: 'en', theme: 'dark', preferencesSet: true }),
    )

    events.emit({ type: 'ready' })
    await flushPromises()

    expect(authService.updateMe).toHaveBeenCalledTimes(1)
    expect(authService.updateMe).toHaveBeenCalledWith({ locale: 'en', theme: 'dark' })
    expect(storage.pending).toBeNull()
  })

  it('sends a second request when changed while a request is in flight and keeps the newer value', async () => {
    const { auth, prefs, authService, storage } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    const first = deferred<MeResponse>()
    const second = deferred<MeResponse>()
    authService.updateMe
      .mockImplementationOnce(() => first.promise)
      .mockImplementationOnce(() => second.promise)

    prefs.setLocale('en')
    // User changes theme while the locale request is still running.
    prefs.setTheme('dark')
    expect(authService.updateMe).toHaveBeenCalledTimes(1)
    expect(authService.updateMe).toHaveBeenNthCalledWith(1, { locale: 'en' })

    first.resolve(makeUser({ id: 'u1', locale: 'en', theme: 'system', preferencesSet: true }))
    await flushPromises()

    // Newer local theme must not be overwritten by the first response.
    expect(prefs.theme).toBe('dark')
    expect(authService.updateMe).toHaveBeenCalledTimes(2)
    expect(authService.updateMe).toHaveBeenNthCalledWith(2, { theme: 'dark' })

    second.resolve(makeUser({ id: 'u1', locale: 'en', theme: 'dark', preferencesSet: true }))
    await flushPromises()

    expect(prefs.locale).toBe('en')
    expect(prefs.theme).toBe('dark')
    expect(storage.pending).toBeNull()
    expect(authService.updateMe).toHaveBeenCalledTimes(2)
  })

  // #319: a GET /me with a newer display name lands while PATCH /me runs.
  it('keeps a newer display name when the own PATCH answers after a /me', async () => {
    const { auth, prefs, authService, storage, events } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'light', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()
    const request = deferred<MeResponse>()
    authService.updateMe.mockImplementationOnce(() => request.promise)
    const renamed = makeUser({
      id: 'u1',
      locale: 'de',
      theme: 'dark',
      preferencesSet: true,
      displayName: 'Lena B.',
      displayNameSet: true,
    })
    authService.getMe.mockResolvedValue(renamed)

    prefs.setTheme('dark')
    events.emit({ type: 'groupChanged', payload: { groupId: 'g1', actorId: 'u1' } })
    await flushPromises()
    expect(auth.user?.displayName).toBe('Lena B.')

    request.resolve(makeUser({ id: 'u1', locale: 'de', theme: 'dark', preferencesSet: true }))
    await flushPromises()

    expect(auth.user?.displayName).toBe('Lena B.')
    expect(storage.pending).toBeNull()
    expect(prefs.theme).toBe('dark')
    expect(authService.getMe).toHaveBeenCalledTimes(3)
  })

  it('does not let a late own PATCH response overwrite a newer change from another tab', async () => {
    const { auth, prefs, authService, storage } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    const request = deferred<MeResponse>()
    authService.updateMe.mockImplementationOnce(() => request.promise)

    // Tab A sends dark; tab B then switches to light (storage event in A).
    prefs.setTheme('dark')
    storage.storeTheme('light')
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'light' }))
    expect(prefs.theme).toBe('light')

    request.resolve(makeUser({ id: 'u1', locale: 'de', theme: 'dark', preferencesSet: true }))
    await flushPromises()

    expect(prefs.theme).toBe('light')
    expect(storage.storedTheme).toBe('light')
  })

  it('still adopts the server profile after a real /me answer', async () => {
    const { auth, prefs, authService } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    authService.getMe.mockResolvedValueOnce(
      makeUser({ id: 'u1', locale: 'en', theme: 'dark', preferencesSet: true }),
    )
    await auth.load()
    await flushPromises()

    expect(prefs.locale).toBe('en')
    expect(prefs.theme).toBe('dark')
  })

  it('does not loop after applyProfile updates auth.user', async () => {
    const { auth, prefs, authService } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    prefs.setTheme('dark')
    await flushPromises()

    expect(authService.updateMe).toHaveBeenCalledTimes(1)
    expect(auth.user?.theme).toBe('dark')
  })

  it('ignores a late response after user switch without touching the new user', async () => {
    const { auth, prefs, authService, storage } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    const u1Request = deferred<MeResponse>()
    const u2Request = deferred<MeResponse>()
    authService.updateMe
      .mockImplementationOnce(() => u1Request.promise)
      .mockImplementationOnce(() => u2Request.promise)

    prefs.setTheme('dark')
    expect(authService.updateMe).toHaveBeenCalledTimes(1)

    await auth.logout()
    const user2 = makeUser({ id: 'u2', locale: 'en', theme: 'light', preferencesSet: true })
    authService.getMe.mockResolvedValueOnce(user2)
    await auth.load()
    await flushPromises()

    prefs.setLocale('de')
    expect(storage.pending).toEqual({ userId: 'u2', locale: 'de' })

    // Late response for u1 must not overwrite u2's profile or discard u2's pending.
    u1Request.resolve(makeUser({ id: 'u1', locale: 'de', theme: 'dark', preferencesSet: true }))
    await flushPromises()

    expect(auth.user?.id).toBe('u2')
    expect(storage.pending).toEqual({ userId: 'u2', locale: 'de' })
    expect(authService.updateMe).toHaveBeenNthCalledWith(2, { locale: 'de' })
  })
})

describe('error handling and retries', () => {
  it('clears pending, reports rejection, and keeps the local choice on 4xx', async () => {
    const { auth, prefs, authService, storage } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    const rejected = vi.fn()
    prefs.onRejected(rejected)

    authService.updateMe.mockRejectedValueOnce(new ApiError('INVALID_REQUEST', 400))
    prefs.setTheme('dark')
    await flushPromises()

    expect(authService.updateMe).toHaveBeenCalledTimes(1)
    expect(rejected).toHaveBeenCalledWith({ code: 'INVALID_REQUEST' })
    expect(storage.pending).toBeNull()
    expect(prefs.theme).toBe('dark')
  })

  it('keeps newer changes and resends them when an in-flight request fails with 4xx', async () => {
    const { auth, prefs, authService, storage } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    const rejected = vi.fn()
    prefs.onRejected(rejected)

    const first = deferred<MeResponse>()
    authService.updateMe
      .mockImplementationOnce(() => first.promise)
      .mockResolvedValueOnce(
        makeUser({ id: 'u1', locale: 'de', theme: 'dark', preferencesSet: true }),
      )

    prefs.setLocale('en')
    prefs.setTheme('dark')
    expect(authService.updateMe).toHaveBeenCalledTimes(1)
    expect(authService.updateMe).toHaveBeenNthCalledWith(1, { locale: 'en' })

    first.reject(new ApiError('INVALID_REQUEST', 400))
    await flushPromises()

    expect(rejected).toHaveBeenCalledTimes(1)
    expect(rejected).toHaveBeenCalledWith({ code: 'INVALID_REQUEST' })
    expect(authService.updateMe).toHaveBeenCalledTimes(2)
    expect(authService.updateMe).toHaveBeenNthCalledWith(2, { theme: 'dark' })
    expect(storage.pending).toBeNull()
    expect(prefs.theme).toBe('dark')
  })

  it('does not notify rejection or touch pending after logout or user switch on 4xx', async () => {
    const { auth, prefs, authService, storage } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    const rejected = vi.fn()
    prefs.onRejected(rejected)

    const u1Request = deferred<MeResponse>()
    const u2Request = deferred<MeResponse>()
    authService.updateMe
      .mockImplementationOnce(() => u1Request.promise)
      .mockImplementationOnce(() => u2Request.promise)

    prefs.setTheme('dark')
    await auth.logout()

    const user2 = makeUser({ id: 'u2', locale: 'en', theme: 'light', preferencesSet: true })
    authService.getMe.mockResolvedValueOnce(user2)
    await auth.load()
    await flushPromises()

    prefs.setLocale('de')
    u1Request.reject(new ApiError('INVALID_REQUEST', 400))
    await flushPromises()

    expect(rejected).not.toHaveBeenCalled()
    expect(auth.user?.id).toBe('u2')
    expect(storage.pending).toEqual({ userId: 'u2', locale: 'de' })
    expect(authService.updateMe).toHaveBeenNthCalledWith(2, { locale: 'de' })
  })

  it('keeps pending on NETWORK error and retries on socket ready', async () => {
    const { auth, prefs, authService, events, storage } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    const rejected = vi.fn()
    prefs.onRejected(rejected)

    authService.updateMe
      .mockRejectedValueOnce(new ApiError('NETWORK'))
      .mockResolvedValueOnce(
        makeUser({ id: 'u1', locale: 'en', theme: 'system', preferencesSet: true }),
      )

    prefs.setLocale('en')
    await flushPromises()

    expect(rejected).not.toHaveBeenCalled()
    expect(storage.pending).toEqual({ userId: 'u1', locale: 'en' })

    events.emit({ type: 'ready' })
    await flushPromises()

    expect(authService.updateMe).toHaveBeenCalledTimes(2)
    expect(storage.pending).toBeNull()
  })

  it('keeps pending and reports nothing on 401', async () => {
    const { auth, prefs, authService, storage } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    const rejected = vi.fn()
    prefs.onRejected(rejected)

    authService.updateMe.mockRejectedValueOnce(new ApiError('UNAUTHENTICATED', 401))
    prefs.setLocale('en')
    await flushPromises()

    expect(rejected).not.toHaveBeenCalled()
    expect(storage.pending).toEqual({ userId: 'u1', locale: 'en' })
  })

  it('retries after a timer on 5xx', async () => {
    vi.useFakeTimers()
    const { auth, prefs, authService, storage } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    authService.updateMe
      .mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', 500))
      .mockResolvedValueOnce(
        makeUser({ id: 'u1', locale: 'de', theme: 'dark', preferencesSet: true }),
      )

    prefs.setTheme('dark')
    await flushPromises()

    expect(authService.updateMe).toHaveBeenCalledTimes(1)
    expect(storage.pending).toEqual({ userId: 'u1', theme: 'dark' })

    await vi.advanceTimersByTimeAsync(PREFERENCES_RETRY_MS)
    await flushPromises()

    expect(authService.updateMe).toHaveBeenCalledTimes(2)
    expect(storage.pending).toBeNull()
  })

  // While a deploy replaces the containers, Traefik answers instead of the
  // backend (#490). With the real API client, because it reads the code.
  it('keeps the change and retries after a timer when a 4xx has no error code', async () => {
    vi.useFakeTimers()
    const { auth, prefs, authService, storage } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()
    const rejected = vi.fn()
    prefs.onRejected(rejected)
    const fetchMock = vi.fn(() =>
      Promise.resolve(new Response('404 page not found\n', { status: 404 })),
    )
    vi.stubGlobal('fetch', fetchMock)
    authService.updateMe.mockImplementation(realAuthService.updateMe)

    prefs.setTheme('dark')
    await flushPromises()
    await vi.advanceTimersByTimeAsync(PREFERENCES_RETRY_MS - 1)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    expect(storage.pending).toEqual({ userId: 'u1', theme: 'dark' })

    // The backend is back and refuses: that is an answer.
    fetchMock.mockResolvedValue(
      Response.json({ error: { code: 'INVALID_REQUEST', message: '' } }, { status: 400 }),
    )
    expect(rejected).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(PREFERENCES_RETRY_MS)
    expect(rejected).toHaveBeenCalledExactlyOnceWith({ code: 'INVALID_REQUEST' })
    expect(storage.pending).toBeNull()

    await vi.advanceTimersByTimeAsync(10 * PREFERENCES_RETRY_MS)
    expect(fetchMock).toHaveBeenCalledTimes(3)
  })

  it('cancels the 5xx retry timer on logout', async () => {
    vi.useFakeTimers()
    const { auth, prefs, authService } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    authService.updateMe.mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', 500))
    prefs.setTheme('dark')
    await flushPromises()
    expect(authService.updateMe).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(1)

    await auth.logout()
    await flushPromises()
    expect(vi.getTimerCount()).toBe(0)

    await vi.advanceTimersByTimeAsync(PREFERENCES_RETRY_MS)
    await flushPromises()

    expect(authService.updateMe).toHaveBeenCalledTimes(1)
  })

  it('cancels the 5xx retry timer when ready flushes before it fires', async () => {
    vi.useFakeTimers()
    const { auth, prefs, authService, events, storage } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    authService.updateMe
      .mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', 500))
      .mockResolvedValueOnce(
        makeUser({ id: 'u1', locale: 'de', theme: 'dark', preferencesSet: true }),
      )

    prefs.setTheme('dark')
    await flushPromises()
    expect(authService.updateMe).toHaveBeenCalledTimes(1)
    expect(vi.getTimerCount()).toBe(1)

    events.emit({ type: 'ready' })
    await flushPromises()
    expect(authService.updateMe).toHaveBeenCalledTimes(2)
    expect(storage.pending).toBeNull()
    expect(vi.getTimerCount()).toBe(0)

    await vi.advanceTimersByTimeAsync(PREFERENCES_RETRY_MS)
    await flushPromises()

    expect(authService.updateMe).toHaveBeenCalledTimes(2)
  })
})

describe('cross-tab storage events', () => {
  it('adopts locale and theme changes from another tab without sending', async () => {
    const { auth, prefs, authService, pinia } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'system', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    window.dispatchEvent(new StorageEvent('storage', { key: LOCALE_STORAGE_KEY, newValue: 'en' }))
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'dark' }))
    await flushPromises()

    expect(prefs.locale).toBe('en')
    expect(prefs.theme).toBe('dark')
    expect(authService.updateMe).not.toHaveBeenCalled()

    // Disposing the Pinia scope removes the listener.
    disposePinia(pinia)
    activePinia = null
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'light' }))
    expect(prefs.theme).toBe('dark')
  })

  it('ignores invalid values and deleted keys in storage events', async () => {
    const { auth, prefs, authService } = setup({
      serverMe: makeUser({ id: 'u1', locale: 'de', theme: 'dark', preferencesSet: true }),
    })
    await auth.load()
    await flushPromises()

    window.dispatchEvent(new StorageEvent('storage', { key: LOCALE_STORAGE_KEY, newValue: 'fr' }))
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: 'pink' }))
    window.dispatchEvent(new StorageEvent('storage', { key: LOCALE_STORAGE_KEY, newValue: null }))
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY, newValue: null }))
    await flushPromises()

    expect(prefs.locale).toBe('de')
    expect(prefs.theme).toBe('dark')
    expect(authService.updateMe).not.toHaveBeenCalled()
  })
})
