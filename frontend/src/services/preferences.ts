import { isSupported, readStoredLocale, storeLocale, type Locale } from '@/i18n'
import type { Theme } from '@/types/api'

export type { Theme }

export const THEMES = ['light', 'dark', 'system'] as const satisfies readonly Theme[]
export const DEFAULT_THEME: Theme = 'system'

/** Device-level color scheme preference; survives logout like the locale. */
export const THEME_STORAGE_KEY = 'mitbringsel.theme'

/**
 * Unsent preference changes for one user, waiting for PATCH /me.
 * Per-user key: cleared on logout and user switch (see storage/localKeys.ts).
 */
export const PENDING_STORAGE_KEY = 'mitbringsel.preferences.pending'

export interface PendingPreferences {
  userId: string
  locale?: Locale
  theme?: Theme
}

/** Storage abstraction for the preferences store; tests replace it with an in-memory fake. */
export interface PreferencesStorage {
  readLocale(): Locale | null
  storeLocale(locale: Locale): void
  readTheme(): Theme | null
  storeTheme(theme: Theme): void
  readPending(): PendingPreferences | null
  writePending(pending: PendingPreferences): void
  clearPending(): void
}

export function isTheme(value: string): value is Theme {
  return (THEMES as readonly string[]).includes(value)
}

// localStorage can throw (blocked site data, some private modes). Without it
// the app still works, it just loses persistence across visits.
function withStorage<T>(action: (storage: Storage) => T, fallback: T): T {
  try {
    return action(localStorage)
  } catch {
    return fallback
  }
}

/** Reads the theme the user picked earlier, or null if none is stored. */
export function readStoredTheme(): Theme | null {
  return withStorage((s) => {
    const value = s.getItem(THEME_STORAGE_KEY)
    return value !== null && isTheme(value) ? value : null
  }, null)
}

/** Remembers the picked theme on this device. */
export function storeTheme(theme: Theme): void {
  withStorage((s) => s.setItem(THEME_STORAGE_KEY, theme), undefined)
}

function parsePending(raw: string): PendingPreferences | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(raw)
  } catch {
    return null
  }
  if (typeof parsed !== 'object' || parsed === null) {
    return null
  }
  const candidate = parsed as Record<string, unknown>
  if (typeof candidate.userId !== 'string' || candidate.userId.length === 0) {
    return null
  }

  const result: PendingPreferences = { userId: candidate.userId }
  if (candidate.locale !== undefined) {
    if (typeof candidate.locale !== 'string' || !isSupported(candidate.locale)) {
      return null
    }
    result.locale = candidate.locale
  }
  if (candidate.theme !== undefined) {
    if (typeof candidate.theme !== 'string' || !isTheme(candidate.theme)) {
      return null
    }
    result.theme = candidate.theme
  }
  if (result.locale === undefined && result.theme === undefined) {
    return null
  }
  return result
}

/** Reads unsent preference changes, or null if absent or malformed. */
export function readPending(): PendingPreferences | null {
  return withStorage((s) => {
    const raw = s.getItem(PENDING_STORAGE_KEY)
    return raw !== null ? parsePending(raw) : null
  }, null)
}

/** Persists unsent preference changes for retry after reload or reconnect. */
export function writePending(pending: PendingPreferences): void {
  withStorage((s) => s.setItem(PENDING_STORAGE_KEY, JSON.stringify(pending)), undefined)
}

/** Removes any unsent preference changes. */
export function clearPending(): void {
  withStorage((s) => s.removeItem(PENDING_STORAGE_KEY), undefined)
}

export const localPreferencesStorage: PreferencesStorage = {
  readLocale: readStoredLocale,
  storeLocale,
  readTheme: readStoredTheme,
  storeTheme,
  readPending,
  writePending,
  clearPending,
}
