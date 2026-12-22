import { describe, expect, expectTypeOf, it } from 'vitest'

import de from '@/i18n/locales/de.json'
import en from '@/i18n/locales/en.json'
import type { SetItemCategoryRequest } from '@/types/api'

import {
  isItemCategory,
  ITEM_CATEGORIES,
  ITEM_CATEGORY_ICONS,
  type ItemCategory,
} from '../categories'

describe('item categories', () => {
  it('have a name in both languages and nothing else has', () => {
    expect(Object.keys(de.itemCategories)).toEqual([...ITEM_CATEGORIES])
    expect(Object.keys(en.itemCategories)).toEqual([...ITEM_CATEGORIES])
  })

  it('have an icon each, none twice', () => {
    expect(new Set(Object.values(ITEM_CATEGORY_ICONS)).size).toBe(ITEM_CATEGORIES.length)
  })

  it('are those of the API contract', () => {
    // Checked by the type checker, not when the test runs.
    expectTypeOf<ItemCategory>().toEqualTypeOf<NonNullable<SetItemCategoryRequest['category']>>()
    expect(ITEM_CATEGORIES.every(isItemCategory)).toBe(true)
  })

  it.each(['toys', 'toString', 'Produce', ''])('do not include %j', (value) => {
    expect(isItemCategory(value)).toBe(false)
  })
})
