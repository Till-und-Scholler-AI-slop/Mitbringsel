import { computed, ref, toRaw, watch } from 'vue'
import { defineStore } from 'pinia'

import { apiErrorCode } from '@/services/api/client'
import { suggestionsService, type SuggestionsService } from '@/services/api/suggestions'
import type { CategoryAssignment } from '@/services/itemCategory/categories'
import { localData, type LocalData } from '@/services/storage/localData'
import { createPersistQueue } from '@/services/storage/persistQueue'
import { suggestionHistoryKey } from '@/services/suggestions'
import { liveSocket, type ServerEvents } from '@/services/sync/socket'
import { uuidv7 } from '@/services/sync/uuidv7'
import { useAuthStore } from '@/stores/auth'
import { claimNewestLoad, unsubscribeOnDispose, type LoadStatus } from '@/stores/storeHelpers'
import type { Item, ItemSuggestion, Unit } from '@/types/api'

/** The suggestions of one group and how loading them went. */
interface GroupSuggestions {
  suggestions: ItemSuggestion[]
  status: LoadStatus
  errorCode: string | null
}

/** Input for recording a newly added item in the local suggestion cache. */
export interface LocalSuggestionInput {
  /** Optional item ID so an `itemChanged` echo of our own create is not counted twice. */
  itemId?: string
  name: string
  quantity?: number | null
  unit?: Unit | null
  /** ISO timestamp; defaults to now. */
  lastUsedAt?: string
}

/** Input for syncing a quantity/unit edit onto an existing local suggestion. */
export interface LocalQuantityUpdateInput {
  name: string
  quantity: number | null
  unit?: Unit | null
}

/** The part of the local storage the suggestions store uses. */
export type SuggestionsLocal = Pick<
  LocalData,
  'readSuggestions' | 'writeSuggestions' | 'removeSuggestions'
>

/**
 * Builds the suggestion recorder hooks passed into `defineItemsStore`,
 * resolving `listId` to `groupId` through the lists store. Shared between
 * production wiring and `createFakeStores` so both behave identically.
 */
export function createSuggestionRecorder(
  getLists: () => { byId?: (listId: string) => { groupId: string } | undefined },
  getSuggestions: () => {
    recordLocal?: (groupId: string, item: LocalSuggestionInput) => void
    recordQuantityUpdate?: (groupId: string, item: LocalQuantityUpdateInput) => void
    assignmentOf?: (groupId: string, name: string) => CategoryAssignment | undefined
    takeCategory?: (groupId: string, suggestion: ItemSuggestion) => void
  },
) {
  return {
    recordCreate(listId: string, item: LocalSuggestionInput) {
      const groupId = getLists().byId?.(listId)?.groupId
      if (groupId) {
        getSuggestions().recordLocal?.(groupId, item)
      }
    },
    recordQuantityUpdate(listId: string, item: LocalQuantityUpdateInput) {
      const groupId = getLists().byId?.(listId)?.groupId
      if (groupId) {
        getSuggestions().recordQuantityUpdate?.(groupId, item)
      }
    },
    assignmentOf(groupId: string, name: string) {
      return getSuggestions().assignmentOf?.(groupId, name)
    },
    takeCategory(groupId: string, suggestion: ItemSuggestion) {
      getSuggestions().takeCategory?.(groupId, suggestion)
    },
  }
}

function laterTimestamp(incoming: string, existing: string): string {
  const existingMs = Date.parse(existing)
  const incomingMs = Date.parse(incoming)
  return Number.isFinite(incomingMs) && (!Number.isFinite(existingMs) || incomingMs >= existingMs)
    ? incoming
    : existing
}

// Whether `from` holds a newer category than `base`. After "forget" the server
// starts a new entry for the name, with a later ID (UUIDv7), and the clocks of
// the old one no longer count. Only the server sets a category, so an entry
// with one has an ID of the server. Comparing the strings is comparing the
// clocks (hlc.ts).
function hasNewerCategory(from: ItemSuggestion, base: ItemSuggestion): boolean {
  if (from.categoryClock === undefined) return false
  if (base.categoryClock === undefined) return true
  return from.id === base.id ? from.categoryClock > base.categoryClock : from.id > base.id
}

