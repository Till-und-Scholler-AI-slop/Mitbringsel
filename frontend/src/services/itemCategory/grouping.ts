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
