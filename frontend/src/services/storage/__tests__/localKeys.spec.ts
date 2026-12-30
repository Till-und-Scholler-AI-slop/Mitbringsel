import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { LOCALE_STORAGE_KEY } from '@/i18n'
import { LAST_LIST_STORAGE_KEY } from '@/services/lastList'
import { OVERVIEW_STORAGE_KEY } from '@/services/contextOverview'
import { GROUP_SWITCH_STORAGE_KEY, GROUPED_LISTS_STORAGE_KEY } from '@/services/groupedLists'
import { PENDING_STORAGE_KEY, THEME_STORAGE_KEY } from '@/services/preferences'
import { RECENT_TARGETS_STORAGE_KEY } from '@/services/recentTargets'
import { SCREEN_ON_STORAGE_KEY } from '@/services/screenOn'
import { SIGNED_IN_STORAGE_KEY } from '@/services/signedInMarker'

import { clearUserLocalKeys, USER_STORAGE_KEYS } from '../localKeys'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('clearUserLocalKeys', () => {
  it('removes every per-user key and keeps device preferences', () => {
    for (const key of USER_STORAGE_KEYS) localStorage.setItem(key, 'x')
    localStorage.setItem(LOCALE_STORAGE_KEY, 'en')
    localStorage.setItem(THEME_STORAGE_KEY, 'dark')
    localStorage.setItem(GROUP_SWITCH_STORAGE_KEY, 'used')
    localStorage.setItem(SCREEN_ON_STORAGE_KEY, 'on')

    clearUserLocalKeys()

    for (const key of USER_STORAGE_KEYS) expect(localStorage.getItem(key)).toBeNull()
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en')
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('dark')
    expect(localStorage.getItem(GROUP_SWITCH_STORAGE_KEY)).toBe('used')
    expect(localStorage.getItem(SCREEN_ON_STORAGE_KEY)).toBe('on')
  })

  it('lists the known per-user keys, not the locale or theme', () => {
    expect(USER_STORAGE_KEYS).toEqual(
      expect.arrayContaining([
        SIGNED_IN_STORAGE_KEY,
        LAST_LIST_STORAGE_KEY,
        OVERVIEW_STORAGE_KEY,
        PENDING_STORAGE_KEY,
        RECENT_TARGETS_STORAGE_KEY,
        GROUPED_LISTS_STORAGE_KEY,
      ]),
    )
    expect(USER_STORAGE_KEYS).not.toContain(LOCALE_STORAGE_KEY)
    expect(USER_STORAGE_KEYS).not.toContain(THEME_STORAGE_KEY)
  })

  it('does not throw when localStorage does', () => {
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })

    expect(() => clearUserLocalKeys()).not.toThrow()
  })
})
