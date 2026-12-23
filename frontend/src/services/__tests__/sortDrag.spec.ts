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
  neighboursInNewGroup,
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

// The grouped view: the headings stand between the rows. "frozen" is a group
// that someone emptied during the drag, "x" a row that came after the lift.
describe('a sequence with headings', () => {
  const head = (id: string, top: number): RowBox => ({ id, top, height: 26, rowsTop: top + 30 })
  const row = (id: string, top: number, height = 58): RowBox => ({ id, top, height })
  const BOXES: RowBox[] = [
    head('chilled', 0),
    row('milk', 30),
    row('eggs', 94, 90),
    { ...row('x', 190), late: true },
    head('pantry', 266),
    row('rice', 296),
    head('frozen', 372),
  ]
  const GAP = 6
  const RICE = 5

  it.each([
    // Between Eier (middle 139) and the heading (top 266): never next to x.
    { name: 'the end of the group above, not after a late row', dy: -31, to: 3, top: 190 },
    { name: 'the middle of the group above', dy: -200, to: 2, top: 94 },
    { name: 'the top, below the first heading', dy: -266, to: 1, top: 30 },
    { name: 'its own place, on its own heading', dy: -29, to: RICE, top: 296 },
    // Its heading moves up by 64px, and the row stands below it.
    { name: 'an empty group below', dy: 42, to: 6, top: 338 },
  ])('$name', ({ dy, to, top }) => {
    expect(clampOffset(BOXES, RICE, dy, GAP)).toBe(dy)
    expect(targetIndex(BOXES, RICE, dy)).toBe(to)
    expect(slotTop(BOXES, RICE, to, GAP)).toBe(top)
  })

  it('goes no further than the first and the last place', () => {
    expect(clampOffset(BOXES, RICE, -1000, GAP)).toBe(-266)
    expect(clampOffset(BOXES, RICE, 1000, GAP)).toBe(42)
  })

  it('stops below the first heading of the lift, not below one that came later', () => {
    const boxes = [
      { ...head('late', 0), late: true },
      { ...row('x', 30), late: true },
      head('a', 106),
      row('low', 136),
      row('dragged', 200),
    ]
    const dy = clampOffset(boxes, 4, -1000, GAP)
    expect(dy).toBe(136 - 200)
    expect(targetIndex(boxes, 4, dy)).toBe(3)
  })

  it('reaches the first and the last place with a tall row', () => {
    const boxes = [head('a', 0), row('low', 30), head('b', 106), row('tall', 136, 300)]
    expect(targetIndex(boxes, 3, clampOffset(boxes, 3, -1000, GAP))).toBe(1)
    const down = [head('a', 0), row('tall', 30, 300), head('b', 348), row('low', 378)]
    expect(targetIndex(down, 1, clampOffset(down, 1, 1000, GAP))).toBe(3)
  })
})

describe('neighboursInNewGroup', () => {
  it.each([
    {
      name: 'the top goes above items that joined with it',
      before: ['a', 'b'],
      after: ['mate', 'a', 'item', 'b'],
      drop: { beforeId: null, afterId: 'a' },
      afterId: 'mate',
    },
    {
      name: 'the top stays below what someone else put there',
      before: ['new', 'a'],
      after: ['new', 'mate', 'a', 'item'],
      drop: { beforeId: null, afterId: 'a' },
      afterId: 'mate',
    },
    {
      name: 'the top without others',
      before: ['a'],
      after: ['item', 'a'],
      drop: { beforeId: null, afterId: 'a' },
      afterId: 'a',
    },
    {
      name: 'below a row nothing changes',
      before: ['a', 'b'],
      after: ['mate', 'a', 'item', 'b'],
      drop: { beforeId: 'a', afterId: 'b' },
      afterId: 'b',
    },
  ])('$name', ({ before, after, drop, afterId }) => {
    expect(neighboursInNewGroup(before, after, 'item', drop)).toEqual({ ...drop, afterId })
  })
})
