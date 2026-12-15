import { describe, expect, it } from 'vitest'

import {
  autoScrollSpeed,
  clampOffset,
  isOutside,
  keyboardTarget,
  type RowBox,
  shiftOf,
  slotTop,
  targetIndex,
  toIndexAfter,
} from '../sortDrag'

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

// Rows of different heights (a note or the quantity under the name makes a
// row taller), 6px apart: middles at 29, 102, 175 and 259; the last ends at 308.
const ROWS: RowBox[] = [
  { id: 'a', top: 0, height: 58 },
  { id: 'b', top: 64, height: 76 },
  { id: 'c', top: 146, height: 58 },
  { id: 'd', top: 210, height: 98 },
]

describe('clampOffset', () => {
  it.each([
    { name: 'inside', from: 1, dy: 40, expected: 40 },
    { name: 'above the first row', from: 1, dy: -100, expected: -64 },
    { name: 'below the last row', from: 1, dy: 400, expected: 168 },
    { name: 'the first row up', from: 0, dy: -10, expected: 0 },
    { name: 'the last row down', from: 3, dy: 10, expected: 0 },
  ])('$name: $dy → $expected', ({ from, dy, expected }) => {
    expect(clampOffset(ROWS, from, dy)).toBe(expected)
  })
})

describe('targetIndex', () => {
  it.each([
    { name: 'same place', from: 1, dy: 0, expected: 1 },
    { name: 'up, the top just below the middle above', from: 1, dy: -34, expected: 1 },
    { name: 'up, the top exactly on the middle above', from: 1, dy: -35, expected: 1 },
    { name: 'up, the top past the middle above', from: 1, dy: -36, expected: 0 },
    { name: 'down, the bottom exactly on the middle below', from: 1, dy: 35, expected: 1 },
    { name: 'down, the bottom past the middle below', from: 1, dy: 36, expected: 2 },
    { name: 'all the way down', from: 1, dy: 168, expected: 3 },
    { name: 'a tall row all the way up', from: 3, dy: -210, expected: 0 },
    { name: 'a short row all the way down', from: 0, dy: 250, expected: 3 },
    { name: 'the first row, unmoved', from: 0, dy: 0, expected: 0 },
  ])('$name', ({ from, dy, expected }) => {
    expect(targetIndex(ROWS, from, dy)).toBe(expected)
  })
})

describe('shiftOf', () => {
  it.each([
    { name: 'down: a row in between moves up', index: 2, from: 1, to: 3, expected: -82 },
    { name: 'down: the target row moves up', index: 3, from: 1, to: 3, expected: -82 },
    { name: 'down: a row above stays', index: 0, from: 1, to: 3, expected: 0 },
    { name: 'up: the target row moves down', index: 1, from: 3, to: 1, expected: 82 },
    { name: 'up: a row in between moves down', index: 2, from: 3, to: 1, expected: 82 },
    { name: 'up: a row above stays', index: 0, from: 3, to: 1, expected: 0 },
    { name: 'same place', index: 2, from: 1, to: 1, expected: 0 },
  ])('$name', ({ index, from, to, expected }) => {
    expect(shiftOf(index, from, to, 82)).toBe(expected)
  })
})

describe('slotTop', () => {
  it.each([
    { name: 'up: the top of the target row', from: 3, to: 1, expected: 64 },
    { name: 'down: ends where the target row ends', from: 1, to: 3, expected: 232 },
    { name: 'down, same height', from: 0, to: 2, expected: 146 },
    { name: 'same place', from: 2, to: 2, expected: 146 },
  ])('$name', ({ from, to, expected }) => {
    expect(slotTop(ROWS, from, to)).toBe(expected)
  })
})

describe('autoScrollSpeed', () => {
  // A screen from 0 to 800, edge zones of 56px, at most 14px per frame.
  it.each([
    { name: 'middle', y: 400, expected: 0 },
    { name: 'start of the bottom zone', y: 744, expected: 0 },
    { name: 'half way into the bottom zone', y: 772, expected: 7 },
    { name: 'bottom edge', y: 800, expected: 14 },
    { name: 'beyond the bottom edge', y: 900, expected: 14 },
    { name: 'start of the top zone', y: 56, expected: 0 },
    { name: 'half way into the top zone', y: 28, expected: -7 },
    { name: 'top edge', y: 0, expected: -14 },
    { name: 'beyond the top edge', y: -30, expected: -14 },
  ])('$name: $y → $expected', ({ y, expected }) => {
    expect(autoScrollSpeed(y, 0, 800)).toBeCloseTo(expected)
  })

  it('takes the zone and the speed as options', () => {
    expect(autoScrollSpeed(95, 0, 100, 10, 4)).toBeCloseTo(2)
  })
})

describe('isOutside', () => {
  const rect = { left: 0, top: 100, right: 390, bottom: 500 }

  it.each([
    { name: 'inside', x: 200, y: 300, expected: false },
    { name: 'within the margin below', x: 200, y: 548, expected: false },
    { name: 'within the margin left', x: -48, y: 300, expected: false },
    { name: 'below', x: 200, y: 549, expected: true },
    { name: 'above', x: 200, y: 51, expected: true },
    { name: 'left', x: -49, y: 300, expected: true },
    { name: 'right', x: 439, y: 300, expected: true },
  ])('$name', ({ x, y, expected }) => {
    expect(isOutside({ x, y }, rect, 48)).toBe(expected)
  })
})

describe('toIndexAfter', () => {
  it.each([
    {
      name: 'nothing changed: right after the item before',
      ids: ['a', 'b', 'c', 'd'],
      item: 'a',
      before: 'c',
      after: 'd',
      expected: 2,
    },
    {
      name: 'a new item of another device in between',
      ids: ['a', 'b', 'x', 'c', 'd'],
      item: 'a',
      before: 'c',
      after: 'd',
      expected: 3,
    },
    {
      name: 'the item before is gone: before the item after',
      ids: ['a', 'b', 'd'],
      item: 'a',
      before: 'c',
      after: 'd',
      expected: 1,
    },
    {
      name: 'both neighbours are gone',
      ids: ['a', 'b'],
      item: 'a',
      before: 'c',
      after: 'd',
      expected: null,
    },
    { name: 'to the top', ids: ['a', 'b', 'c'], item: 'c', before: null, after: 'a', expected: 0 },
    { name: 'to the end', ids: ['a', 'b', 'c'], item: 'a', before: 'c', after: null, expected: 2 },
  ])('$name', ({ ids, item, before, after, expected }) => {
    expect(toIndexAfter(ids, item, before, after)).toBe(expected)
  })
})
