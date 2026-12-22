import { ref, toRaw, watch } from 'vue'
import { defineStore } from 'pinia'

import { apiErrorCode } from '@/services/api/client'
import { suggestionsService, type SuggestionsService } from '@/services/api/suggestions'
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
  }
}

function laterTimestamp(incoming: string, existing: string): string {
  const existingMs = Date.parse(existing)
  const incomingMs = Date.parse(incoming)
  return Number.isFinite(incomingMs) && (!Number.isFinite(existingMs) || incomingMs >= existingMs)
    ? incoming
    : existing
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
 * Optimistically created entries carry a client-generated ID until the next
 * server load (`isLocalOnly(id)` is true, `canForget(id)` is false). The UI
 * hides the forget action for those entries because the server does not know
 * the client ID. Forgetting a server-known suggestion (`remove`) is an online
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
    // When a suggestion was removed via remove(), so an older in-flight load
    // does not bring it back.
    const removedAt = new Map<string, number>()
    // Item IDs already counted as creates in this session, preventing an
    // `itemChanged` echo of our own optimistic create from bumping useCount twice.
    const seenItemIds = new Set<string>()
    // Client-generated suggestion IDs not yet replaced by a server load.
    // Reactive so UI components can hide the forget action until synced.
    const localOnlyIds = ref(new Set<string>())

    const persistQueue = createPersistQueue()
    // Groups whose suggestions were restored from IndexedDB or loaded from the
    // server. Before that, persisting would overwrite cached data with a partial state.
    const holdsState = new Set<string>()

    function reset() {
      generation++
      byGroup.value = {}
      appliedLoadStart.clear()
      removedAt.clear()
      seenItemIds.clear()
      localOnlyIds.value.clear()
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
      holdsState.add(groupId)
      if (stored) {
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
          // Held entries before restore are pure local deltas; merge onto the
          // cached server entry so its ID, count and quantity are preserved.
          const local = mergedHeld[heldIdx]!
          localOnlyIds.value.delete(local.id)
          mergedHeld[heldIdx] = {
            ...s,
            name: local.name,
            useCount: s.useCount + local.useCount,
            quantity: local.quantity ?? s.quantity,
            unit: local.quantity !== null ? local.unit : s.unit,
            lastUsedAt: laterTimestamp(local.lastUsedAt, s.lastUsedAt),
          }
          changed = true
        } else {
          missing.push(s)
        }
      }

      if (changed || missing.length > 0) {
        entry.suggestions = [...mergedHeld, ...missing]
      }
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
     * the household's suggestions or IndexedDB restore merges onto a server ID.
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

    /**
     * Loads a household's suggestions from the server. On first load, restores
     * cached suggestions from IndexedDB in parallel. A successful server answer
     * replaces the cached state (excluding suggestions removed since the load started).
     */
    async function load(groupId: string) {
      const started = generation
      const startedAt = ++clock
      const entry = ensure(groupId)
      const restoring = entry.status === 'idle' ? restore(groupId, started) : null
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
        for (const prev of toRaw(entry.suggestions)) {
          localOnlyIds.value.delete(prev.id)
        }
        entry.suggestions = loaded.filter((s) => (removedAt.get(s.id) ?? 0) <= startedAt)
        holdsState.add(groupId)
        persist(groupId)
        entry.status = 'ready'
      } catch (err) {
        await restoring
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
      events.on('groupRemoved', ({ payload }) => forgetGroup(payload.groupId)),
    ])

    return {
      suggestionsOf,
      statusOf,
      errorCodeOf,
      isLocalOnly,
      canForget,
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
