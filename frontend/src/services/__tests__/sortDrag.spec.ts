import { describe, expect, it } from 'vitest'

import { keyboardTarget } from '../sortDrag'

describe('keyboardTarget', () => {
  it.each([
    { index: 1, count: 3, key: 'ArrowUp', expected: 0 },
    { index: 1, count: 3, key: 'ArrowDown', expected: 2 },
    { index: 0, count: 3, key: 'ArrowDown', expected: 1 },
    { index: 2, count: 3, key: 'ArrowUp', expected: 1 },
    { index: 0, count: 3, key: 'ArrowUp', expected: null },
    { index: 2, count: 3, key: 'ArrowDown', expected: null },
    { index: 0, count: 1, key: 'ArrowUp', expected: null },
    { index: 0, count: 1, key: 'ArrowDown', expected: null },
  ] as const)('$key from $index of $count → $expected', ({ index, count, key, expected }) => {
    expect(keyboardTarget(index, count, key)).toBe(expected)
  })
})
