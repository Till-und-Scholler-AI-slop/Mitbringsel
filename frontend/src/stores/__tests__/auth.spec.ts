import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises } from '@vue/test-utils'

import { ApiError } from '@/services/api/client'
import type { AuthService } from '@/services/api/auth'
import type { SignedInMarker } from '@/services/signedInMarker'
import { createFakeServerEvents } from '@/services/sync/__tests__/fakeServerEvents'
import { LAST_LIST_STORAGE_KEY } from '@/services/lastList'
import { OVERVIEW_STORAGE_KEY } from '@/services/contextOverview'
import { LOCALE_STORAGE_KEY } from '@/i18n'
import { makeUser } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import type {
  DeleteMeRequest,
  DevLoginRequest,
  MeResponse,
  ServerMessage,
  SetDisplayNameRequest,
} from '@/types/api'

import { defineAuthStore, type LocalProfile } from '../auth'

const ANNA_ID = '0190a8c4-0000-7000-8000-000000000001'
const BEN_ID = '0190a8c4-0000-7000-8000-000000000002'

function me(email: string, id = ANNA_ID): MeResponse {
  return makeUser({ id, email, displayName: email.split('@')[0] ?? email })
}

/**
 * A fake backend with one session: getMe answers for whoever devLogin or
 * the test logged in, and 401 when nobody is.
 */
function fakeService(loggedIn: string | null = null) {
  let current = loggedIn
  const service = {
    getMe: vi.fn(() =>
      current ? Promise.resolve(me(current)) : Promise.reject(new ApiError('UNAUTHENTICATED', 401)),
    ),
    updateMe: vi.fn(() =>
      current ? Promise.resolve(me(current)) : Promise.reject(new ApiError('UNAUTHENTICATED', 401)),
    ),
    setDisplayName: vi.fn((body: SetDisplayNameRequest) =>
      current
        ? Promise.resolve({ ...me(current), displayName: body.displayName, displayNameSet: true })
        : Promise.reject(new ApiError('UNAUTHENTICATED', 401)),
    ),
    resetDisplayName: vi.fn(() =>
      current ? Promise.resolve(me(current)) : Promise.reject(new ApiError('UNAUTHENTICATED', 401)),
    ),
    devLogin: vi.fn((request: DevLoginRequest) => {
      current = request.email
      return Promise.resolve()
    }),
    logout: vi.fn(() => {
      current = null
      return Promise.resolve()
    }),
    deleteMe: vi.fn(() => {
      current = null
      return Promise.resolve()
    }),
  } satisfies AuthService
  return service
}

/** An in-memory marker, so tests neither touch nor depend on localStorage. */
function fakeMarker(initiallySet = false): SignedInMarker & { value: boolean } {
  const marker = {
    value: initiallySet,
    isSet: () => marker.value,
    set: () => {
      marker.value = true
    },
    clear: () => {
      marker.value = false
    },
  }
  return marker
}

/** The profile stored on the device, in memory. */
function fakeLocal(initial: MeResponse | null = null) {
  let stored = initial
  return {
    get stored() {
      return stored
    },
    readMe: vi.fn<LocalProfile['readMe']>(() => Promise.resolve(stored)),
    claim: vi.fn((profile: MeResponse) => {
      stored = profile
      return Promise.resolve()
    }),
    clear: vi.fn(() => {
      stored = null
      return Promise.resolve()
    }),
  } satisfies LocalProfile & { readonly stored: MeResponse | null }
}

/** Per-user keys plus the device preference, as a signed-in browser has them. */
function seedStorage() {
  localStorage.setItem(LAST_LIST_STORAGE_KEY, '{"g":"l"}')
  localStorage.setItem(OVERVIEW_STORAGE_KEY, '{"g":{"tab":"second"}}')
  localStorage.setItem(LOCALE_STORAGE_KEY, 'de')
}

// What the server sends to every household of the user after a rename.
function groupChanged(groupId: string, actorId: string): ServerMessage {
  return { type: 'groupChanged', payload: { groupId, actorId } }
}

beforeEach(() => {
  setActivePinia(createPinia())
  localStorage.clear()
})

