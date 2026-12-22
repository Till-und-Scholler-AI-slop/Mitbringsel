import { afterEach, describe, expect, it, vi } from 'vitest'

import { GROUPED_LISTS_STORAGE_KEY, isGrouped, rememberGrouped } from '../groupedLists'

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
