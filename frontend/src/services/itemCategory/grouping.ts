import { suggestionHistoryKey } from '@/services/suggestions'
import type { Item } from '@/types/api'

import { ITEM_CATEGORIES, type ItemCategory } from './categories'

/** The open items of one category, as the grouped view shows them. */
export interface ItemGroupView {
  category: ItemCategory
  items: Item[]
}

/**
 * Groups the open items of a list by category (ADR 0020): only groups that
 * have items, in the order of a walk through the shop. Inside a group the
 * items keep the order they come in, the one sorted by hand.
 */
export function groupItems(
  open: readonly Item[],
  categoryOf: (name: string) => ItemCategory,
): ItemGroupView[] {
  const byCategory = new Map<ItemCategory, Item[]>()
  for (const item of open) {
    const category = categoryOf(item.name)
    const items = byCategory.get(category)
    if (items) items.push(item)
    else byCategory.set(category, [item])
  }
  return ITEM_CATEGORIES.flatMap((category) => {
    const items = byCategory.get(category)
    return items ? [{ category, items }] : []
  })
}

/**
 * The names of these items that nobody knows a category for, in the same order.
 * A category belongs to the name, so each one comes only once, however it is
 * written.
 */
export function unknownNames(
  items: readonly Item[],
  isUnknown: (name: string) => boolean,
): string[] {
  const byKey = new Map<string, string>()
  for (const { name } of items) {
    const key = suggestionHistoryKey(name)
    if (!byKey.has(key) && isUnknown(name)) byKey.set(key, name)
  }
  return [...byKey.values()]
}
