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
import type { ItemSuggestion, Unit } from '@/types/api'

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
 * Keeps each household's remembered item suggestions in memory and in
 * IndexedDB (`storage`), so autocomplete works immediately and offline.
 *
 * Preload (`services/sync/preload.ts`) refreshes all households on every
 * socket `ready`. Between reloads, new items are merged optimistically via
 * `recordLocal` (called on `items.create`) and incoming `itemChanged` events
 * for newly created items, mirroring the server's upsert rules:
 * - A NULL quantity never overwrites a remembered quantity/unit.
 * - A unit without a quantity is stored as NULL.
 *
 * Forgetting a suggestion (`remove`) is an online action that rejects on API
 * errors so the caller can report them. The store resets on logout/user switch
 * and drops a group's cache on `forgetGroup` / `groupRemoved`.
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
      const heldKeys = new Set(entry.suggestions.map((s) => suggestionHistoryKey(s.name)))
      const missing = stored.filter(
        (s) => !heldKeys.has(suggestionHistoryKey(s.name)) && !removedAt.has(s.id),
      )
      if (missing.length > 0) {
        entry.suggestions = [...toRaw(entry.suggestions), ...missing]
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
        const existingMs = Date.parse(existing.lastUsedAt)
        const incomingMs = Date.parse(usedAt)
        const lastUsedAt =
          Number.isFinite(incomingMs) && (!Number.isFinite(existingMs) || incomingMs >= existingMs)
            ? usedAt
            : existing.lastUsedAt
        const updated: ItemSuggestion = {
          ...existing,
          name: displayName,
          quantity: incomingQuantity !== null ? incomingQuantity : existing.quantity,
          unit: incomingQuantity !== null ? incomingUnit : existing.unit,
          useCount: existing.useCount + 1,
          lastUsedAt,
        }
        const next = [...list]
        next[index] = updated
        entry.suggestions = next
      } else {
        const created: ItemSuggestion = {
          id: uuidv7(),
          name: displayName,
          quantity: incomingQuantity,
          unit: incomingUnit,
          useCount: 1,
          lastUsedAt: usedAt,
        }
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
     */
    async function remove(groupId: string, suggestionId: string) {
      const started = generation
      await service.remove(groupId, suggestionId)
      if (started !== generation) {
        return
      }
      removedAt.set(suggestionId, ++clock)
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
      const userId = currentUserId()
      if (userId) {
        persistQueue.schedule(groupId, () => storage.removeSuggestions(userId, groupId))
      }
      delete byGroup.value[groupId]
      appliedLoadStart.delete(groupId)
    }

    unsubscribeOnDispose([
      events.on('itemChanged', ({ payload }) => {
        const { groupId, item } = payload
        // Only treat newly created items (createdAt === updatedAt) as history additions.
        // Edits/checks/renames do not bump useCount (#281 covers renames separately).
        if (item.createdAt === item.updatedAt) {
          recordLocal(groupId, {
            itemId: item.id,
            name: item.name,
            quantity: item.quantity,
            unit: item.unit,
            lastUsedAt: item.createdAt,
          })
        }
      }),
      events.on('groupRemoved', ({ payload }) => forgetGroup(payload.groupId)),
    ])

    return {
      suggestionsOf,
      statusOf,
      errorCodeOf,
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
