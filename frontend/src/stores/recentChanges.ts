import { onScopeDispose, ref, watch } from 'vue'
import { defineStore } from 'pinia'

import { liveSocket, type ServerEvents } from '@/services/sync/socket'
import { useAuthStore } from '@/stores/auth'
import { unsubscribeOnDispose } from '@/stores/storeHelpers'
import type { Item } from '@/types/api'

/** How long an item another member changed stays highlighted. */
export const RECENT_CHANGE_MS = 5000

type Clocks = Item['clocks']

/**
 * Whether a field other than the place in the list changed since `before`.
 * An event carries the whole item and does not say what changed, but every
 * field has the clock of its latest change. HLCs compare as strings (hlc.ts).
 */
function changedBesidesPlace(before: Clocks, now: Clocks): boolean {
  const fields = Object.keys(now) as (keyof Clocks)[]
  return fields.some((field) => field !== 'sortKey' && (now[field] ?? '') > (before[field] ?? ''))
}

/**
 * Builds the store around a getter for the ID of the signed-in user and the
 * source of server events (the live socket; tests pass a fake).
 *
 * The store remembers which items another member changed just now, and who,
 * so the list can highlight them ("Ben · just changed"). It listens to the
 * events itself and leaves the items store alone: the highlight is a matter
 * of the screen, not of the data. Only events count, as only they say who
 * made the change; a reload after `ready` highlights nothing.
 */
export function defineRecentChangesStore(
  currentUserId: () => string | null,
  events: ServerEvents = liveSocket,
) {
  return defineStore('recentChanges', () => {
    // Item ID -> ID of the member who changed it.
    const actors = ref<Record<string, string>>({})
    // Not shown, so plain collections next to the reactive state. The items of
    // one message share a timer: with one each, the list would redraw once per
    // item when they run out.
    const running = new Set<ReturnType<typeof setTimeout>>()
    // Item ID -> timer of the latest message that highlighted it.
    const timerOf = new Map<string, ReturnType<typeof setTimeout>>()
    // Item ID -> clocks of the item in that message.
    const clocksOf = new Map<string, Clocks>()

    // Leaves the timer running, as other items may still need it.
    function forget(itemId: string) {
      timerOf.delete(itemId)
      clocksOf.delete(itemId)
      delete actors.value[itemId]
    }

    function reset() {
      for (const timer of running) {
        clearTimeout(timer)
      }
      running.clear()
      timerOf.clear()
      clocksOf.clear()
      actors.value = {}
    }

    watch(currentUserId, reset)

    // Our own change ends the highlight: the item is no news to us. Only moving
    // it does not, or the rows below would jump right after the drop (#640).
    function takeOwn(items: Item[]) {
      for (const { id, clocks } of items) {
        const before = clocksOf.get(id)
        if (before && changedBesidesPlace(before, clocks)) {
          forget(id)
        }
      }
    }

    // Takes the items of one message. A later change starts the time anew, and
    // with the new member's name.
    function take(items: Item[], actorId: string) {
      if (actorId === currentUserId()) {
        takeOwn(items)
        return
      }
      const timer = setTimeout(() => {
        running.delete(timer)
        for (const { id } of items) {
          // An item highlighted again since then belongs to a later timer.
          if (timerOf.get(id) === timer) {
            forget(id)
          }
        }
      }, RECENT_CHANGE_MS)
      running.add(timer)
      for (const { id, clocks } of items) {
        actors.value[id] = actorId
        timerOf.set(id, timer)
        clocksOf.set(id, clocks)
      }
    }

    /** The member who just changed the item, if it was someone else. */
    function changedBy(itemId: string): string | undefined {
      return actors.value[itemId]
    }

    // Registered before the unsubscribes so timers are cleared first on $dispose().
    onScopeDispose(reset)
    unsubscribeOnDispose([
      events.on('itemChanged', ({ payload }) => take([payload.item], payload.actorId)),
      events.on('itemsChanged', ({ payload }) => take(payload.items, payload.actorId)),
      events.on('itemDeleted', ({ payload }) => forget(payload.itemId)),
      events.on('itemsDeleted', ({ payload }) => {
        for (const deleted of payload.items) {
          forget(deleted.itemId)
        }
      }),
    ])

    return { changedBy }
  })
}

export const useRecentChangesStore = defineRecentChangesStore(() => useAuthStore().user?.id ?? null)
