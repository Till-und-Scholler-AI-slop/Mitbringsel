import { isAcceptedClientKey, keyBetween, SortKeyError } from '@/services/sortKey'
import { compareCreatedAt } from '@/stores/storeHelpers'
import type { Item } from '@/types/api'

// The shared order of the items of a list (ADR 0014), without a store: how
// items compare, which key appends, and which keys a move needs. Pure, so the
// rules can be tested alone; stores/items.ts applies them.

/** What compareOrder looks at. */
export type Ordered = Pick<Item, 'sortKey' | 'id' | 'createdAt'>

// Compares two strings byte by byte (code unit by code unit; sort keys and
// IDs are ASCII), never with localeCompare, so the order is the server's.
function compareBytes(a: string, b: string): number {
  if (a === b) return 0
  return a < b ? -1 : 1
}

/**
 * The shared order: by sortKey, then by id, both compared byte by byte, as
 * the server sorts. It holds for open and checked items alike.
 *
 * An empty sortKey is the placeholder of an item that a pending create shows
 * without a key (an outbox entry from before the client made keys, see
 * services/sync/pending.ts): the server will append it, so it sorts at the
 * end, after every real key, and among such items by createdAt, then id.
 * Nothing jumps to the top while the answer is on its way.
 */
export function compareOrder(a: Ordered, b: Ordered): number {
  const aEmpty = a.sortKey === ''
  const bEmpty = b.sortKey === ''
  if (aEmpty !== bEmpty) return aEmpty ? 1 : -1
  if (aEmpty) return compareCreatedAt(a, b)
  return compareBytes(a.sortKey, b.sortKey) || compareBytes(a.id, b.id)
}

/**
 * The key that appends to `items`: after the greatest key among them, open
 * and checked items counted (ADR 0014), and "a0" for a list without keys.
 * Empty keys (placeholders) are ignored. Throws a SortKeyError if the
 * greatest key is not valid or nothing fits after it.
 */
export function endKey(items: readonly Pick<Item, 'sortKey'>[]): string {
  let greatest: string | null = null
  for (const { sortKey } of items) {
    if (sortKey !== '' && (greatest === null || sortKey > greatest)) greatest = sortKey
  }
  return keyBetween(greatest, null)
}

/** A new key for one item, as reorder() sends it. */
export interface KeyChange {
  itemId: string
  sortKey: string
}

/**
 * The keys that move the open item `itemId` to position `toIndex` among the
 * open items of a list. `items` are all items of the list in shared order,
 * open and checked: the bounds come from that full order, so the new key
 * never equals the key of a checked item, and an item that is unchecked
 * later comes back at its old place. `toIndex` counts among the open items
 * as if the item were already taken out, the way a drag ends: 0 is the top,
 * the number of other open items the bottom. The item goes directly after
 * its open predecessor (before any checked items that follow it), or at
 * index 0 directly before the first other open item.
 *
 * Usually one change: a key between the new neighbours. After concurrent
 * moves two neighbours may share a key; then nothing fits between them, so
 * the item and every following neighbour with that key get new keys in turn,
 * between the shared key and the next greater one (rare, but several
 * updates).
 *
 * Empty when the item is not open among `items`, stays where it is, or a key
 * would be one the server refuses (too long, or outside the accepted heads):
 * that is logged, and the move is dropped instead of being refused later.
 */
export function keysForMove(items: readonly Item[], itemId: string, toIndex: number): KeyChange[] {
  const open = items.filter((item) => !item.checked)
  const from = open.findIndex((item) => item.id === itemId)
  if (from === -1) return []
  const openRest = open.filter((item) => item.id !== itemId)
  const to = Math.min(Math.max(Math.trunc(toIndex), 0), openRest.length)
  if (to === from) return []

  // The gap in the full order: right after the open predecessor, or right
  // before the first open item when the item goes to the top.
  const rest = items.filter((item) => item.id !== itemId)
  const anchor = to > 0 ? openRest[to - 1] : openRest[0]
  const gap = rest.findIndex((item) => item === anchor) + (to > 0 ? 1 : 0)

  // Placeholders ('') sort at the end and are no bounds: the lower bound is
  // the last real key before the gap, the upper one the next real key.
  let lower: string | null = null
  for (const item of rest.slice(0, gap)) {
    if (item.sortKey !== '') lower = item.sortKey
  }
  const next = rest[gap]
  const upperKey = next && next.sortKey !== '' ? next.sortKey : null

  try {
    if (lower === null || upperKey === null || lower < upperKey) {
      return accepted([{ itemId, sortKey: keyBetween(lower, upperKey) }])
    }
    return accepted(repairTie(rest, gap, lower, itemId))
  } catch (err) {
    if (err instanceof SortKeyError) {
      console.warn('sort order: no key for this move', err)
      return []
    }
    throw err
  }
}

// The keys when the neighbours around the gap share the key `tied`: the
// moved item first, then every following item with that key, each between
// the one before and the next key greater than `tied`.
function repairTie(rest: readonly Item[], to: number, tied: string, itemId: string): KeyChange[] {
  const ties: Item[] = []
  let upper: string | null = null
  for (const item of rest.slice(to)) {
    if (item.sortKey === tied) {
      ties.push(item)
    } else {
      // Sorted, so the first other key is greater (or a placeholder, no bound).
      upper = item.sortKey === '' ? null : item.sortKey
      break
    }
  }
  const changes: KeyChange[] = []
  let previous = tied
  for (const id of [itemId, ...ties.map((item) => item.id)]) {
    previous = keyBetween(previous, upper)
    changes.push({ itemId: id, sortKey: previous })
  }
  return changes
}

// The changes, or none if the server would refuse one of the keys.
function accepted(changes: KeyChange[]): KeyChange[] {
  const refused = changes.find((change) => !isAcceptedClientKey(change.sortKey))
  if (refused) {
    console.warn(`sort order: key "${refused.sortKey}" is outside the accepted range`)
    return []
  }
  return changes
}
