import { useItemsStore } from '@/stores/items'
import { useListsStore } from '@/stores/lists'

/**
 * Counts open items per list and per household from the local stores. Lists
 * and items of all households are preloaded (services/sync/preload.ts), so
 * the sidebar can show counts for every household without extra requests.
 *
 * Unknown counts return `null` instead of `0` so the UI shows nothing rather
 * than a flashing "0" before data arrives:
 * - A list's count is known once the store knows the list (`items.knows`): the
 *   server or the device said what is on it. Items alone do not tell: if loading
 *   failed and nothing was stored, an event or an own new item may have brought
 *   just this one (#509).
 * - A list the device stored as empty has no count until it is loaded: the list
 *   view shows no "empty" for it either, as the stored state may be old.
 * - A household's count is known once the store knows its lists
 *   (`lists.knows`, for the same reason, #595) and every active list in it has
 *   a known item count. Archived lists do not count and never block the sum.
 * - A household the device stored without lists has no count until it is
 *   loaded, like a list stored as empty.
 */
export function useOpenCounts() {
  const lists = useListsStore()
  const items = useItemsStore()

  /** Open items in a list (pending removals are already excluded), or null while unknown. */
  function openInList(listId: string): number | null {
    if (!items.knows(listId)) return null
    if (items.statusOf(listId) !== 'ready' && items.itemsOf(listId).length === 0) return null
    return items.openItems(listId).length
  }

  /** Sum of open items across all active lists of a household, or null while unknown. */
  function openInGroup(groupId: string): number | null {
    if (!lists.knows(groupId)) return null
    if (lists.statusOf(groupId) !== 'ready' && lists.listsOf(groupId).length === 0) {
      return null
    }
    let total = 0
    for (const list of lists.activeLists(groupId)) {
      const count = openInList(list.id)
      if (count === null) {
        return null
      }
      total += count
    }
    return total
  }

  return { openInList, openInGroup }
}