describe('auth store', () => {
  it('starts unknown', () => {
    const store = defineAuthStore(fakeService(), null)()

    expect(store.status).toBe('unknown')
    expect(store.user).toBeNull()
  })

  it('is authenticated when the backend knows the user', async () => {
    const store = defineAuthStore(fakeService('anna@example.com'), null)()

    await store.load()

    expect(store.status).toBe('authenticated')
    expect(store.user?.email).toBe('anna@example.com')
  })

  it('is anonymous on 401 without a dev user', async () => {
    const service = fakeService()
    const store = defineAuthStore(service, null)()

    await store.load()

    expect(store.status).toBe('anonymous')
    expect(store.user).toBeNull()
    expect(service.devLogin).not.toHaveBeenCalled()
  })

  it('logs in as the dev user on 401', async () => {
    const service = fakeService()
    const store = defineAuthStore(service, { email: 'tino@example.com', name: 'Tino' })()

    await store.load()

    expect(service.devLogin).toHaveBeenCalledWith({ email: 'tino@example.com', name: 'Tino' })
    expect(store.status).toBe('authenticated')
    expect(store.user?.email).toBe('tino@example.com')
  })

  it('keeps an existing session of the dev user', async () => {
    const service = fakeService('tino@example.com')
    const store = defineAuthStore(service, { email: 'tino@example.com' })()

    await store.load()

    expect(service.devLogin).not.toHaveBeenCalled()
    expect(store.status).toBe('authenticated')
  })

  it('switches to another dev user, e.g. from ?devUser=', async () => {
    const service = fakeService('tino@example.com')
    const store = defineAuthStore(service, { email: 'anna@example.com' })()

    await store.load()

    expect(service.devLogin).toHaveBeenCalledWith({ email: 'anna@example.com' })
    expect(store.user?.email).toBe('anna@example.com')
  })

  it.each([
    { name: 'server error', err: new ApiError('INTERNAL_ERROR', 500), wantCode: 'INTERNAL_ERROR' },
    { name: 'server unreachable', err: new ApiError('NETWORK'), wantCode: 'NETWORK' },
    { name: 'unexpected error', err: new Error('boom'), wantCode: 'UNKNOWN' },
  ])('does not log out on $name', async ({ err, wantCode }) => {
    const service = { ...fakeService(), getMe: vi.fn(() => Promise.reject(err)) }
    const store = defineAuthStore(service, { email: 'tino@example.com' })()

    await store.load()

    expect(store.status).toBe('error')
    expect(store.errorCode).toBe(wantCode)
    expect(service.devLogin).not.toHaveBeenCalled()
  })

  it('shares one request between concurrent loads', async () => {
    const service = fakeService('anna@example.com')
    const store = defineAuthStore(service, null)()

    await Promise.all([store.load(), store.load()])

    expect(service.getMe).toHaveBeenCalledTimes(1)
  })

  it('is anonymous after logout', async () => {
    const service = fakeService('anna@example.com')
    const store = defineAuthStore(service, null)()
    await store.load()

    await store.logout()

    expect(service.logout).toHaveBeenCalled()
    expect(store.status).toBe('anonymous')
    expect(store.user).toBeNull()
  })

  it.each([
    { name: 'network error', err: new ApiError('NETWORK') },
    { name: 'server error', err: new ApiError('INTERNAL_ERROR', 500) },
  ])('keeps the user signed in when logout fails with a $name', async ({ err }) => {
    const marker = fakeMarker()
    const service = {
      ...fakeService('anna@example.com'),
      logout: vi.fn(() => Promise.reject(err)),
    }
    const store = defineAuthStore(service, null, marker)()
    await store.load()

    await expect(store.logout()).rejects.toThrow()

    expect(store.status).toBe('authenticated')
    expect(store.user?.email).toBe('anna@example.com')
    expect(marker.value).toBe(true)
  })
})

describe('session expiry', () => {
  it('remembers a successful sign-in', async () => {
    const marker = fakeMarker()
    const store = defineAuthStore(fakeService('anna@example.com'), null, marker)()

    await store.load()

    expect(marker.value).toBe(true)
    expect(store.sessionExpired).toBe(false)
  })

  it('reports an expired session when someone was signed in on the last visit', async () => {
    const marker = fakeMarker(true)
    const store = defineAuthStore(fakeService(), null, marker)()

    await store.load()

    expect(store.status).toBe('anonymous')
    expect(store.sessionExpired).toBe(true)
    // Reported once: a reload afterwards is a plain "not signed in".
    expect(marker.value).toBe(false)
  })

  it('reports nothing for a first visit', async () => {
    const store = defineAuthStore(fakeService(), null, fakeMarker())()

    await store.load()

    expect(store.sessionExpired).toBe(false)
  })

  it('expires a session that ends while signed in', async () => {
    const marker = fakeMarker()
    const store = defineAuthStore(fakeService('anna@example.com'), null, marker)()
    await store.load()

    expect(store.expireSession()).toBe(true)

    expect(store.status).toBe('anonymous')
    expect(store.user).toBeNull()
    expect(store.sessionExpired).toBe(true)
    expect(marker.value).toBe(false)
  })

  it('ignores a 401 when nobody is signed in, and a second one', async () => {
    const store = defineAuthStore(fakeService('anna@example.com'), null, fakeMarker())()

    expect(store.expireSession()).toBe(false)
    expect(store.sessionExpired).toBe(false)

    await store.load()
    store.expireSession()
    expect(store.expireSession()).toBe(false)
  })

  it('does not report an expired session after logging out on purpose', async () => {
    const marker = fakeMarker()
    const store = defineAuthStore(fakeService('anna@example.com'), null, marker)()
    await store.load()

    await store.logout()

    expect(store.sessionExpired).toBe(false)
    expect(marker.value).toBe(false)
  })

  it('forgets the expiry after the next sign-in', async () => {
    const service = fakeService('anna@example.com')
    const store = defineAuthStore(service, null, fakeMarker())()
    await store.load()
    store.expireSession()

    await store.load()

    expect(store.status).toBe('authenticated')
    expect(store.sessionExpired).toBe(false)
  })
})

