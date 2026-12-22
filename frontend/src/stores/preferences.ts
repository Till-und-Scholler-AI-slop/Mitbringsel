import { onScopeDispose, readonly, ref, watch } from 'vue'
import { defineStore } from 'pinia'

import { initialLocale, isSupported, LOCALE_STORAGE_KEY, type Locale } from '@/i18n'
import { authService, type AuthService } from '@/services/api/auth'
import { ApiError, ERROR_CODE_UNKNOWN, HTTP_STATUS_UNAUTHORIZED } from '@/services/api/client'
import {
  DEFAULT_THEME,
  isTheme,
  localPreferencesStorage,
  THEME_STORAGE_KEY,
  type PendingPreferences,
  type PreferencesStorage,
  type Theme,
} from '@/services/preferences'
import { liveSocket, type ServerEvents } from '@/services/sync/socket'
import { useAuthStore } from '@/stores/auth'
import type { UpdateMeRequest } from '@/types/api'

/** Delay before retrying a PATCH /me after a 5xx, or a 4xx that is not from the backend. */
export const PREFERENCES_RETRY_MS = 30_000

export interface PreferenceRejection {
  /** The API error code returned by PATCH /me. */
  code: string
}

function diffPending(
  current: PendingPreferences,
  snapshot: PendingPreferences,
): PendingPreferences | null {
  const remaining: PendingPreferences = { userId: current.userId }
  if (current.locale !== undefined && current.locale !== snapshot.locale) {
    remaining.locale = current.locale
  }
  if (current.theme !== undefined && current.theme !== snapshot.theme) {
    remaining.theme = current.theme
  }
  return remaining.locale !== undefined || remaining.theme !== undefined ? remaining : null
}

/**
 * Manages language and theme preferences: applies changes locally at once,
 * syncs them to the user profile via PATCH /me, and retries unsent changes on
 * reconnect (ADR 0011). DOM-free; App.vue applies locale and theme to the document.
 */
