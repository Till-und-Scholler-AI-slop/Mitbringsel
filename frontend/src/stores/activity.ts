import { onScopeDispose, ref, toRaw, watch } from 'vue'
import { defineStore } from 'pinia'

import { activityService, type ActivityService } from '@/services/api/activity'
import { ApiError, ERROR_CODE_UNKNOWN } from '@/services/api/client'
import { liveSocket, type ServerEvents } from '@/services/sync/socket'
import { useAuthStore } from '@/stores/auth'
import type { ActivityEntry } from '@/types/api'

/** idle: not loaded yet. error: the last newest-page load failed (entries may still be shown). */
export type ActivityStatus = 'idle' | 'loading' | 'ready' | 'error'

/** The activity feed of one group and how loading it went. */
export interface GroupFeed {
  entries: ActivityEntry[]
  status: ActivityStatus
  errorCode: string | null
  nextCursor: string | null
  loadingMore: boolean
  loadMoreFailed: boolean
}

const EMPTY_FEED: GroupFeed = Object.freeze({
  entries: [],
  status: 'idle',
  errorCode: null,
  nextCursor: null,
  loadingMore: false,
  loadMoreFailed: false,
})

/**
 * Newest first: createdAt DESC, then id DESC. Combined updates share one
 * createdAt and get uuidv7 IDs in the order changed -> checked/unchecked ->
 * moved, so sorting id DESC puts moved on top.
 */
function compareEntries(a: ActivityEntry, b: ActivityEntry): number {
  const byTime = Date.parse(b.createdAt) - Date.parse(a.createdAt)
  if (byTime !== 0) {
    return byTime
  }
  if (a.id === b.id) {
    return 0
  }
  return a.id > b.id ? -1 : 1
}

/** Merges two entry lists, deduplicating by id and sorting newest first. */
export function mergeEntries(
  a: readonly ActivityEntry[],
  b: readonly ActivityEntry[],
): ActivityEntry[] {
  const byId = new Map<string, ActivityEntry>()
  for (const entry of a) {
    byId.set(entry.id, entry)
  }
  for (const entry of b) {
    byId.set(entry.id, entry)
  }
  return [...byId.values()].sort(compareEntries)
}

/**
 * In-memory activity feed per household (#172: not stored in IndexedDB).
 *
 * New changes arrive live via `activityCreated` (without serverSeq or global
 * order); the store deduplicates by `id` and sorts by `(createdAt DESC, id DESC)`.
 * After a WebSocket reconnect (`ready`), it reloads the newest page of every
 * held group: overlapping pages merge and keep older loaded pages, while a gap
 * replaces the feed.
 */
