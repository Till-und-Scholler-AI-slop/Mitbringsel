import { afterEach, describe, expect, it, vi } from 'vitest'

import { compareOrder, endKey, keysForMove } from '../sortOrder'
import { makeItem } from '@/test/fixtures'
import type { Item } from '@/types/api'

// Open items with the given keys, IDs i1, i2, … in that order.
function itemsWith(...keys: string[]): Item[] {
  return keys.map((sortKey, i) => makeItem({ id: `i${i + 1}`, sortKey }))
}

// The order after applying the changes of keysForMove.
function orderAfter(items: Item[], changes: { itemId: string; sortKey: string }[]): string[] {
  const keys = new Map(changes.map((change) => [change.itemId, change.sortKey]))
  return items
    .map((item) => ({ ...item, sortKey: keys.get(item.id) ?? item.sortKey }))
    .sort(compareOrder)
    .map((item) => item.id)
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('compareOrder', () => {
  it('sorts by key, byte by byte', () => {
    // 'Z' < 'a' as bytes, though localeCompare would say otherwise.
    const items = [
      makeItem({ id: 'x', sortKey: 'a1' }),
      makeItem({ id: 'y', sortKey: 'Zz' }),
      makeItem({ id: 'z', sortKey: 'a0V' }),
    ]
    expect(items.sort(compareOrder).map((item) => item.id)).toEqual(['y', 'z', 'x'])
  })

  it('breaks a tie by ID', () => {
    const items = [makeItem({ id: 'b', sortKey: 'a0' }), makeItem({ id: 'A', sortKey: 'a0' })]
    expect(items.sort(compareOrder).map((item) => item.id)).toEqual(['A', 'b'])
  })

  it('puts empty keys at the end, by createdAt, then ID', () => {
    const items = [
      makeItem({ id: 'late', sortKey: '', createdAt: '2026-01-01T10:00:02Z' }),
      makeItem({ id: 'b', sortKey: '', createdAt: '2026-01-01T10:00:01Z' }),
      makeItem({ id: 'keyed', sortKey: 'z0' }),
      makeItem({ id: 'a', sortKey: '', createdAt: '2026-01-01T10:00:01Z' }),
    ]
    expect(items.sort(compareOrder).map((item) => item.id)).toEqual(['keyed', 'a', 'b', 'late'])
  })
})

describe('endKey', () => {
  it('starts an empty list at a0', () => {
    expect(endKey([])).toBe('a0')
  })

  it('appends after the greatest key, checked items counted', () => {
    const items = [
      makeItem({ id: 'open', sortKey: 'a1' }),
      makeItem({ id: 'checked', sortKey: 'a5', checked: true }),
    ]
    expect(endKey(items)).toBe('a6')
  })

  it('ignores empty keys', () => {
    expect(endKey([makeItem({ sortKey: '' }), makeItem({ sortKey: 'a2' })])).toBe('a3')
    expect(endKey([makeItem({ sortKey: '' })])).toBe('a0')
  })
})

describe('keysForMove', () => {
  const items = itemsWith('a0', 'a1', 'a2', 'a3')

  it('moves an item up with one key', () => {
    const changes = keysForMove(items, 'i3', 0)
    expect(changes).toEqual([{ itemId: 'i3', sortKey: 'Zz' }])
    expect(orderAfter(items, changes)).toEqual(['i3', 'i1', 'i2', 'i4'])
  })

  it('moves an item down between two neighbours', () => {
    const changes = keysForMove(items, 'i1', 2)
    expect(changes).toEqual([{ itemId: 'i1', sortKey: 'a2V' }])
    expect(orderAfter(items, changes)).toEqual(['i2', 'i3', 'i1', 'i4'])
  })

  it('moves an item up between two neighbours', () => {
    const changes = keysForMove(items, 'i4', 1)
    expect(orderAfter(items, changes)).toEqual(['i1', 'i4', 'i2', 'i3'])
  })

  it('moves an item to the end', () => {
    const changes = keysForMove(items, 'i2', 3)
    expect(changes).toEqual([{ itemId: 'i2', sortKey: 'a4' }])
    expect(orderAfter(items, changes)).toEqual(['i1', 'i3', 'i4', 'i2'])
  })

  it('clamps an index beyond the end', () => {
    expect(keysForMove(items, 'i2', 99)).toEqual([{ itemId: 'i2', sortKey: 'a4' }])
  })

  it('takes the bounds from the full order, checked items counted', () => {
    // i2 is checked; open are i1, i3, i4. i1 goes second among the open
    // ones: after i3, before i4, not between the checked i2 and i3.
    const items = itemsWith('a0', 'a1', 'a2', 'a3')
    items[1] = { ...items[1]!, checked: true }
    const changes = keysForMove(items, 'i1', 1)
    expect(changes).toHaveLength(1)
    expect(changes[0]!.sortKey > 'a2' && changes[0]!.sortKey < 'a3').toBe(true)
    expect(orderAfter(items, changes)).toEqual(['i2', 'i3', 'i1', 'i4'])
  })

  it('puts the item directly after its open predecessor, before checked items', () => {
    // i2 is checked: i4 goes directly after i1, before i2, with its own key.
    const items = itemsWith('a0', 'a1', 'a2', 'a3')
    items[1] = { ...items[1]!, checked: true }
    const changes = keysForMove(items, 'i4', 1)
    expect(changes).toHaveLength(1)
    expect(changes[0]!.sortKey > 'a0' && changes[0]!.sortKey < 'a1').toBe(true)
    expect(orderAfter(items, changes)).toEqual(['i1', 'i4', 'i2', 'i3'])
  })

  it('moves to the top right before the first open item, after checked ones', () => {
    const items = itemsWith('a0', 'a1', 'a2')
    items[0] = { ...items[0]!, checked: true }
    const changes = keysForMove(items, 'i3', 0)
    expect(changes).toHaveLength(1)
    expect(changes[0]!.sortKey > 'a0' && changes[0]!.sortKey < 'a1').toBe(true)
  })

  it('counts toIndex among the open items only', () => {
    const items = itemsWith('a0', 'a1', 'a2', 'a3')
    items[1] = { ...items[1]!, checked: true }
    // Open: i1, i3, i4. i1 to the bottom: after i4.
    expect(keysForMove(items, 'i1', 2)).toEqual([{ itemId: 'i1', sortKey: 'a4' }])
    // i3 stays second among the open ones.
    expect(keysForMove(items, 'i3', 1)).toEqual([])
  })

  it('changes nothing for a checked item', () => {
    const items = itemsWith('a0', 'a1', 'a2')
    items[2] = { ...items[2]!, checked: true }
    expect(keysForMove(items, 'i3', 0)).toEqual([])
  })

  it('changes nothing at the same position', () => {
    expect(keysForMove(items, 'i2', 1)).toEqual([])
  })

  it('changes nothing for an item that is not among them', () => {
    expect(keysForMove(items, 'nope', 0)).toEqual([])
  })

  it('gives the tied neighbours new keys after concurrent moves', () => {
    // i2 and i3 got the same key from two people; nothing fits between them.
    const tied = itemsWith('a0', 'a1', 'a1', 'a2', 'a3')
    const changes = keysForMove(tied, 'i5', 2)
    expect(changes.map((change) => change.itemId)).toEqual(['i5', 'i3'])
    expect(orderAfter(tied, changes)).toEqual(['i1', 'i2', 'i5', 'i3', 'i4'])
    for (const { sortKey } of changes) {
      expect(sortKey > 'a1' && sortKey < 'a2').toBe(true)
    }
  })

  it('re-keys every following tie, up to the end', () => {
    const tied = itemsWith('a0', 'a1', 'a1', 'a1')
    const changes = keysForMove(tied, 'i1', 1)
    expect(changes.map((change) => change.itemId)).toEqual(['i1', 'i3', 'i4'])
    expect(orderAfter(tied, changes)).toEqual(['i2', 'i1', 'i3', 'i4'])
  })

  it('treats empty keys as no bounds', () => {
    const withPlaceholder = itemsWith('a0', 'a1', '')
    const changes = keysForMove(withPlaceholder, 'i1', 2)
    expect(changes).toEqual([{ itemId: 'i1', sortKey: 'a2' }])
  })

  it('drops a move whose key would be too long', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const full = itemsWith('a0', 'a0' + '0'.repeat(125) + '1', 'a5')
    expect(keysForMove(full, 'i3', 1)).toEqual([])
    expect(warn).toHaveBeenCalled()
  })

  it('drops a move whose key the server would refuse', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    // Before the smallest accepted key: the new key starts with 'V'.
    const low = itemsWith('W0000', 'a0')
    expect(keysForMove(low, 'i2', 0)).toEqual([])
    expect(warn).toHaveBeenCalled()
  })
})
