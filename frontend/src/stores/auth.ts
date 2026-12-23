import { computed, ref } from 'vue'
import { defineStore } from 'pinia'

import { ApiError, apiErrorCode, HTTP_STATUS_UNAUTHORIZED } from '@/services/api/client'
import { authService, type AuthService } from '@/services/api/auth'
import { resolveDevUser } from '@/services/devUser'
import { localSignedInMarker, type SignedInMarker } from '@/services/signedInMarker'
import { localData, type LocalData } from '@/services/storage/localData'
import { clearUserLocalKeys } from '@/services/storage/localKeys'
import { liveSocket, type ServerEvents } from '@/services/sync/socket'
import type { DeleteMeRequest, DevLoginRequest, MeResponse } from '@/types/api'

/**
 * unknown: not checked yet. anonymous: the server says nobody is logged in.
 * error: the server could not answer; the user is NOT treated as logged out,
 * so a short outage does not throw anyone out.
 */
export type AuthStatus = 'unknown' | 'loading' | 'authenticated' | 'anonymous' | 'error'

/** The part of the local data the store needs: the profile of the owner. */
export type LocalProfile = Pick<LocalData, 'readMe' | 'claim' | 'clear'> &
  Partial<Pick<LocalData, 'onOpenedLate'>>

// A profile stored by an app version before displayNameSet existed (ADR
// 0015, R2): until the next GET /me the name counts as the Google name.
// Before features existed, nothing unreleased was on.
function withDefaults(me: MeResponse): MeResponse {
  return {
    ...me,
    displayNameSet: me.displayNameSet ?? false,
    features: { recipes: me.features?.recipes === true },
  }
}

/**
 * Builds the store around a service and the dev user. Setup stores cannot
 * take parameters, so this factory is how tests inject fakes.
 *
 * devUser is set only in development: if the backend reports nobody (or
 * somebody else) as logged in, the store logs in as devUser by itself.
 * marker remembers across visits that someone was signed in.
 *
 * local keeps the profile on the device, so the app can start without a
 * network (ADR 0006): at startup the stored profile counts at once, and
 * GET /me confirms it in the background. events tells when the live socket
 * is back (ready), to confirm a stored profile that could not be checked.
 * If the storage opens only after the sign-in (#489), the profile goes to the
 * device then; the server is asked first who that is, as another tab may have
 * changed it. If it opens after a start that failed (no network, a slow
 * device), the start is made up for with the stored profile.
 */