describe('local profile', () => {
  // A store with a fake device storage and fake live events; the marker says
  // someone was signed in on the last visit, as it does after a stored sign-in.
  function setup(service: ReturnType<typeof fakeService>, stored: MeResponse | null) {
    const local = fakeLocal(stored)
    const events = createFakeServerEvents()
    const marker = fakeMarker(stored !== null)
    const store = defineAuthStore(service, null, marker, local, events)()
    return { store, local, events, marker }
  }

  it('stores the profile after a sign-in', async () => {
    const { store, local } = setup(fakeService('anna@example.com'), null)

    await store.load()

    expect(local.claim).toHaveBeenCalledWith(me('anna@example.com'))
    expect(store.fromCache).toBe(false)
  })

  it('starts with the stored profile at once and confirms it in the background', async () => {
    const answer = deferred<MeResponse>()
    const service = { ...fakeService(), getMe: vi.fn(() => answer.promise) }
    const { store, local } = setup(service, me('anna@example.com'))

    await store.load()

    expect(store.status).toBe('authenticated')
    expect(store.user).toEqual(me('anna@example.com'))
    expect(store.fromCache).toBe(true)

    const renamed = { ...me('anna@example.com'), displayName: 'Anna B.' }
    answer.resolve(renamed)
    await flushPromises()

    expect(store.user).toEqual(renamed)
    expect(store.fromCache).toBe(false)
    expect(local.claim).toHaveBeenCalledWith(renamed)
  })

  it('switches to another user the server reports, and hands the storage over first', async () => {
    const { store, local } = setup(
      { ...fakeService(), getMe: vi.fn(() => Promise.resolve(me('ben@example.com', BEN_ID))) },
      me('anna@example.com'),
    )
    // The storage must belong to Ben before the stores see him.
    let userWhileClaiming: string | undefined
    local.claim.mockImplementation(() => {
      userWhileClaiming = store.user?.id
      return Promise.resolve()
    })

    await store.load()
    await flushPromises()

    expect(local.claim).toHaveBeenCalledWith(me('ben@example.com', BEN_ID))
    expect(userWhileClaiming).toBe(ANNA_ID)
    expect(store.user?.id).toBe(BEN_ID)
  })

  it('removes the per-user keys when the server reports another user', async () => {
    seedStorage()
    const { store } = setup(
      { ...fakeService(), getMe: vi.fn(() => Promise.resolve(me('ben@example.com', BEN_ID))) },
      me('anna@example.com'),
    )

    await store.load()
    await flushPromises()

    expect(localStorage.getItem(LAST_LIST_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(OVERVIEW_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('de')
  })

  // The app must not start with a profile it only finds there, but the IDs of
  // that user must not stay for the next one (#483).
  it('removes them too when a newer app version has upgraded the stored database', async () => {
    seedStorage()
    const { store, local } = setup(fakeService('anna@example.com'), null)
    local.readMe.mockImplementation((options) =>
      Promise.resolve(options?.anyVersion ? me('ben@example.com', BEN_ID) : null),
    )

    await store.load()

    expect(store.fromCache).toBe(false)
    expect(store.user?.email).toBe('anna@example.com')
    expect(localStorage.getItem(LAST_LIST_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(OVERVIEW_STORAGE_KEY)).toBeNull()
  })

  it('keeps the per-user keys for the same user and for an expired session', async () => {
    seedStorage()
    const same = setup(fakeService('anna@example.com'), me('anna@example.com'))
    await same.store.load()
    await flushPromises()

    const expired = setup(fakeService(), me('anna@example.com'))
    setActivePinia(createPinia())
    await expired.store.load()
    await flushPromises()

    expect(localStorage.getItem(LAST_LIST_STORAGE_KEY)).not.toBeNull()
    expect(localStorage.getItem(OVERVIEW_STORAGE_KEY)).not.toBeNull()
  })

  it('reports an expired session when the server does not know the stored user', async () => {
    const { store, local, marker } = setup(fakeService(), me('anna@example.com'))

    await store.load()
    await flushPromises()

    expect(store.status).toBe('anonymous')
    expect(store.user).toBeNull()
    expect(store.fromCache).toBe(false)
    expect(store.sessionExpired).toBe(true)
    expect(marker.value).toBe(false)
    // Kept for when the same user signs in again.
    expect(local.clear).not.toHaveBeenCalled()
  })

  it('keeps the stored profile when the server cannot be reached', async () => {
    const service = {
      ...fakeService(),
      getMe: vi.fn(() => Promise.reject(new ApiError('NETWORK'))),
    }
    const { store } = setup(service, me('anna@example.com'))

    await store.load()
    await flushPromises()

    expect(store.status).toBe('authenticated')
    expect(store.user).toEqual(me('anna@example.com'))
    expect(store.fromCache).toBe(true)
    expect(store.errorCode).toBe('NETWORK')
  })

  it('is an error without a stored profile when the server cannot be reached', async () => {
    const service = {
      ...fakeService(),
      getMe: vi.fn(() => Promise.reject(new ApiError('NETWORK'))),
    }
    const { store } = setup(service, null)

    await store.load()

    expect(store.status).toBe('error')
    expect(store.user).toBeNull()
  })

  it('confirms the stored profile once the live socket is back', async () => {
    const service = {
      ...fakeService(),
      getMe: vi.fn((): Promise<MeResponse> => Promise.reject(new ApiError('NETWORK'))),
    }
    const { store, events } = setup(service, me('anna@example.com'))
    await store.load()
    await flushPromises()

    service.getMe.mockImplementation(() => Promise.resolve(me('anna@example.com')))
    events.emit({ type: 'ready' })
    await flushPromises()

    expect(store.fromCache).toBe(false)
    expect(store.status).toBe('authenticated')
  })

  it('does not ask again on ready once the server confirmed the user', async () => {
    const service = fakeService('anna@example.com')
    const { store, events } = setup(service, null)
    await store.load()

    events.emit({ type: 'ready' })
    await flushPromises()

    expect(service.getMe).toHaveBeenCalledTimes(1)
  })

  it('does not use the stored profile after the session expired', async () => {
    const service = fakeService('anna@example.com')
    const { store } = setup(service, me('anna@example.com'))
    await store.load()
    await flushPromises()
    store.expireSession()

    service.getMe.mockImplementation(() => Promise.reject(new ApiError('NETWORK')))
    await store.load()

    expect(store.status).toBe('error')
    expect(store.user).toBeNull()
  })

  it('removes the per-user keys on logout but keeps the locale', async () => {
    seedStorage()
    const { store } = setup(fakeService('anna@example.com'), null)
    await store.load()

    await store.logout()

    expect(localStorage.getItem(LAST_LIST_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(OVERVIEW_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('de')
  })

  it('keeps the per-user keys when logout fails', async () => {
    seedStorage()
    const service = {
      ...fakeService('anna@example.com'),
      logout: vi.fn(() => Promise.reject(new ApiError('NETWORK'))),
    }
    const { store } = setup(service, null)
    await store.load()

    await expect(store.logout()).rejects.toThrow()

    expect(localStorage.getItem(LAST_LIST_STORAGE_KEY)).not.toBeNull()
  })

  it('clears the device on logout', async () => {
    const { store, local } = setup(fakeService('anna@example.com'), null)
    await store.load()

    await store.logout()

    // With the user: if the storage does not open now, it has to know whose
    // data goes later.
    expect(local.clear).toHaveBeenCalledWith(ANNA_ID)
    expect(local.stored).toBeNull()
  })

  // The stored database opened only after the sign-in (#489).
  describe('when the storage opens late', () => {
    async function setupLate(loggedIn: string | null, start?: Promise<MeResponse>) {
      const service = fakeService(loggedIn)
      if (start) service.getMe.mockReturnValueOnce(start)
      const events = createFakeServerEvents()
      let openedLate!: () => void
      const local = {
        ...fakeLocal(),
        onOpenedLate: (listener: () => void) => {
          openedLate = listener
          return () => {}
        },
      }
      const store = defineAuthStore(service, null, fakeMarker(), local, events)()
      const loaded = store.load()
      if (!start) await loaded
      await flushPromises()
      service.getMe.mockClear()
      local.claim.mockClear()
      return { service, events, local, store, openedLate: () => openedLate() }
    }

    const offline = () => new ApiError('NETWORK')

    it('asks who is signed in and claims it for them', async () => {
      const { service, local, openedLate } = await setupLate('anna@example.com')
      // The claim of a new owner tells of it once more.
      local.claim.mockImplementationOnce(() => {
        openedLate()
        return Promise.resolve()
      })

      openedLate()
      await flushPromises()

      expect(service.getMe).toHaveBeenCalledTimes(1)
      expect(local.claim.mock.calls).toEqual([[me('anna@example.com')]])
    })

    it('claims it with the next connection if the server does not answer', async () => {
      const { service, events, local, openedLate } = await setupLate('anna@example.com')
      service.getMe.mockRejectedValueOnce(new ApiError('NETWORK'))

      openedLate()
      await flushPromises()
      expect(local.claim).not.toHaveBeenCalled()
      events.emit({ type: 'ready' })
      await flushPromises()
      expect(local.claim).toHaveBeenCalledTimes(1)

      // Only once.
      events.emit({ type: 'ready' })
      await flushPromises()
      expect(local.claim).toHaveBeenCalledTimes(1)
    })

    it('does nothing while nobody is signed in', async () => {
      const { service, store, openedLate } = await setupLate(null)

      openedLate()
      await flushPromises()

      expect(service.getMe).not.toHaveBeenCalled()
      expect(store.status).toBe('anonymous')
    })

    it('asks once more if a check that runs already fails', async () => {
      const { service, events, local, openedLate } = await setupLate('anna@example.com')
      const answer = deferred<MeResponse>()
      service.getMe.mockReturnValueOnce(answer.promise)
      events.emit(groupChanged('g1', ANNA_ID))

      openedLate()
      answer.reject(offline())
      await flushPromises()

      expect(service.getMe).toHaveBeenCalledTimes(2)
      expect(local.claim).toHaveBeenCalledTimes(1)
    })

    it('makes up for a start that failed without a network, with the stored profile', async () => {
      const { service, local, store, openedLate } = await setupLate(
        'anna@example.com',
        Promise.reject(offline()),
      )
      expect(store.status).toBe('error')
      expect(store.lateStarts).toBe(0)
      service.getMe.mockRejectedValue(offline())
      local.readMe.mockResolvedValue(me('anna@example.com'))

      openedLate()
      await flushPromises()

      expect(store.status).toBe('authenticated')
      expect(store.user?.id).toBe(ANNA_ID)
      expect(store.fromCache).toBe(true)
      expect(store.lateStarts).toBe(1)
    })

    it('makes up for it too if the storage opens while the start waits for the server', async () => {
      const start = deferred<MeResponse>()
      const { service, local, store, openedLate } = await setupLate(
        'anna@example.com',
        start.promise,
      )
      service.getMe.mockRejectedValue(offline())
      local.readMe.mockResolvedValue(me('anna@example.com'))

      openedLate()
      await flushPromises()
      expect(store.status).toBe('loading')
      start.reject(offline())
      await flushPromises()

      expect(store.status).toBe('authenticated')
      expect(store.fromCache).toBe(true)
      expect(store.lateStarts).toBe(1)
    })

    it('starts only once if the server answers after all', async () => {
      const start = deferred<MeResponse>()
      const { service, store, openedLate } = await setupLate('anna@example.com', start.promise)

      openedLate()
      start.resolve(me('anna@example.com'))
      await flushPromises()

      expect(store.status).toBe('authenticated')
      expect(service.getMe).not.toHaveBeenCalled()
      expect(store.lateStarts).toBe(0)
    })

    it('does not sign anyone in again after a logout', async () => {
      const { service, local, store, openedLate } = await setupLate('anna@example.com')
      await store.logout()
      service.getMe.mockRejectedValue(offline())
      await store.load()
      expect(store.status).toBe('error')
      local.readMe.mockResolvedValue(me('anna@example.com'))

      openedLate()
      await flushPromises()

      expect(store.user).toBeNull()
    })
  })

  it.each([
    { name: 'network error', err: new ApiError('NETWORK') },
    { name: 'server error', err: new ApiError('INTERNAL_ERROR', 500) },
  ])('keeps device data when logout fails with a $name', async ({ err }) => {
    const service = {
      ...fakeService('anna@example.com'),
      logout: vi.fn(() => Promise.reject(err)),
    }
    const { store, local, marker } = setup(service, null)
    await store.load()

    await expect(store.logout()).rejects.toThrow()

    expect(local.clear).not.toHaveBeenCalled()
    expect(local.stored).toEqual(me('anna@example.com'))
    expect(store.status).toBe('authenticated')
    expect(marker.value).toBe(true)
  })

  it('still accepts an in-flight check when logout fails', async () => {
    const answer = deferred<MeResponse>()
    const service = {
      ...fakeService(),
      getMe: vi.fn(() => answer.promise),
      logout: vi.fn(() => Promise.reject(new ApiError('NETWORK'))),
    }
    const { store, local } = setup(service, me('anna@example.com'))
    await store.load()

    await expect(store.logout()).rejects.toThrow()

    const renamed = { ...me('anna@example.com'), displayName: 'Anna B.' }
    answer.resolve(renamed)
    await flushPromises()

    expect(store.status).toBe('authenticated')
    expect(store.user).toEqual(renamed)
    expect(store.fromCache).toBe(false)
    expect(local.claim).toHaveBeenCalledWith(renamed)
  })

  it('does not sign in again when a check answers after the logout', async () => {
    const answer = deferred<MeResponse>()
    const service = { ...fakeService(), getMe: vi.fn(() => answer.promise) }
    const { store, local } = setup(service, me('anna@example.com'))
    await store.load()

    await store.logout()
    answer.resolve(me('anna@example.com'))
    await flushPromises()

    expect(store.status).toBe('anonymous')
    expect(store.user).toBeNull()
    // The profile must not land on the device again.
    expect(local.claim).not.toHaveBeenCalled()
    expect(local.stored).toBeNull()
  })

  it('applies a profile update for the signed-in user and persists it locally', async () => {
    const { store, local } = setup(fakeService('anna@example.com'), null)
    await store.load()
    local.claim.mockClear()
    expect(store.meLoads).toBe(1)

    const updated = { ...me('anna@example.com'), locale: 'en' as const, theme: 'dark' as const }
    await store.applyProfile(updated, store.meLoads)

    expect(store.user).toEqual(updated)
    expect(store.meLoads).toBe(1)
    expect(local.claim).toHaveBeenCalledWith(updated)
  })

  it('ignores applyProfile after logout or for another user', async () => {
    const { store, local } = setup(fakeService('anna@example.com'), null)
    await store.load()
    local.claim.mockClear()

    await store.applyProfile(me('ben@example.com', BEN_ID), store.meLoads)
    expect(store.user?.id).toBe(ANNA_ID)
    expect(local.claim).not.toHaveBeenCalled()

    await store.logout()
    local.claim.mockClear()

    await store.applyProfile({ ...me('anna@example.com'), locale: 'en' }, store.meLoads)
    expect(store.user).toBeNull()
    expect(local.claim).not.toHaveBeenCalled()
  })
})

describe('deleteAccount', () => {
  const request: DeleteMeRequest = { successors: [], deleteGroupIds: [] }

  it('cleans up like a logout without reporting an expired session', async () => {
    seedStorage()
    const marker = fakeMarker()
    const local = fakeLocal(me('anna@example.com'))
    const service = fakeService('anna@example.com')
    const store = defineAuthStore(service, null, marker, local)()
    await store.load()
    await flushPromises()

    await store.deleteAccount(request)

    expect(service.deleteMe).toHaveBeenCalledWith(request)
    expect(store.status).toBe('anonymous')
    expect(store.user).toBeNull()
    expect(store.sessionExpired).toBe(false)
    expect(marker.value).toBe(false)
    expect(local.clear).toHaveBeenCalled()
    expect(localStorage.getItem(LAST_LIST_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(OVERVIEW_STORAGE_KEY)).toBeNull()
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('de')
  })

  it('still succeeds when the local cleanup fails', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const local = {
      ...fakeLocal(me('anna@example.com')),
      clear: vi.fn(() => Promise.reject(new Error('idb'))),
    }
    const store = defineAuthStore(fakeService('anna@example.com'), null, fakeMarker(), local)()
    await store.load()
    await flushPromises()

    await expect(store.deleteAccount(request)).resolves.toBeUndefined()

    expect(store.status).toBe('anonymous')
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('leaves everything in place when the server refuses', async () => {
    seedStorage()
    const marker = fakeMarker()
    const local = fakeLocal(me('anna@example.com'))
    const service = {
      ...fakeService('anna@example.com'),
      deleteMe: vi.fn(() => Promise.reject(new ApiError('ACCOUNT_DELETION_OUTDATED', 409))),
    }
    const store = defineAuthStore(service, null, marker, local)()
    await store.load()
    await flushPromises()

    await expect(store.deleteAccount(request)).rejects.toThrow()

    expect(store.status).toBe('authenticated')
    expect(store.user?.email).toBe('anna@example.com')
    expect(marker.value).toBe(true)
    expect(local.clear).not.toHaveBeenCalled()
    expect(localStorage.getItem(LAST_LIST_STORAGE_KEY)).not.toBeNull()
  })
})

describe('display name', () => {
  function setup(service = fakeService('anna@example.com'), stored: MeResponse | null = null) {
    const local = fakeLocal(stored)
    const events = createFakeServerEvents()
    const store = defineAuthStore(service, null, fakeMarker(), local, events)()
    return { store, service, local, events }
  }

  it('sets the own name and keeps the profile on the device', async () => {
    const { store, service, local } = setup()
    await store.load()

    await store.updateDisplayName('Anni')

    expect(service.setDisplayName).toHaveBeenCalledWith({ displayName: 'Anni' })
    expect(store.user?.displayName).toBe('Anni')
    expect(store.user?.displayNameSet).toBe(true)
    expect(local.stored?.displayName).toBe('Anni')
  })

  it('goes back to the Google name', async () => {
    const { store, service, local } = setup()
    await store.load()
    await store.updateDisplayName('Anni')

    await store.resetDisplayName()

    expect(service.resetDisplayName).toHaveBeenCalled()
    expect(store.user?.displayName).toBe('anna')
    expect(store.user?.displayNameSet).toBe(false)
    expect(local.stored?.displayNameSet).toBe(false)
  })

  it('leaves the profile as it was when the server refuses', async () => {
    const service = {
      ...fakeService('anna@example.com'),
      setDisplayName: vi.fn(() => Promise.reject(new ApiError('DISPLAY_NAME_INVALID', 400))),
      resetDisplayName: vi.fn(() => Promise.reject(new ApiError('NETWORK'))),
    }
    const { store, local } = setup(service)
    await store.load()
    const before = store.user

    await expect(store.updateDisplayName('\u3164')).rejects.toMatchObject({
      code: 'DISPLAY_NAME_INVALID',
    })
    await expect(store.resetDisplayName()).rejects.toMatchObject({ code: 'NETWORK' })

    expect(store.user).toEqual(before)
    expect(local.stored).toEqual(before)
  })

  it('asks for the profile again when another device of the user changed the name', async () => {
    const { store, service, events } = setup()
    await store.load()
    service.getMe.mockResolvedValueOnce({
      ...me('anna@example.com'),
      displayName: 'Anni',
      displayNameSet: true,
    })

    events.emit(groupChanged('g1', ANNA_ID))
    await flushPromises()

    expect(service.getMe).toHaveBeenCalledTimes(2)
    expect(store.user?.displayName).toBe('Anni')
  })

  it('stays signed in while asking again, and when that fails', async () => {
    const { store, service, events } = setup()
    await store.load()
    const asking = deferred<MeResponse>()
    service.getMe.mockReturnValueOnce(asking.promise)

    events.emit(groupChanged('g1', ANNA_ID))
    expect(store.status).toBe('authenticated')

    asking.reject(new ApiError('NETWORK'))
    await flushPromises()

    expect(store.status).toBe('authenticated')
    expect(store.user?.email).toBe('anna@example.com')
  })

  it('ignores groupChanged of other members', async () => {
    const { store, service, events } = setup()
    await store.load()

    events.emit(groupChanged('g1', BEN_ID))
    events.emit(groupChanged('g1', null as unknown as string))
    await flushPromises()

    expect(service.getMe).toHaveBeenCalledTimes(1)
  })

  it('asks only twice for a burst of events, and the last answer is newer than all of them', async () => {
    const { store, service, events } = setup()
    await store.load()
    const first = deferred<MeResponse>()
    service.getMe.mockReturnValueOnce(first.promise)

    // One groupChanged per household of the user.
    for (const groupId of ['g1', 'g2', 'g3', 'g4']) {
      events.emit(groupChanged(groupId, ANNA_ID))
    }
    await flushPromises()
    expect(service.getMe).toHaveBeenCalledTimes(2)

    first.resolve(me('anna@example.com'))
    await flushPromises()

    // The running request may have asked before the change: one follows it.
    expect(service.getMe).toHaveBeenCalledTimes(3)
  })

  it('treats a stored profile without displayNameSet as the Google name', async () => {
    const service = {
      ...fakeService('anna@example.com'),
      getMe: vi.fn((): Promise<MeResponse> => Promise.reject(new ApiError('NETWORK'))),
    }
    const old = me('anna@example.com') as Partial<MeResponse>
    delete old.displayNameSet
    const { store } = setup(service, old as MeResponse)

    await store.load()

    expect(store.user?.displayNameSet).toBe(false)
  })
})

describe('features', () => {
  it('turns recipes on only where the server says so', async () => {
    const service = fakeService('anna@example.com')
    const store = defineAuthStore(
      service,
      null,
      fakeMarker(),
      fakeLocal(),
      createFakeServerEvents(),
    )()
    expect(store.recipesEnabled).toBe(false)

    service.getMe.mockResolvedValueOnce({ ...me('anna@example.com'), features: { recipes: true } })
    await store.load()
    expect(store.recipesEnabled).toBe(true)

    await store.logout()
    expect(store.recipesEnabled).toBe(false)
  })

  it('treats a stored profile without features as recipes off', async () => {
    const service = {
      ...fakeService('anna@example.com'),
      getMe: vi.fn((): Promise<MeResponse> => Promise.reject(new ApiError('NETWORK'))),
    }
    const old = me('anna@example.com') as Partial<MeResponse>
    delete old.features
    const store = defineAuthStore(
      service,
      null,
      fakeMarker(true),
      fakeLocal(old as MeResponse),
      createFakeServerEvents(),
    )()

    await store.load()

    expect(store.status).toBe('authenticated')
    expect(store.user?.features).toEqual({ recipes: false })
    expect(store.recipesEnabled).toBe(false)
  })

  it('keeps recipes on offline with a stored profile that has them', async () => {
    const service = {
      ...fakeService('anna@example.com'),
      getMe: vi.fn((): Promise<MeResponse> => Promise.reject(new ApiError('NETWORK'))),
    }
    const stored = { ...me('anna@example.com'), features: { recipes: true } }
    const store = defineAuthStore(
      service,
      null,
      fakeMarker(true),
      fakeLocal(stored),
      createFakeServerEvents(),
    )()

    await store.load()

    expect(store.recipesEnabled).toBe(true)
  })
})

describe('stale /me answers', () => {
  function setup() {
    const service = fakeService('anna@example.com')
    const local = fakeLocal()
    const events = createFakeServerEvents()
    const store = defineAuthStore(service, null, fakeMarker(), local, events)()
    return { store, service, local, events }
  }

  function named(displayName: string): MeResponse {
    return { ...me('anna@example.com'), displayName, displayNameSet: true }
  }

  // Loads the user, then starts a GET /me (another device renamed the user)
  // that answers only when the test says so.
  async function withOldAnswerRunning() {
    const ctx = setup()
    await ctx.store.load()
    const old = deferred<MeResponse>()
    ctx.service.getMe.mockReturnValueOnce(old.promise)
    ctx.events.emit(groupChanged('g1', ANNA_ID))
    await flushPromises()
    expect(ctx.service.getMe).toHaveBeenCalledTimes(2)
    return { ...ctx, old }
  }

  it('discards an answer that started before the own rename and asks again', async () => {
    const { store, service, local, old } = await withOldAnswerRunning()
    const loadsBefore = store.meLoads
    const again = deferred<MeResponse>()
    service.getMe.mockReturnValueOnce(again.promise)

    await store.updateDisplayName('Anni')
    old.resolve(me('anna@example.com'))
    await flushPromises()

    expect(store.user?.displayName).toBe('Anni')
    expect(local.stored?.displayName).toBe('Anni')
    expect(store.meLoads).toBe(loadsBefore)
    expect(service.getMe).toHaveBeenCalledTimes(3)

    again.resolve(named('Anni'))
    await flushPromises()

    expect(store.user?.displayName).toBe('Anni')
    expect(store.meLoads).toBe(loadsBefore + 1)
    expect(service.getMe).toHaveBeenCalledTimes(3)
  })

  it('takes a change from another device from the answer asked again', async () => {
    const { store, service, local, old } = await withOldAnswerRunning()
    service.getMe.mockResolvedValueOnce(named('Annika'))

    await store.updateDisplayName('Anni')
    old.resolve(named('Annika'))
    await flushPromises()

    expect(service.getMe).toHaveBeenCalledTimes(3)
    expect(store.user?.displayName).toBe('Annika')
    expect(local.stored?.displayName).toBe('Annika')
  })

  it('discards a stale 401 too and lets the answer asked again decide', async () => {
    const { store, service, old } = await withOldAnswerRunning()
    const again = deferred<MeResponse>()
    service.getMe.mockReturnValueOnce(again.promise)

    await store.updateDisplayName('Anni')
    old.reject(new ApiError('UNAUTHENTICATED', 401))
    await flushPromises()

    expect(store.status).toBe('authenticated')
    expect(store.sessionExpired).toBe(false)
    expect(store.user?.displayName).toBe('Anni')
    expect(service.getMe).toHaveBeenCalledTimes(3)

    again.reject(new ApiError('UNAUTHENTICATED', 401))
    await flushPromises()

    expect(store.status).toBe('anonymous')
    expect(store.sessionExpired).toBe(true)
  })

  it('keeps the answer when the profile write was ignored', async () => {
    const { store, service, old } = await withOldAnswerRunning()
    const loadsBefore = store.meLoads

    // Another user's profile, e.g. a late answer after a user switch.
    await store.applyProfile(me('ben@example.com', BEN_ID), store.meLoads)
    old.resolve(named('Annika'))
    await flushPromises()

    expect(store.user?.displayName).toBe('Annika')
    expect(store.meLoads).toBe(loadsBefore + 1)
    expect(service.getMe).toHaveBeenCalledTimes(2)
  })

  it('asks again when the own rename lands while the answer is stored', async () => {
    const { store, service, local, events } = setup()
    await store.load()
    const claim = local.claim.getMockImplementation()
    if (!claim) {
      throw new Error('fakeLocal.claim has no implementation')
    }
    const storing = deferred<void>()
    local.claim.mockImplementationOnce(async (profile: MeResponse) => {
      await storing.promise
      return claim(profile)
    })
    service.getMe.mockResolvedValueOnce(me('anna@example.com'))
    const again = deferred<MeResponse>()
    service.getMe.mockReturnValueOnce(again.promise)

    events.emit(groupChanged('g1', ANNA_ID))
    await flushPromises()
    await store.updateDisplayName('Anni')
    // The old profile reaches the device after the new one.
    storing.resolve()
    await flushPromises()

    expect(store.user?.displayName).toBe('Anni')
    expect(service.getMe).toHaveBeenCalledTimes(3)

    again.resolve(named('Anni'))
    await flushPromises()

    expect(store.user?.displayName).toBe('Anni')
    expect(local.stored?.displayName).toBe('Anni')
  })
})

// #319: a profile write that answers after a newer GET /me.
describe('stale write answers', () => {
  function setup() {
    const service = fakeService('anna@example.com')
    const local = fakeLocal()
    const events = createFakeServerEvents()
    const store = defineAuthStore(service, null, fakeMarker(), local, events)()
    return { store, service, local, events }
  }

  function named(displayName: string): MeResponse {
    return { ...me('anna@example.com'), displayName, displayNameSet: true }
  }

  // Loads the user, then starts a rename or reset whose answer waits until
  // the test resolves it.
  async function withWriteRunning(write: 'update' | 'reset') {
    const ctx = setup()
    await ctx.store.load()
    const answer = deferred<MeResponse>()
    let writing: Promise<void>
    if (write === 'update') {
      ctx.service.setDisplayName.mockReturnValueOnce(answer.promise)
      writing = ctx.store.updateDisplayName('Anni')
    } else {
      ctx.service.resetDisplayName.mockReturnValueOnce(answer.promise)
      writing = ctx.store.resetDisplayName()
    }
    return { ...ctx, answer, writing }
  }

  // Another device renames the user while the write is in flight.
  async function loadNewerName(
    ctx: Awaited<ReturnType<typeof withWriteRunning>>,
    displayName: string,
  ) {
    ctx.service.getMe.mockResolvedValueOnce(named(displayName))
    ctx.events.emit(groupChanged('g1', ANNA_ID))
    await flushPromises()
    expect(ctx.store.user?.displayName).toBe(displayName)
  }

  it.each([
    ['update', named('Anni')],
    ['reset', me('anna@example.com')],
  ] as const)('discards a late %s answer after a newer /me and asks again', async (write, late) => {
    const ctx = await withWriteRunning(write)
    const { store, service, local, answer, writing } = ctx
    await loadNewerName(ctx, 'Annika')
    const loadsBefore = store.meLoads
    const again = deferred<MeResponse>()
    service.getMe.mockReturnValueOnce(again.promise)

    answer.resolve(late)
    await writing
    await flushPromises()

    expect(store.user?.displayName).toBe('Annika')
    expect(local.stored?.displayName).toBe('Annika')
    expect(service.getMe).toHaveBeenCalledTimes(3)

    again.resolve(named('Annika'))
    await flushPromises()

    expect(store.user?.displayName).toBe('Annika')
    expect(store.meLoads).toBe(loadsBefore + 1)
    expect(service.getMe).toHaveBeenCalledTimes(3)
  })

  it('takes the answer asked again, also when it holds the written name', async () => {
    const ctx = await withWriteRunning('update')
    const { store, service, local, answer, writing } = ctx
    // The /me in between was older than the write after all.
    await loadNewerName(ctx, 'Annika')
    service.getMe.mockResolvedValueOnce(named('Anni'))

    answer.resolve(named('Anni'))
    await writing
    await flushPromises()

    expect(store.user?.displayName).toBe('Anni')
    expect(local.stored?.displayName).toBe('Anni')
  })

  it('takes the answer and asks nothing when no /me came in between', async () => {
    const { store, service, local, answer, writing } = await withWriteRunning('update')

    answer.resolve(named('Anni'))
    await writing
    await flushPromises()

    expect(store.user?.displayName).toBe('Anni')
    expect(local.stored?.displayName).toBe('Anni')
    expect(service.getMe).toHaveBeenCalledTimes(1)
  })

  it('ignores a late answer after logout without asking again', async () => {
    const { store, service, local, answer, writing } = await withWriteRunning('update')
    await store.logout()
    local.claim.mockClear()

    answer.resolve(named('Anni'))
    await writing
    await flushPromises()

    expect(store.user).toBeNull()
    expect(local.claim).not.toHaveBeenCalled()
    expect(service.getMe).toHaveBeenCalledTimes(1)
  })

  it('ignores a late answer for another user without asking again', async () => {
    const { store, service, local, answer, writing } = await withWriteRunning('update')
    await store.logout()
    service.getMe.mockResolvedValueOnce(me('ben@example.com', BEN_ID))
    await store.load()
    local.claim.mockClear()

    answer.resolve(named('Anni'))
    await writing
    await flushPromises()

    expect(store.user?.id).toBe(BEN_ID)
    expect(local.claim).not.toHaveBeenCalled()
    expect(service.getMe).toHaveBeenCalledTimes(2)
  })
})