// `base` with the category of `from`, and the ID it belongs to, if that
// category is newer.
function withNewerCategory(base: ItemSuggestion, from: ItemSuggestion): ItemSuggestion {
  if (!hasNewerCategory(from, base)) {
    return base
  }
  const next = { ...base, id: from.id, categoryClock: from.categoryClock }
  // Without a category the household went back to the computed one.
  if (from.category === undefined) delete next.category
  else next.category = from.category
  return next
}

// The entry of the server with what was only recorded on this device so far.
function withLocalUses(
  server: ItemSuggestion,
  local: ItemSuggestion,
  useCount: number,
): ItemSuggestion {
  return {
    ...server,
    name: local.name,
    useCount,
    quantity: local.quantity ?? server.quantity,
    unit: local.quantity !== null ? local.unit : server.unit,
    lastUsedAt: laterTimestamp(local.lastUsedAt, server.lastUsedAt),
  }
}

/**
 * Keeps each household's remembered item suggestions in memory and in
 * IndexedDB (`storage`), so autocomplete works immediately and offline.
 *
 * Preload (`services/sync/preload.ts`) refreshes all households on every
 * socket `ready`, and `ListView` triggers an initial `load` when idle so
 * offline cold starts restore from IndexedDB. Between reloads, new items are
 * merged optimistically via `recordLocal` (called on `items.create` and, without
 * amounts, for the new items of `items.addBatch`) and
 * incoming `itemChanged` and `itemsChanged` events for newly created items,
 * mirroring the server's upsert rules:
 * - A NULL quantity never overwrites a remembered quantity/unit.
 * - A unit without a quantity is stored as NULL.
 *
 * Eventual consistency on reconnect: if an offline-created item is still in
 * the outbox when a reconnect `load()` answers, the server snapshot replaces
 * the optimistic entry and the later `itemChanged` echo is skipped as already
 * seen; the next `ready` reload brings the server entry back.
 *
 * An entry also carries the category the household assigned to its name, with
 * the clock of that assignment (ADR 0020). It arrives with a load, an
 * `itemCategoryChanged` event or the answer to an own `items.setCategory`
 * (`takeCategory`); the later clock wins, and after "forget" the new entry of
 * the server. Assignments not sent yet are not in here but in the outbox of
 * the items store (`items.pendingCategoryOf`).
 *
 * Optimistically created entries carry a client-generated ID until the next
 * server load or category (`isLocalOnly(id)` is true, `canForget(id)` is
 * false). The UI hides the forget action for those entries because the server
 * does not know the client ID. Forgetting a server-known suggestion (`remove`) is an online
 * action that rejects on API errors so the caller can report them. The store
 * resets on logout/user switch and drops a group's cache on `forgetGroup` /
 * `groupRemoved`.
 */
