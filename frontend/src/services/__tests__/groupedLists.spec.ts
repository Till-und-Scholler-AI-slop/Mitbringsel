import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  GROUP_SWITCH_STORAGE_KEY,
  GROUPED_LISTS_STORAGE_KEY,
  isGrouped,
  isGroupSwitchNew,
  noteGroupSwitchUsed,
  rememberGrouped,
} from '../groupedLists'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('groupedLists', () => {
  it('shows a list flat until it is switched on', () => {
    expect(isGrouped('l1')).toBe(false)
  })

  it('remembers each list on its own', () => {
    rememberGrouped('l1', true)
    rememberGrouped('l2', true)
    rememberGrouped('l1', false)

    expect(isGrouped('l1')).toBe(false)
    expect(isGrouped('l2')).toBe(true)
  })

  it('stores a list only once', () => {
    rememberGrouped('l1', true)
    rememberGrouped('l1', true)

    expect(localStorage.getItem(GROUPED_LISTS_STORAGE_KEY)).toBe('["l1"]')
  })

  it.each(['not json', '{"l1":true}', 'null', '"l1"'])('ignores the broken value %s', (value) => {
    localStorage.setItem(GROUPED_LISTS_STORAGE_KEY, value)

    expect(isGrouped('l1')).toBe(false)

    rememberGrouped('l1', true)
    expect(isGrouped('l1')).toBe(true)
  })

  it('works without storage instead of failing', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })

    expect(() => rememberGrouped('l1', true)).not.toThrow()
    expect(isGrouped('l1')).toBe(false)
  })
})

// The 14 days and a blocked storage: GroupSwitch.spec.ts.
describe('the switch on this device', () => {
  it('keeps only the time it was first shown, then only that it was used', () => {
    const before = Date.now()
    expect(isGroupSwitchNew()).toBe(true)
    const stored = localStorage.getItem(GROUP_SWITCH_STORAGE_KEY)
    expect(Number(stored)).toBeGreaterThanOrEqual(before)

    // Showing it again does not start the time again.
    vi.spyOn(Date, 'now').mockReturnValue(before + 60_000)
    expect(isGroupSwitchNew()).toBe(true)
    expect(localStorage.getItem(GROUP_SWITCH_STORAGE_KEY)).toBe(stored)

    expect(noteGroupSwitchUsed()).toBe(true)
    expect(localStorage.getItem(GROUP_SWITCH_STORAGE_KEY)).toBe('used')
    expect(noteGroupSwitchUsed()).toBe(false)
    expect(isGroupSwitchNew()).toBe(false)
  })

  it.each(['', 'not a time', '-5', '9999999999999'])(
    'starts the time again for the broken value "%s"',
    (value) => {
      localStorage.setItem(GROUP_SWITCH_STORAGE_KEY, value)

      expect(isGroupSwitchNew()).toBe(true)
      expect(Number(localStorage.getItem(GROUP_SWITCH_STORAGE_KEY))).toBeLessThanOrEqual(Date.now())
      expect(Number(localStorage.getItem(GROUP_SWITCH_STORAGE_KEY))).toBeGreaterThan(0)
    },
  )
})
