import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import {
  clearPending,
  PENDING_STORAGE_KEY,
  readPending,
  readStoredTheme,
  storeTheme,
  THEME_STORAGE_KEY,
  writePending,
} from '../preferences'

beforeEach(() => {
  localStorage.clear()
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('stored theme', () => {
  it('round-trips a valid theme', () => {
    storeTheme('dark')
    expect(readStoredTheme()).toBe('dark')
  })

  it('ignores unsupported values', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'pink')
    expect(readStoredTheme()).toBeNull()
  })
})

describe('pending preferences', () => {
  it('round-trips and clears pending preferences', () => {
    writePending({ userId: 'u1', locale: 'en' })
    expect(readPending()).toEqual({ userId: 'u1', locale: 'en' })

    writePending({ userId: 'u1', locale: 'en', theme: 'dark' })
    expect(readPending()).toEqual({ userId: 'u1', locale: 'en', theme: 'dark' })

    clearPending()
    expect(readPending()).toBeNull()
  })

  it.each([
    ['broken json', '{not json'],
    ['non-object', '"hello"'],
    ['missing userId', JSON.stringify({ locale: 'en' })],
    ['empty userId', JSON.stringify({ userId: '', locale: 'en' })],
    ['invalid locale', JSON.stringify({ userId: 'u1', locale: 'fr' })],
    ['invalid theme', JSON.stringify({ userId: 'u1', theme: 'neon' })],
    ['no preference fields', JSON.stringify({ userId: 'u1' })],
  ])('returns null for %s', (_name, raw) => {
    localStorage.setItem(PENDING_STORAGE_KEY, raw)
    expect(readPending()).toBeNull()
  })
})

describe('throwing localStorage', () => {
  it('returns null and does not throw when localStorage is blocked', () => {
    const error = () => {
      throw new DOMException('blocked', 'SecurityError')
    }
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(error)
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(error)
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(error)

    expect(readStoredTheme()).toBeNull()
    expect(readPending()).toBeNull()
    expect(() => storeTheme('dark')).not.toThrow()
    expect(() => writePending({ userId: 'u1', theme: 'dark' })).not.toThrow()
    expect(() => clearPending()).not.toThrow()
  })
})
