import { afterEach, describe, expect, it, vi } from 'vitest'

import { RECENT_TARGETS_STORAGE_KEY, recentTargets, rememberTarget } from '../recentTargets'

afterEach(() => {
  localStorage.clear()
  vi.restoreAllMocks()
})

describe('recentTargets', () => {
  it('is empty before the first recipe', () => {
    expect(recentTargets()).toEqual([])
  })

  it('keeps the last three lists, newest first', () => {
    for (const id of ['l1', 'l2', 'l3', 'l4']) rememberTarget(id)

    expect(recentTargets()).toEqual(['l4', 'l3', 'l2'])
  })

  it('moves a list used again to the front instead of naming it twice', () => {
    for (const id of ['l1', 'l2', 'l1']) rememberTarget(id)

    expect(recentTargets()).toEqual(['l1', 'l2'])
  })

  it.each([
    ['not json', []],
    ['null', []],
    ['{"g1":"l1"}', []],
    ['["l1",7,null,"l2"]', ['l1', 'l2']],
    ['["l1","l2","l3","l4"]', ['l1', 'l2', 'l3']],
  ])('reads a stored %s without failing', (stored, want) => {
    localStorage.setItem(RECENT_TARGETS_STORAGE_KEY, stored)

    expect(recentTargets()).toEqual(want)
  })

  it('works without storage instead of failing', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })

    expect(() => rememberTarget('l1')).not.toThrow()
    expect(recentTargets()).toEqual([])
  })
})