export function defineSuggestionsStore(
  service: SuggestionsService,
  currentUserId: () => string | null,
  events: ServerEvents = liveSocket,
  storage: SuggestionsLocal = localData,
) {
  return defineStore('suggestions', () => {
    const byGroup = ref<Record<string, GroupSuggestions>>({})

    // Bumped on reset (logout / user switch). Outdated loads/writes are ignored.
    let generation = 0
    let clock = 0
    const appliedLoadStart = new Map<string, number>()
    // The reading of the stored suggestions of a group by its first load. Every
    // load that fails waits for it, not only the first: a failure counts as
    // the newest load, and restore() would drop the stored state after it (#623).
    const restoring = new Map<string, Promise<void>>()
    // When a suggestion was removed via remove(), so an older in-flight load
    // does not bring it back.
    const removedAt = new Map<string, number>()
    // Item IDs already counted as creates in this session, preventing an
    // `itemChanged` echo of our own optimistic create from bumping useCount twice.
    const seenItemIds = new Set<string>()
    // Client-generated suggestion IDs not yet replaced by a server load.
    // Reactive so UI components can hide the forget action until synced.
    const localOnlyIds = ref(new Set<string>())
    // When a category last arrived by event or answer, per household and
    // suggestionHistoryKey: a load that started before may not know it.
    const categoryTakenAt = new Map<string, Map<string, number>>()

    const persistQueue = createPersistQueue()
    // Groups whose suggestions were restored from IndexedDB (also none) or
    // loaded from the server. Of any other the store has just what was recorded
    // here or arrived by an event or answer, and the next start would take this
    // part for all of them (#604). It could also replace the full state on the
    // device, with the categories assigned by hand: before the stored
    // suggestions were read, if the database opened too late for that, or if
    // another tab stored them since.
    const holdsState = new Set<string>()

    function reset() {
      generation++
      byGroup.value = {}
      appliedLoadStart.clear()
      restoring.clear()
      removedAt.clear()
      seenItemIds.clear()
      localOnlyIds.value.clear()
      categoryTakenAt.clear()
      holdsState.clear()
      persistQueue.clear()
    }

    watch(currentUserId, reset)

    function ensure(groupId: string): GroupSuggestions {
      byGroup.value[groupId] ??= { suggestions: [], status: 'idle', errorCode: null }
      return byGroup.value[groupId]
    }

    function persist(groupId: string) {
      const userId = currentUserId()
      if (!holdsState.has(groupId) || !userId) {
        return
      }
      persistQueue.schedule(groupId, () => {
        const entry = byGroup.value[groupId]
        if (entry) {
          return storage.writeSuggestions(userId, groupId, toRaw(entry.suggestions))
        }
      })
    }

    async function restore(groupId: string, started: number) {
      const userId = currentUserId()
      if (!userId) {
        return
      }
      const stored = await storage.readSuggestions(userId, groupId)
      const entry = byGroup.value[groupId]
      if (started !== generation || !entry || appliedLoadStart.has(groupId)) {
        return
      }
      // null: nothing stored, or the database is not open yet.
      if (stored) {
        holdsState.add(groupId)
        const hadLocal = entry.suggestions.length > 0
        mergeStored(entry, stored)
        if (hadLocal) {
          persist(groupId)
        }
      }
    }

    function mergeStored(entry: GroupSuggestions, stored: ItemSuggestion[]) {
      const held = toRaw(entry.suggestions)
      const heldIndexByKey = new Map<string, number>()
      held.forEach((s, i) => heldIndexByKey.set(suggestionHistoryKey(s.name), i))

      const mergedHeld = [...held]
      const missing: ItemSuggestion[] = []
      let changed = false

      for (const s of stored) {
        if (removedAt.has(s.id)) {
          continue
        }
        const heldIdx = heldIndexByKey.get(suggestionHistoryKey(s.name))
        if (heldIdx !== undefined) {
          const local = mergedHeld[heldIdx]!
          changed = true
          if (!localOnlyIds.value.has(local.id)) {
            // Came whole from the server with a category (takeCategory):
            // newer than the cached entry, whose uses it already counts.
            mergedHeld[heldIdx] = withNewerCategory(local, s)
            continue
          }
          // Other held entries before restore are pure local deltas; merge onto
          // the cached server entry so its ID, count and quantity are preserved.
          localOnlyIds.value.delete(local.id)
          mergedHeld[heldIdx] = withLocalUses(s, local, s.useCount + local.useCount)
        } else {
          missing.push(s)
        }
      }

      if (changed || missing.length > 0) {
        entry.suggestions = [...mergedHeld, ...missing]
      }
    }

    // The answer of a load, with the categories that arrived after it started:
    // the server may have read its answer before they were assigned. Everything
    // else is as the answer says, also a category that is gone since (someone
    // forgot the suggestion).
    function mergeLoaded(
      groupId: string,
      held: ItemSuggestion[],
      loaded: ItemSuggestion[],
      startedAt: number,
    ): ItemSuggestion[] {
      const takenAt = categoryTakenAt.get(groupId)
      if (!takenAt) {
        return loaded
      }
      const arrived = new Map<string, ItemSuggestion>()
      for (const s of held) {
        const key = suggestionHistoryKey(s.name)
        if (s.categoryClock !== undefined && (takenAt.get(key) ?? 0) > startedAt) {
          arrived.set(key, s)
        }
      }
      if (arrived.size === 0) {
        return loaded
      }
      const merged = loaded.map((s) => {
        const key = suggestionHistoryKey(s.name)
        const mine = arrived.get(key)
        arrived.delete(key)
        // With an older ID, `mine` was forgotten before the server answered.
        return mine && mine.id >= s.id ? withNewerCategory(s, mine) : s
      })
      // What is left is missing in the answer: assigned to a name that had no
      // suggestion before.
      return [...arrived.values(), ...merged]
    }

    function isCurrentLoad(started: number, groupId: string, startedAt: number): boolean {
      return started === generation && claimNewestLoad(appliedLoadStart, groupId, startedAt)
    }

    /** All remembered suggestions of a household (unsorted; matching ranks them). */
    function suggestionsOf(groupId: string): ItemSuggestion[] {
      return byGroup.value[groupId]?.suggestions ?? []
    }

    function statusOf(groupId: string): LoadStatus {
      return byGroup.value[groupId]?.status ?? 'idle'
    }

    function errorCodeOf(groupId: string): string | null {
      return byGroup.value[groupId]?.errorCode ?? null
    }

    /**
     * True when the suggestion was created optimistically with a client-only
     * ID that the server does not know yet. Cleared once a server load replaces
     * the household's suggestions, IndexedDB restore merges onto a server ID or
     * a category brings one.
     */
    function isLocalOnly(suggestionId: string): boolean {
      return localOnlyIds.value.has(suggestionId)
    }

    /**
     * True when the suggestion has a server-known ID and can be permanently
     * forgotten via `remove()`. UI should hide the forget button when false.
     */
    function canForget(suggestionId: string): boolean {
      return !localOnlyIds.value.has(suggestionId)
    }

    // The categories assigned by hand, per household and suggestionHistoryKey,
    // so looking one up for every item of a long list stays cheap.
    const assignments = computed(
      () =>
        new Map(
          Object.entries(byGroup.value).map(([groupId, entry]) => {
            const names = new Map<string, CategoryAssignment>()
            for (const { name, category, categoryClock } of toRaw(entry.suggestions)) {
              if (categoryClock !== undefined) {
                names.set(suggestionHistoryKey(name), {
                  category: category ?? null,
                  clock: categoryClock,
                })
              }
            }
            return [groupId, names]
          }),
        ),
    )

    /**
     * What the household decided for an item name, as the server confirmed it;
     * undefined if nobody ever did. `category: null` means someone went back to
     * the computed category.
     */
    function assignmentOf(groupId: string, name: string): CategoryAssignment | undefined {
      return assignments.value.get(groupId)?.get(suggestionHistoryKey(name))
    }

    /**
     * Takes the category of a suggestion as the server has it, from the answer
     * to an own assignment or from the event of any. Found by name, as the ID
     * may be one from this device. Does nothing if a newer assignment is held.
     * Of a suggestion that is there only the category and the ID change: its
     * amount and count may be newer here.
     */
    function takeCategory(groupId: string, suggestion: ItemSuggestion) {
      // An ID never comes back after "forget", so this state is from before.
      if (suggestion.categoryClock === undefined || removedAt.has(suggestion.id)) {
        return
      }
      const key = suggestionHistoryKey(suggestion.name)
      const entry = ensure(groupId)
      const list = toRaw(entry.suggestions)
      const held = list.find((s) => suggestionHistoryKey(s.name) === key)
      let updated = suggestion
      if (held && localOnlyIds.value.delete(held.id)) {
        // The server may have counted our uses already: do not add them up.
        const useCount = Math.max(suggestion.useCount, held.useCount)
        updated = withLocalUses(suggestion, held, useCount)
      } else if (held) {
        updated = withNewerCategory(held, suggestion)
      }
      if (updated === held && held.categoryClock !== suggestion.categoryClock) {
        return
      }
      // Also for a category already held: it may come from the device or from
      // another load, and a load on its way may not know it.
      const takenAt = categoryTakenAt.get(groupId) ?? new Map<string, number>()
      categoryTakenAt.set(groupId, takenAt.set(key, ++clock))
      if (updated === held) {
        return
      }
      entry.suggestions = held ? list.map((s) => (s === held ? updated : s)) : [updated, ...list]
      persist(groupId)
    }

    /**
     * Loads a household's suggestions from the server. On first load, restores
     * cached suggestions from IndexedDB in parallel. A successful server answer
     * replaces the cached state (excluding suggestions removed since the load
     * started), except for categories that arrived while it was on its way.
     */
    async function load(groupId: string) {
      const started = generation
      const startedAt = ++clock
      const entry = ensure(groupId)
      if (entry.status === 'idle') {
        restoring.set(groupId, restore(groupId, started))
      }
      if (entry.status !== 'ready') {
        entry.status = 'loading'
      }
      entry.errorCode = null
      try {
        const loaded = await service.list(groupId)
        if (!isCurrentLoad(started, groupId, startedAt)) {
          return
        }
        // Group may have been forgotten while the request was in flight.
        if (byGroup.value[groupId] !== entry) {
          return
        }
        const held = toRaw(entry.suggestions)
        entry.suggestions = mergeLoaded(
          groupId,
          held,
          loaded.filter((s) => (removedAt.get(s.id) ?? 0) <= startedAt),
          startedAt,
        )
        for (const prev of held) {
          localOnlyIds.value.delete(prev.id)
        }
        holdsState.add(groupId)
        persist(groupId)
        entry.status = 'ready'
      } catch (err) {
        await restoring.get(groupId)
        if (!isCurrentLoad(started, groupId, startedAt)) {
          return
        }
        entry.status = 'error'
        entry.errorCode = apiErrorCode(err)
      }
    }

    /**
     * Optimistically records a newly added item in the household's suggestions,
     * mirroring the backend upsert:
     * - NULL quantity keeps the previously remembered quantity and unit.
     * - A unit without a quantity is normalized to NULL.
     */
    function recordLocal(groupId: string, input: LocalSuggestionInput) {
      const displayName = input.name.trim()
      const key = suggestionHistoryKey(displayName)
      if (key === '') {
        return
      }
      if (input.itemId) {
        if (seenItemIds.has(input.itemId)) {
          return
        }
        seenItemIds.add(input.itemId)
      }

      const incomingQuantity = input.quantity ?? null
      const incomingUnit: Unit | null = incomingQuantity === null ? null : (input.unit ?? null)
      const usedAt = input.lastUsedAt ?? new Date().toISOString()

      const entry = ensure(groupId)
      const list = toRaw(entry.suggestions)
      const index = list.findIndex((s) => suggestionHistoryKey(s.name) === key)

      if (index !== -1) {
        const existing = list[index]!
        const updated: ItemSuggestion = {
          ...existing,
          name: displayName,
          quantity: incomingQuantity !== null ? incomingQuantity : existing.quantity,
          unit: incomingQuantity !== null ? incomingUnit : existing.unit,
          useCount: existing.useCount + 1,
          lastUsedAt: laterTimestamp(usedAt, existing.lastUsedAt),
        }
        const next = [...list]
        next[index] = updated
        entry.suggestions = next
      } else {
        const id = uuidv7()
        const created: ItemSuggestion = {
          id,
          name: displayName,
          quantity: incomingQuantity,
          unit: incomingUnit,
          useCount: 1,
          lastUsedAt: usedAt,
        }
        localOnlyIds.value.add(id)
        entry.suggestions = [created, ...list]
      }
      persist(groupId)
    }

    /**
     * Mirrors backend `UpdateItemHistoryQuantity`: updates the remembered
     * quantity and unit of an existing suggestion without incrementing `useCount`.
     * Does nothing when `quantity` is null or the suggestion does not exist.
     */
    function recordQuantityUpdate(groupId: string, input: LocalQuantityUpdateInput) {
      if (input.quantity === null) {
        return
      }
      const key = suggestionHistoryKey(input.name)
      if (key === '') {
        return
      }
      const entry = byGroup.value[groupId]
      if (!entry) {
        return
      }
      const list = toRaw(entry.suggestions)
      const index = list.findIndex((s) => suggestionHistoryKey(s.name) === key)
      if (index === -1) {
        return
      }
      const existing = list[index]!
      const nextUnit = input.unit ?? null
      if (existing.quantity === input.quantity && existing.unit === nextUnit) {
        return
      }
      const next = [...list]
      next[index] = { ...existing, quantity: input.quantity, unit: nextUnit }
      entry.suggestions = next
      persist(groupId)
    }

    /**
     * Permanently forgets a suggestion on the server and removes it locally.
     * Online-only; rejects with ApiError on failure so the UI can notify the user.
     * Only meaningful for server-known IDs (`canForget(id) === true`).
     */
    async function remove(groupId: string, suggestionId: string) {
      const started = generation
      await service.remove(groupId, suggestionId)
      if (started !== generation) {
        return
      }
      removedAt.set(suggestionId, ++clock)
      localOnlyIds.value.delete(suggestionId)
      const entry = byGroup.value[groupId]
      if (!entry) {
        return
      }
      const filtered = toRaw(entry.suggestions).filter((s) => s.id !== suggestionId)
      if (filtered.length !== entry.suggestions.length) {
        entry.suggestions = filtered
        persist(groupId)
      }
    }

    /** Drops a household's suggestions from memory and IndexedDB. */
    function forgetGroup(groupId: string) {
      holdsState.delete(groupId)
      const entry = byGroup.value[groupId]
      if (entry) {
        for (const s of toRaw(entry.suggestions)) {
          localOnlyIds.value.delete(s.id)
        }
      }
      const userId = currentUserId()
      if (userId) {
        persistQueue.schedule(groupId, () => storage.removeSuggestions(userId, groupId))
      }
      delete byGroup.value[groupId]
      appliedLoadStart.delete(groupId)
      categoryTakenAt.delete(groupId)
    }

    // Only treat newly created items (createdAt === updatedAt) as history additions.
    // Edits/checks/renames do not bump useCount (#281 covers renames separately).
    function recordCreated(
      groupId: string,
      item: Item,
      amount: Pick<LocalSuggestionInput, 'quantity' | 'unit'>,
    ) {
      if (item.createdAt === item.updatedAt) {
        recordLocal(groupId, {
          itemId: item.id,
          name: item.name,
          ...amount,
          lastUsedAt: item.createdAt,
        })
      }
    }

    unsubscribeOnDispose([
      events.on('itemChanged', ({ payload: { groupId, item } }) =>
        recordCreated(groupId, item, { quantity: item.quantity, unit: item.unit }),
      ),
      events.on('itemsChanged', ({ payload: { groupId, items } }) => {
        for (const item of items) {
          // The amounts come from a recipe, not from what the household
          // usually buys: count the name but do not remember the quantity
          // (ADR 0017). Only new items count here; the server also counts the
          // raised ones, which shows with the next load.
          recordCreated(groupId, item, {})
        }
      }),
      events.on('itemCategoryChanged', ({ payload }) =>
        takeCategory(payload.groupId, payload.suggestion),
      ),
      events.on('groupRemoved', ({ payload }) => forgetGroup(payload.groupId)),
    ])

    return {
      suggestionsOf,
      statusOf,
      errorCodeOf,
      isLocalOnly,
      canForget,
      assignmentOf,
      takeCategory,
      load,
      recordLocal,
      recordQuantityUpdate,
      remove,
      forgetGroup,
    }
  })
}

export const useSuggestionsStore = defineSuggestionsStore(
  suggestionsService,
  () => useAuthStore().user?.id ?? null,
)
