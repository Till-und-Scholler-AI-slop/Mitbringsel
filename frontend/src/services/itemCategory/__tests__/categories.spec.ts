import { describe, expect, it } from 'vitest'

import de from '@/i18n/locales/de.json'
import en from '@/i18n/locales/en.json'

import { ITEM_CATEGORIES, ITEM_CATEGORY_ICONS } from '../categories'

describe('item categories', () => {
  it('have a name in both languages and nothing else has', () => {
    expect(Object.keys(de.itemCategories)).toEqual([...ITEM_CATEGORIES])
    expect(Object.keys(en.itemCategories)).toEqual([...ITEM_CATEGORIES])
  })

  it('have an icon each, none twice', () => {
    expect(new Set(Object.values(ITEM_CATEGORY_ICONS)).size).toBe(ITEM_CATEGORIES.length)
  })
})
