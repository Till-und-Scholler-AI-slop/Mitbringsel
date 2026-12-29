import { useItemsStore } from '@/stores/items'
import { useListsStore } from '@/stores/lists'
import type { LoadStatus } from '@/stores/storeHelpers'
import type { ApiErrorCode } from '@/types/api'

// The list or household is gone, or we have no access (the API answers the
// same): what the device stored of it says nothing any more.
const GONE: ReadonlySet<string> = new Set<ApiErrorCode>(['LIST_NOT_FOUND', 'GROUP_NOT_FOUND'])

// Whether a known but empty state counts as empty: the server said so, or it
// could not be asked and the stored state is the best we have (#596).
function emptyCounts(status: LoadStatus, errorCode: string | null): boolean {
  return status === 'ready' || (status === 'error' && !GONE.has(errorCode ?? ''))
}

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
 * - A list the device stored as empty has no count while it is loading, as the
 *   stored state may be old. Once loading failed (offline) it counts as 0,
 *   unless the list is gone (#596). The list view and the second list take
 *   from here whether to say "empty".
 * - A household's count is known once the store knows its lists
 *   (`lists.knows`, for the same reason, #595) and every active list in it has
 *   a known item count. Archived lists do not count and never block the sum.
 * - A household the device stored without lists counts like a list stored as
 *   empty. The list view and "Liste wählen" take from here (`listsSettled`)
 *   whether to say "no list yet" (#610).
 */
export function useOpenCounts() {
  const lists = useListsStore()
  const items = useItemsStore()

  /** Open items in a list (pending removals are already excluded), or null while unknown. */
  function openInList(listId: string): number | null {
    if (!items.knows(listId)) return null
    if (
      items.itemsOf(listId).length === 0 &&
      !emptyCounts(items.statusOf(listId), items.errorCodeOf(listId))
    ) {
      return null
    }
    return items.openItems(listId).length
  }

  /**
   * Whether a household without lists in the store really has none, as far as
   * anyone can tell: the server said so, or loading failed and the device
   * stored it like that. False while loading, if the household is gone, and
   * if the store does not know its lists.
   */
  function listsSettled(groupId: string): boolean {
    return lists.knows(groupId) && emptyCounts(lists.statusOf(groupId), lists.errorCodeOf(groupId))
  }

  /** Sum of open items across all active lists of a household, or null while unknown. */
  function openInGroup(groupId: string): number | null {
    if (!lists.knows(groupId)) return null
    if (lists.listsOf(groupId).length === 0 && !listsSettled(groupId)) return null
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

  return { openInList, openInGroup, listsSettled }
}
