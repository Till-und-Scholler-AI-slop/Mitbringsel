import { isItemCategory, type ItemCategory } from '@/services/itemCategory/categories'
import { categoryFromName } from '@/services/itemCategory/match'
import { useItemsStore } from '@/stores/items'
import { useSuggestionsStore } from '@/stores/suggestions'

/** The category of an item name and where it comes from. */
export interface ResolvedCategory {
  category: ItemCategory
  /**
   * hand: the household assigned it. words: the word list knows the name.
   * none: nobody knows it, so it is in "other" until someone assigns it.
   */
  source: 'hand' | 'words' | 'none'
}

/**
 * The category of a name with this assignment by hand; without one (null or
 * undefined) the word list decides.
 */
export function resolveCategory(
  name: string,
  assigned: ItemCategory | null | undefined,
): ResolvedCategory {
  if (assigned) {
    // A newer server may send a category this version does not know. Someone
    // chose it, so it does not count as unknown.
    return { category: isItemCategory(assigned) ? assigned : 'other', source: 'hand' }
  }
  const fromWords = categoryFromName(name)
  return fromWords
    ? { category: fromWords, source: 'words' }
    : { category: 'other', source: 'none' }
}

/**
 * Tells the category of an item name in a household (ADR 0020): the assignment
 * of this device that is not sent yet, else the one the server confirmed, else
 * the word list, else "other". `groupId` may be undefined while the list is
 * loading; then only the word list counts.
 *
 * Reads the stores on every call, so a computed or template that uses it
 * follows every change.
 */
export function useItemCategories(groupId: () => string | undefined) {
  const items = useItemsStore()
  const suggestions = useSuggestionsStore()

  function categoryOf(name: string): ResolvedCategory {
    const group = groupId()
    const assigned = group
      ? (items.pendingCategoryOf(group, name) ?? suggestions.assignmentOf(group, name))
      : undefined
    return resolveCategory(name, assigned?.category)
  }

  return { categoryOf }
}