export function defineActivityStore(
  service: ActivityService,
  currentUserId: () => string | null,
  events: ServerEvents = liveSocket,
) {
  return defineStore('activity', () => {
    const byGroup = ref<Record<string, GroupFeed>>({})

    // Bumped on reset (user switch / logout). Outdated answers are ignored.
    let generation = 0
    // Monotonic store-wide counter so a stale request from before a reload or
    // before groupRemoved + re-join can never match a newer epoch.
    let nextEpoch = 0
    const epochByGroup = new Map<string, number>()
    // Groups that have successfully applied at least one newest-page load.
    const loadedGroups = new Set<string>()

    function reset() {
      generation++
      byGroup.value = {}
      epochByGroup.clear()
      loadedGroups.clear()
    }

    watch(currentUserId, reset)

    function ensure(groupId: string): GroupFeed {
      byGroup.value[groupId] ??= {
        entries: [],
        status: 'idle',
        errorCode: null,
        nextCursor: null,
        loadingMore: false,
        loadMoreFailed: false,
      }
      return byGroup.value[groupId]
    }

    /** Returns the group's feed, or an empty idle feed if never requested. */
    function feedOf(groupId: string): GroupFeed {
      return byGroup.value[groupId] ?? EMPTY_FEED
    }

    function isCurrent(started: number, groupId: string, epoch: number): boolean {
      return (
        started === generation &&
        epoch === epochByGroup.get(groupId) &&
        byGroup.value[groupId] !== undefined
      )
    }

    async function loadNewest(groupId: string) {
      const started = generation
      const feed = ensure(groupId)
      const epoch = ++nextEpoch
      epochByGroup.set(groupId, epoch)
      // Any earlier loadMore was bound to the previous epoch and will be ignored.
      feed.loadingMore = false

      const hadLoaded = loadedGroups.has(groupId)
      // Snapshot known IDs before the request so live events arriving while
      // the reload is in flight cannot fake an overlap and hide a gap.
      const knownIds = new Set(toRaw(feed.entries).map((e) => e.id))

      if (feed.status !== 'ready') {
        feed.status = 'loading'
      }
      feed.errorCode = null

      try {
        const page = await service.list(groupId)
        if (!isCurrent(started, groupId, epoch)) {
          return
        }
        const current = toRaw(feed.entries)
        if (!hadLoaded || knownIds.size === 0) {
          feed.entries = mergeEntries(current, page.entries)
          feed.nextCursor = page.nextCursor
          feed.loadMoreFailed = false
        } else {
          const overlaps = page.nextCursor === null || page.entries.some((e) => knownIds.has(e.id))
          if (overlaps) {
            feed.entries = mergeEntries(current, page.entries)
          } else {
            // Gap: discard pre-gap entries, keep any live events that arrived
            // after the snapshot, and invalidate any loadMore started during reload.
            epochByGroup.set(groupId, ++nextEpoch)
            const liveDuringReload = current.filter((e) => !knownIds.has(e.id))
            feed.entries = mergeEntries(liveDuringReload, page.entries)
            feed.nextCursor = page.nextCursor
            feed.loadingMore = false
            feed.loadMoreFailed = false
          }
        }
        loadedGroups.add(groupId)
        feed.status = 'ready'
        feed.errorCode = null
      } catch (err) {
        if (!isCurrent(started, groupId, epoch)) {
          return
        }
        // Keep status 'ready' when reloading a group that already loaded so
        // paging stays usable; a failed reload with data stays silent.
        if (!loadedGroups.has(groupId)) {
          feed.status = 'error'
        }
        feed.errorCode = err instanceof ApiError ? err.code : ERROR_CODE_UNKNOWN
      }
    }

    /** Loads the first page if the group has not been loaded yet. */
    async function ensureLoaded(groupId: string) {
      const existing = byGroup.value[groupId]
      if (existing && existing.status !== 'idle') {
        return
      }
      await loadNewest(groupId)
    }

    /** Reloads the newest page (e.g. after an error). */
    async function retry(groupId: string) {
      await loadNewest(groupId)
    }

    /** Loads the next older page using nextCursor. */
    async function loadMore(groupId: string) {
      const feed = byGroup.value[groupId]
      if (!feed || feed.status !== 'ready' || !feed.nextCursor || feed.loadingMore) {
        return
      }
      const started = generation
      const epoch = epochByGroup.get(groupId) ?? 0
      const cursor = feed.nextCursor
      feed.loadingMore = true
      feed.loadMoreFailed = false

      try {
        const page = await service.list(groupId, { before: cursor })
        if (!isCurrent(started, groupId, epoch)) {
          return
        }
        feed.entries = mergeEntries(toRaw(feed.entries), page.entries)
        feed.nextCursor = page.nextCursor
      } catch {
        if (!isCurrent(started, groupId, epoch)) {
          return
        }
        feed.loadMoreFailed = true
      } finally {
        if (isCurrent(started, groupId, epoch)) {
          feed.loadingMore = false
        }
      }
    }

    function takeEvent(entry: ActivityEntry) {
      const feed = byGroup.value[entry.groupId]
      if (!feed) {
        return
      }
      feed.entries = mergeEntries(toRaw(feed.entries), [entry])
    }

    function dropList(listId: string) {
      // Keep any listDeleted entry for the deleted list so it stays visible in
      // the feed; earlier item and list entries of the list are removed.
      for (const feed of Object.values(byGroup.value)) {
        if (feed.entries.some((e) => e.listId === listId && e.kind !== 'listDeleted')) {
          feed.entries = toRaw(feed.entries).filter(
            (e) => e.listId !== listId || e.kind === 'listDeleted',
          )
        }
      }
    }

    function forgetGroup(groupId: string) {
      delete byGroup.value[groupId]
      epochByGroup.delete(groupId)
      loadedGroups.delete(groupId)
    }

    const unsubscribes = [
      events.on('activityCreated', ({ payload }) => takeEvent(payload.entry)),
      events.on('ready', () => {
        for (const [groupId, feed] of Object.entries(byGroup.value)) {
          // The first load of this group is still on its way (the start page
          // asks for it as soon as the households are known): a second request
          // would only discard it.
          if (feed.status === 'loading' && !loadedGroups.has(groupId)) continue
          void loadNewest(groupId)
        }
      }),
      events.on('listDeleted', ({ payload }) => dropList(payload.listId)),
      events.on('groupRemoved', ({ payload }) => forgetGroup(payload.groupId)),
    ]
    onScopeDispose(() => {
      for (const unsubscribe of unsubscribes) {
        unsubscribe()
      }
    })

    return {
      feedOf,
      ensureLoaded,
      forgetGroup,
      retry,
      loadMore,
    }
  })
}

export const useActivityStore = defineActivityStore(
  activityService,
  () => useAuthStore().user?.id ?? null,
)
