import { describe, expect, it } from 'vitest'

import { makeItem } from '@/test/fixtures'

import type { ItemCategory } from '../categories'
import { groupItems } from '../grouping'

const CATEGORIES: Record<string, ItemCategory> = {
  Milch: 'chilled',
  Brot: 'bakery',
  Joghurt: 'chilled',
  Nudeln: 'pantry',
  Butter: 'chilled',
}
const categoryOf = (name: string) => CATEGORIES[name] ?? 'other'

const group = (...names: string[]) =>
  groupItems(
    names.map((name) => makeItem({ id: name, name })),
    categoryOf,
  ).map(({ category, items }) => [category, items.map((i) => i.name)])

describe('groupItems', () => {
  it('puts the groups in shop order, "other" last, and keeps the order inside', () => {
    expect(group('Xyzzy', 'Milch', 'Brot', 'Joghurt', 'Nudeln', 'Butter')).toEqual([
      ['bakery', ['Brot']],
      ['chilled', ['Milch', 'Joghurt', 'Butter']],
      ['pantry', ['Nudeln']],
      ['other', ['Xyzzy']],
    ])
  })

  it('has no group without items', () => {
    expect(group()).toEqual([])
    expect(group('Brot')).toEqual([['bakery', ['Brot']]])
  })

  it('keeps items with the same name apart', () => {
    const twice = [makeItem({ id: 'a', name: 'Milch' }), makeItem({ id: 'b', name: 'Milch' })]
    expect(groupItems(twice, categoryOf)).toEqual([{ category: 'chilled', items: twice }])
  })
})