export function definePreferencesStore(
  service: Pick<AuthService, 'updateMe'>,
  storage: PreferencesStorage = localPreferencesStorage,
  events: ServerEvents = liveSocket,
  languages: () => readonly string[] = () => navigator.languages,
) {
  return defineStore('preferences', () => {
    const auth = useAuthStore()

    const locale = ref<Locale>(initialLocale(languages(), storage.readLocale()))
    const theme = ref<Theme>(storage.readTheme() ?? DEFAULT_THEME)

    let sending = false
    let retryTimer: ReturnType<typeof setTimeout> | null = null
    const rejectionListeners = new Set<(rejection: PreferenceRejection) => void>()

    function clearRetryTimer() {
      if (retryTimer !== null) {
        clearTimeout(retryTimer)
        retryTimer = null
      }
    }

    function scheduleRetry() {
      if (retryTimer !== null) return
      retryTimer = setTimeout(() => {
        retryTimer = null
        void flush()
      }, PREFERENCES_RETRY_MS)
    }

    function applyLocalLocale(next: Locale) {
      locale.value = next
      storage.storeLocale(next)
    }

    function applyLocalTheme(next: Theme) {
      theme.value = next
      storage.storeTheme(next)
    }

    function enqueue(userId: string, patch: { locale?: Locale; theme?: Theme }) {
      const existing = storage.readPending()
      const next: PendingPreferences =
        existing && existing.userId === userId ? { ...existing } : { userId }
      if (patch.locale !== undefined) next.locale = patch.locale
      if (patch.theme !== undefined) next.theme = patch.theme
      storage.writePending(next)
      void flush()
    }

    function removeSnapshotFromPending(snapshot: PendingPreferences) {
      const current = storage.readPending()
      if (current && current.userId === snapshot.userId) {
        const remaining = diffPending(current, snapshot)
        if (remaining) {
          storage.writePending(remaining)
        } else {
          storage.clearPending()
        }
      }
    }

    function notifyRejected(code: string, userId: string) {
      if (auth.status !== 'authenticated' || auth.user?.id !== userId) return
      for (const listener of [...rejectionListeners]) {
        listener({ code })
      }
    }

    function handleError(err: unknown, snapshot: PendingPreferences): boolean {
      if (err instanceof ApiError && err.status !== undefined) {
        if (err.status === HTTP_STATUS_UNAUTHORIZED) {
          // Session expiry is handled centrally; keep pending for the next sign-in.
          return false
        }
        // Without a code of the API the answer is from a proxy, for example
        // while a deploy replaces the containers (verdictOf in the outbox).
        if (err.status >= 500 || err.code === ERROR_CODE_UNKNOWN) {
          scheduleRetry()
          return false
        }
        if (err.status >= 400) {
          removeSnapshotFromPending(snapshot)
          notifyRejected(err.code, snapshot.userId)
          return true
        }
      }
      // Network failure or unexpected error: keep pending and retry on the next socket `ready`.
      return false
    }

    async function flush(): Promise<void> {
      if (sending) return
      // Wait for the real /me; the reconcile watcher flushes then.
      if (auth.status !== 'authenticated' || !auth.user || auth.fromCache) return

      const snapshot = storage.readPending()
      if (!snapshot || snapshot.userId !== auth.user.id) return

      const body: UpdateMeRequest = {}
      if (snapshot.locale !== undefined) body.locale = snapshot.locale
      if (snapshot.theme !== undefined) body.theme = snapshot.theme
      if (body.locale === undefined && body.theme === undefined) {
        storage.clearPending()
        return
      }

      clearRetryTimer()
      sending = true
      let resend = false
      try {
        const since = auth.meLoads
        const me = await service.updateMe(body)
        resend = true

        removeSnapshotFromPending(snapshot)
        // Keep `sending` true while updating auth.user so the watcher below
        // cannot start a concurrent request; any remaining diff flushes next.
        await auth.applyProfile(me, since)
      } catch (err) {
        resend = handleError(err, snapshot)
      } finally {
        sending = false
      }

      if (resend && auth.status === 'authenticated' && !auth.fromCache && auth.user) {
        const next = storage.readPending()
        if (next && next.userId === auth.user.id) {
          void flush()
        }
      }
    }

    /** Switches the app language; syncs to the profile if signed in. */
    function setLocale(next: Locale) {
      applyLocalLocale(next)
      if (auth.status === 'authenticated' && auth.user) {
        enqueue(auth.user.id, { locale: next })
      }
    }

    /** Switches the app theme; syncs to the profile if signed in. */
    function setTheme(next: Theme) {
      applyLocalTheme(next)
      if (auth.status === 'authenticated' && auth.user) {
        enqueue(auth.user.id, { theme: next })
      }
    }

    /** Calls `listener` when the server rejects a preference update (4xx with an error code, other than 401). */
    function onRejected(listener: (rejection: PreferenceRejection) => void): () => void {
      rejectionListeners.add(listener)
      return () => {
        rejectionListeners.delete(listener)
      }
    }

    // Reconcile only on real GET /me answers, never on an unconfirmed cached
    // profile or on our own PATCH /me response (applyProfile): a late response
    // would overwrite a newer change made in another tab.
    let reconciledLoads = -1
    watch(
      () => (auth.fromCache ? null : auth.user),
      (me) => {
        if (!me) {
          clearRetryTimer()
          return
        }
        if (auth.meLoads === reconciledLoads) return
        reconciledLoads = auth.meLoads

        let pending = storage.readPending()
        if (pending && pending.userId !== me.id) {
          storage.clearPending()
          pending = null
        }

        if (!me.preferencesSet) {
          const nextLocale = pending?.locale ?? locale.value
          const nextTheme = pending?.theme ?? theme.value
          storage.writePending({ userId: me.id, locale: nextLocale, theme: nextTheme })
          // The sent values are the ones that count, also locally.
          applyLocalLocale(nextLocale)
          applyLocalTheme(nextTheme)
          void flush()
          return
        }

        if (pending) {
          if (pending.locale === undefined) {
            applyLocalLocale(me.locale)
          } else {
            applyLocalLocale(pending.locale)
          }
          if (pending.theme === undefined) {
            applyLocalTheme(me.theme)
          } else {
            applyLocalTheme(pending.theme)
          }
          void flush()
          return
        }

        applyLocalLocale(me.locale)
        applyLocalTheme(me.theme)
      },
      { immediate: true },
    )

    const stopReady = events.on('ready', () => {
      if (auth.status !== 'authenticated' || !auth.user) return
      const pending = storage.readPending()
      if (pending && pending.userId === auth.user.id) {
        void flush()
      }
    })

    // Follow preference changes made in another tab without sending again.
    function onStorage(event: StorageEvent) {
      if (
        event.key === LOCALE_STORAGE_KEY &&
        event.newValue !== null &&
        isSupported(event.newValue)
      ) {
        locale.value = event.newValue
      } else if (
        event.key === THEME_STORAGE_KEY &&
        event.newValue !== null &&
        isTheme(event.newValue)
      ) {
        theme.value = event.newValue
      }
    }
    window.addEventListener('storage', onStorage)

    onScopeDispose(() => {
      clearRetryTimer()
      stopReady()
      window.removeEventListener('storage', onStorage)
    })

    return {
      locale: readonly(locale),
      theme: readonly(theme),
      setLocale,
      setTheme,
      onRejected,
    }
  })
}

export const usePreferencesStore = definePreferencesStore(authService)