export function defineAuthStore(
  service: AuthService,
  devUser: DevLoginRequest | null,
  marker: SignedInMarker = localSignedInMarker,
  local: LocalProfile = localData,
  events: ServerEvents = liveSocket,
) {
  return defineStore('auth', () => {
    const user = ref<MeResponse | null>(null)
    const status = ref<AuthStatus>('unknown')
    const errorCode = ref<string | null>(null)
    // True when the user was signed in and the session ran out; the login
    // page then explains why it is shown. Reset by the next sign-in.
    const sessionExpired = ref(false)
    // True while the user is the profile stored on this device and the
    // server has not confirmed it yet (started without a network).
    const fromCache = ref(false)
    // Counts applied answers of GET /me. Unlike a profile from a server write
    // (applyProfile), only these may overwrite local preferences. A write
    // remembers the count when it starts: if it changed, its answer may be
    // older than the profile on screen.
    const meLoads = ref(0)
    // Counts starts made up for (startLate). The page on screen was built
    // without a user, so App.vue builds it again.
    const lateStarts = ref(0)

    // Recipes are shown only where the server routes them (features in
    // GET /me, #285); offline the stored profile decides. `?.` also covers
    // an answer of an older backend during a deployment.
    const recipesEnabled = computed(() => user.value?.features?.recipes === true)

    // Counts logouts and expired sessions. A check of /me that started
    // before one of them must not sign the user in again.
    let signOuts = 0

    // Counts profiles applied from server writes (applyProfile). A GET /me that
    // started before one of them may be older than the profile on screen.
    let profileWrites = 0

    // The router guard and a view may both call load(); they share one run.
    let running: Promise<void> | null = null

    /**
     * Finds out who is signed in. On the first call a profile stored on the
     * device counts at once, and the server confirms it in the background;
     * otherwise this waits for the server.
     */
    function load(): Promise<void> {
      running ??= loadOnce().finally(() => {
        running = null
      })
      return running
    }

    async function loadOnce() {
      // Only at startup: after a logout or an expired session the stored
      // profile must not sign anyone in again.
      if (status.value === 'unknown') {
        status.value = 'loading'
        const stored = await local.readMe()
        if (status.value !== 'loading') {
          // Logged out in the meantime.
          return
        }
        if (stored) {
          user.value = withDefaults(stored)
          fromCache.value = true
          status.value = 'authenticated'
          void check()
          return
        }
      }
      await check()
    }

    // The storage opened only after the user on screen signed in, so it does
    // not know them yet; the next check claims it.
    let claimDue = false
    let claiming = false

    // Asks the server who is signed in; load and the ready event share one run.
    let checking: Promise<void> | null = null

    function check(): Promise<void> {
      checking ??= checkOnce().finally(() => {
        checking = null
      })
      return checking
    }

    async function checkOnce() {
      const startedAt = signOuts
      const writesAtStart = profileWrites
      // A profile on screen stays while the server is asked: one stored on
      // the device, or the signed-in user asked again after an event.
      const shown = user.value !== null
      if (!shown) {
        status.value = 'loading'
      }
      errorCode.value = null
      try {
        let me = await getMeOrNull()
        if (devUser && me?.email !== devUser.email) {
          await service.devLogin(devUser)
          me = await getMeOrNull()
        }
        // Signed out while waiting: the answer is out of date, and the
        // profile must not land on the device again after a logout.
        if (startedAt !== signOuts) {
          return
        }
        // A profile was written in the meantime: the answer (even a 401) may
        // be older than it. Ask once more; that answer starts after the write
        // and also sees changes from other devices. void, not await: recheck
        // waits for this very check.
        if (writesAtStart !== profileWrites) {
          void recheck()
          return
        }
        if (me) {
          // Before the user changes, so the stores of a new user never find
          // the data of the previous one. claim wipes the device data of
          // another user; the per-user localStorage keys go with it.
          const previous = await local.readMe({ anyVersion: true })
          if (previous && previous.id !== me.id) {
            clearUserLocalKeys()
          }
          claiming = true
          try {
            await local.claim(me)
          } finally {
            claiming = false
          }
          claimDue = false
          if (startedAt !== signOuts) {
            return
          }
          // Written while claiming: the recheck puts the newer profile back
          // on the device.
          if (writesAtStart !== profileWrites) {
            void recheck()
            return
          }
        }
        user.value = me
        meLoads.value++
        fromCache.value = false
        if (me) {
          status.value = 'authenticated'
          sessionExpired.value = false
          marker.set()
        } else {
          // Nobody is signed in now. If somebody was on the last visit, the
          // session ran out in between (or was ended on another device). The
          // stored data stays for when the same user signs in again.
          status.value = 'anonymous'
          sessionExpired.value ||= marker.isSet()
          marker.clear()
        }
      } catch (err) {
        errorCode.value = apiErrorCode(err)
        // Offline with a profile on screen: the user stays signed in.
        if (!shown) {
          status.value = 'error'
        }
      }
    }

    // A check for an event must see the state after it. One that runs
    // already may have asked before the change, so one more follows it; a
    // burst of events (one groupChanged per household) shares that one.
    let recheckQueued: Promise<void> | null = null

    function recheck(): Promise<void> {
      if (!checking) {
        return check()
      }
      // Also after a failed check, or no event would ask again (as coalesce).
      const after = () => {
        recheckQueued = null
        return check()
      }
      recheckQueued ??= checking.then(after, after)
      return recheckQueued
    }

    // The socket only connects with a valid session: now the server can
    // confirm a profile that came from the device.
    events.on('ready', () => {
      if (fromCache.value || claimDue) {
        void check()
      }
    })

    local.onOpenedLate?.(() => {
      // The claim itself calls this once more.
      if (claiming) return
      if (!user.value) {
        void startLate()
        return
      }
      claimDue = true
      void recheck()
    })

    // The app could not start: the stored profile was not readable yet, and the
    // server did not answer. Nothing else would start it, as the router asks
    // only once. Now the profile can be read.
    async function startLate() {
      // The start may still wait for the server, which may answer after all.
      while (running) await running
      if (status.value !== 'error' || signOuts > 0) return
      status.value = 'unknown'
      await load()
      if (user.value) lateStarts.value++
    }

    // The user changed their display name on another device: the server
    // tells every household of theirs, with them as the actor. Also comes
    // for their own group renames; one more GET /me is harmless then.
    events.on('groupChanged', ({ payload }) => {
      if (status.value === 'authenticated' && payload.actorId === user.value?.id) {
        void recheck()
      }
    })

    // 401 is an answer ("nobody"), not a failure; everything else is.
    async function getMeOrNull(): Promise<MeResponse | null> {
      try {
        return await service.getMe()
      } catch (err) {
        if (err instanceof ApiError && err.status === HTTP_STATUS_UNAUTHORIZED) {
          return null
        }
        throw err
      }
    }

    /**
     * Called when the server answers 401 although the user is signed in.
     * Returns false if nobody was signed in: a 401 while loading (that is
     * just "nobody") or a second one right after the first changes nothing.
     */
    function expireSession(): boolean {
      if (status.value !== 'authenticated') {
        return false
      }
      signOuts++
      user.value = null
      fromCache.value = false
      status.value = 'anonymous'
      sessionExpired.value = true
      marker.clear()
      return true
    }

    /**
     * Logs out on the server and clears local state and device data only after
     * the server confirms. If the request fails (offline, proxy error, 5xx),
     * the HttpOnly session cookie and server session may still be active:
     * clearing local state anyway would falsely appear signed out on a shared
     * device and silently drop pending outbox entries. Keeping state lets the
     * user see the error and retry (even after a backend 500 that already
     * cleared the cookie, a retry returns 204 and clears the device cleanly).
     */
    async function logout() {
      await service.logout()
      await signOutLocally()
    }

    // The local part of leaving: shared by logout and deleteAccount.
    async function signOutLocally() {
      signOuts++
      const userId = user.value?.id
      user.value = null
      fromCache.value = false
      status.value = 'anonymous'
      // Left on purpose: no "your session ran out" next time.
      sessionExpired.value = false
      marker.clear()
      // Before local.clear: household and list IDs must go even if
      // IndexedDB fails.
      clearUserLocalKeys()
      await local.clear(userId)
    }

    /**
     * Deletes the account on the server and, once that worked, cleans up
     * like a logout (the server session is gone with the account). On
     * failure nothing changes, so the dialog can show the error and retry.
     */
    async function deleteAccount(request: DeleteMeRequest) {
      await service.deleteMe(request)
      // The account is gone: a failed local cleanup must not look like a
      // failed deletion. Leftover device data is cleared by the next claim.
      try {
        await signOutLocally()
      } catch (err) {
        console.warn('account deletion: local cleanup failed', err)
      }
    }

    /**
     * Replaces the current profile after a server write (e.g. PATCH /me) and
     * updates the device cache. since is meLoads from when the write started.
     * Ignored if nobody is signed in or another user took over while the
     * request was in flight. If a GET /me was applied in the meantime, the
     * answer is discarded and /me asked once more. Otherwise a GET /me still
     * running is discarded and asked again (checkOnce).
     */
    async function applyProfile(me: MeResponse, since: number): Promise<void> {
      if (status.value !== 'authenticated' || user.value?.id !== me.id) {
        return
      }
      // A GET /me answered while the write ran: nobody knows which one is
      // newer. Ask once more; that answer starts after the write. void, not
      // await: the dialog does not wait for /me.
      if (meLoads.value !== since) {
        void recheck()
        return
      }
      user.value = me
      profileWrites++
      await local.claim(me)
    }

    /**
     * Sets the user's own display name, already normalised by the caller
     * (services/names.ts). Rejects with the ApiError, so the dialog can show
     * it; the profile stays as it was then.
     */
    async function updateDisplayName(displayName: string): Promise<void> {
      // Before the request: an argument read after the await would be too late.
      const since = meLoads.value
      const me = await service.setDisplayName({ displayName })
      await applyProfile(me, since)
    }

    /** Goes back to the name from Google; rejects like updateDisplayName. */
    async function resetDisplayName(): Promise<void> {
      const since = meLoads.value
      const me = await service.resetDisplayName()
      await applyProfile(me, since)
    }

    // Lets the login page offer the dev login again after a logout, without
    // a page reload. null outside development.
    const devUserEmail = devUser?.email ?? null

    return {
      user,
      status,
      errorCode,
      sessionExpired,
      fromCache,
      meLoads,
      lateStarts,
      recipesEnabled,
      devUserEmail,
      load,
      applyProfile,
      updateDisplayName,
      resetDisplayName,
      expireSession,
      logout,
      deleteAccount,
    }
  })
}

// import.meta.env.DEV is replaced by false in production builds, so the
// production store never logs in by itself and resolveDevUser is dropped
// from the bundle. authService.devLogin stays in it, but the backend only
// registers that route in development.
export const useAuthStore = defineAuthStore(
  authService,
  import.meta.env.DEV ? resolveDevUser(import.meta.env, window.location.search) : null,
)
