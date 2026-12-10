import { nextTick, ref, type Ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { ActivityService } from '@/services/api/activity'
import { ApiError, ERROR_CODE_UNKNOWN } from '@/services/api/client'
import {
  createFakeServerEvents,
  type FakeServerEvents,
} from '@/services/sync/__tests__/fakeServerEvents'
import type { ActivityEntry, ActivityList } from '@/types/api'

import { defineActivityStore } from '../activity'

function entry(id: string, overrides: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    id,
    groupId: 'g1',
    listId: 'l1',
    actorId: 'u1',
    actorName: 'Anna',
    actorAvatarUrl: null,
    kind: 'added',
    itemName: 'Milch',
    listName: null,
    detail: null,
    createdAt: '2026-04-10T10:00:00Z',
    ...overrides,
  }
}

function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('activity store', () => {
  let events: FakeServerEvents
  let listMock: ReturnType<typeof vi.fn<ActivityService['list']>>
  let userId: Ref<string | null>

  function createStore() {
    setActivePinia(createPinia())
    const useStore = defineActivityStore({ list: listMock }, () => userId.value, events)
    return useStore()
  }

  beforeEach(() => {
    events = createFakeServerEvents()
    listMock = vi.fn<ActivityService['list']>()
    userId = ref<string | null>('u1')
  })

  describe('loading and status', () => {
    it('returns an empty idle feed for unknown groups', () => {
      const store = createStore()
      expect(store.feedOf('g1')).toEqual({
        entries: [],
        status: 'idle',
        errorCode: null,
        nextCursor: null,
        loadingMore: false,
        loadMoreFailed: false,
      })
    })

    it('loads the first page, sorts newest first and stores nextCursor', async () => {
      const older = entry('a1', { createdAt: '2026-04-10T09:00:00Z' })
      const newer = entry('a2', { createdAt: '2026-04-10T10:00:00Z' })
      listMock.mockResolvedValueOnce({ entries: [older, newer], nextCursor: 'cur-1' })

      const store = createStore()
      await store.ensureLoaded('g1')

      expect(store.feedOf('g1')).toEqual({
        entries: [newer, older],
        status: 'ready',
        errorCode: null,
        nextCursor: 'cur-1',
        loadingMore: false,
        loadMoreFailed: false,
      })
    })

    it('ensureLoaded only loads once when already loading, ready or error', async () => {
      const pending = deferred<ActivityList>()
      listMock.mockReturnValueOnce(pending.promise)

      const store = createStore()
      const first = store.ensureLoaded('g1')
      expect(store.feedOf('g1').status).toBe('loading')
      await store.ensureLoaded('g1')
      expect(listMock).toHaveBeenCalledTimes(1)

      pending.resolve({ entries: [entry('a1')], nextCursor: null })
      await first
      await store.ensureLoaded('g1')
      expect(listMock).toHaveBeenCalledTimes(1)
    })

    it('sets error and errorCode on first-load failure and recovers on retry', async () => {
      listMock.mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', 500))

      const store = createStore()
      await store.ensureLoaded('g1')

      expect(store.feedOf('g1').status).toBe('error')
      expect(store.feedOf('g1').errorCode).toBe('INTERNAL_ERROR')

      // ensureLoaded does not retry after error
      await store.ensureLoaded('g1')
      expect(listMock).toHaveBeenCalledTimes(1)

      listMock.mockResolvedValueOnce({ entries: [entry('a1')], nextCursor: null })
      await store.retry('g1')

      expect(store.feedOf('g1').status).toBe('ready')
      expect(store.feedOf('g1').errorCode).toBeNull()
      expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a1'])
    })

    it('falls back to ERROR_CODE_UNKNOWN for non-API errors', async () => {
      listMock.mockRejectedValueOnce(new TypeError('Failed to fetch'))

      const store = createStore()
      await store.ensureLoaded('g1')

      expect(store.feedOf('g1').status).toBe('error')
      expect(store.feedOf('g1').errorCode).toBe(ERROR_CODE_UNKNOWN)
    })
  })

  describe('loadMore', () => {
    it('appends older entries with nextCursor and never runs twice in parallel', async () => {
      listMock.mockResolvedValueOnce({
        entries: [entry('a2', { createdAt: '2026-04-10T10:00:00Z' })],
        nextCursor: 'cur-1',
      })
      const store = createStore()
      await store.ensureLoaded('g1')

      const pending = deferred<ActivityList>()
      listMock.mockReturnValueOnce(pending.promise)

      const first = store.loadMore('g1')
      expect(store.feedOf('g1').loadingMore).toBe(true)
      await store.loadMore('g1')
      expect(listMock).toHaveBeenCalledTimes(2)
      expect(listMock).toHaveBeenLastCalledWith('g1', { before: 'cur-1' })

      pending.resolve({
        entries: [entry('a1', { createdAt: '2026-04-10T09:00:00Z' })],
        nextCursor: null,
      })
      await first

      expect(store.feedOf('g1').loadingMore).toBe(false)
      expect(store.feedOf('g1').nextCursor).toBeNull()
      expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a2', 'a1'])

      // Without nextCursor, loadMore is a no-op
      await store.loadMore('g1')
      expect(listMock).toHaveBeenCalledTimes(2)
    })

    it('marks loadMoreFailed on error and keeps existing entries', async () => {
      listMock.mockResolvedValueOnce({
        entries: [entry('a2')],
        nextCursor: 'cur-1',
      })
      const store = createStore()
      await store.ensureLoaded('g1')

      listMock.mockRejectedValueOnce(new Error('offline'))
      await store.loadMore('g1')

      expect(store.feedOf('g1').loadMoreFailed).toBe(true)
      expect(store.feedOf('g1').loadingMore).toBe(false)
      expect(store.feedOf('g1').nextCursor).toBe('cur-1')
      expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a2'])
    })
  })

  describe('live events', () => {
    it('inserts activityCreated sorted, deduplicates by id, and orders same createdAt by id DESC', async () => {
      listMock.mockResolvedValueOnce({
        entries: [
          entry('01950000-0000-7000-8000-000000000001', {
            createdAt: '2026-04-10T10:00:00Z',
            kind: 'changed',
          }),
        ],
        nextCursor: null,
      })
      const store = createStore()
      await store.ensureLoaded('g1')

      // Same createdAt, higher uuidv7 id -> moved on top
      const moved = entry('01950000-0000-7000-8000-000000000002', {
        createdAt: '2026-04-10T10:00:00Z',
        kind: 'moved',
      })
      events.emit({ type: 'activityCreated', payload: { entry: moved } })
      // Duplicate id is ignored
      events.emit({ type: 'activityCreated', payload: { entry: moved } })

      expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual([
        '01950000-0000-7000-8000-000000000002',
        '01950000-0000-7000-8000-000000000001',
      ])
    })

    it('keeps live events arriving during the first load without duplicates', async () => {
      const pending = deferred<ActivityList>()
      listMock.mockReturnValueOnce(pending.promise)

      const store = createStore()
      const loading = store.ensureLoaded('g1')

      const liveOnly = entry('a3', { createdAt: '2026-04-10T11:00:00Z' })
      const inBoth = entry('a2', { createdAt: '2026-04-10T10:00:00Z' })
      events.emit({ type: 'activityCreated', payload: { entry: liveOnly } })
      events.emit({ type: 'activityCreated', payload: { entry: inBoth } })

      pending.resolve({
        entries: [inBoth, entry('a1', { createdAt: '2026-04-10T09:00:00Z' })],
        nextCursor: 'cur-1',
      })
      await loading

      expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a3', 'a2', 'a1'])
      expect(store.feedOf('g1').nextCursor).toBe('cur-1')
    })

    it('ignores live events for groups that were never loaded', () => {
      const store = createStore()
      events.emit({ type: 'activityCreated', payload: { entry: entry('a1', { groupId: 'g2' }) } })
      expect(store.feedOf('g2').status).toBe('idle')
      expect(store.feedOf('g2').entries).toEqual([])
    })
  })

  describe('reload on ready', () => {
    it('does not start a second request for a first load that is still on its way', async () => {
      const pending = deferred<ActivityList>()
      listMock.mockReturnValueOnce(pending.promise)
      const store = createStore()
      const loading = store.ensureLoaded('g1')

      events.emit({ type: 'ready' })
      pending.resolve({ entries: [entry('a1')], nextCursor: null })
      await loading

      expect(listMock).toHaveBeenCalledTimes(1)
      expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a1'])
    })

    it('loads a group again on ready after its first load failed', async () => {
      listMock
        .mockRejectedValueOnce(new ApiError('NETWORK'))
        .mockResolvedValueOnce({ entries: [entry('a1')], nextCursor: null })
      const store = createStore()
      await store.ensureLoaded('g1')
      expect(store.feedOf('g1').status).toBe('error')

      events.emit({ type: 'ready' })
      await vi.waitFor(() => expect(store.feedOf('g1').status).toBe('ready'))
    })

    it('stops reloading a group that was forgotten', async () => {
      listMock.mockResolvedValueOnce({ entries: [entry('a1')], nextCursor: null })
      const store = createStore()
      await store.ensureLoaded('g1')

      store.forgetGroup('g1')
      events.emit({ type: 'ready' })
      await nextTick()

      expect(listMock).toHaveBeenCalledTimes(1)
      expect(store.feedOf('g1').status).toBe('idle')
    })

    it('merges and keeps older pages and nextCursor when the new page overlaps', async () => {
      listMock
        .mockResolvedValueOnce({
          entries: [entry('a2', { createdAt: '2026-04-10T10:00:00Z' })],
          nextCursor: 'cur-1',
        })
        .mockResolvedValueOnce({
          entries: [entry('a1', { createdAt: '2026-04-10T09:00:00Z' })],
          nextCursor: 'cur-2',
        })
        .mockResolvedValueOnce({
          entries: [
            entry('a3', { createdAt: '2026-04-10T11:00:00Z' }),
            entry('a2', { createdAt: '2026-04-10T10:00:00Z' }),
          ],
          nextCursor: 'cur-new',
        })

      const store = createStore()
      await store.ensureLoaded('g1')
      await store.loadMore('g1')

      events.emit({ type: 'ready' })
      await nextTick()
      await vi.waitFor(() =>
        expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a3', 'a2', 'a1']),
      )

      expect(store.feedOf('g1').nextCursor).toBe('cur-2')
    })

    it('replaces entries and cursor on a gap and drops an in-flight loadMore', async () => {
      listMock.mockResolvedValueOnce({
        entries: [entry('a2', { createdAt: '2026-04-10T10:00:00Z' })],
        nextCursor: 'cur-old',
      })
      const store = createStore()
      await store.ensureLoaded('g1')

      const loadMorePending = deferred<ActivityList>()
      const reloadPending = deferred<ActivityList>()
      listMock.mockReturnValueOnce(loadMorePending.promise)
      listMock.mockReturnValueOnce(reloadPending.promise)

      const more = store.loadMore('g1')
      events.emit({ type: 'ready' })

      // Reload resolves with no overlap and a new cursor -> replaces feed
      reloadPending.resolve({
        entries: [entry('a9', { createdAt: '2026-04-10T12:00:00Z' })],
        nextCursor: 'cur-fresh',
      })
      await vi.waitFor(() => expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a9']))
      expect(store.feedOf('g1').nextCursor).toBe('cur-fresh')

      // Stale loadMore resolves after reload -> discarded
      loadMorePending.resolve({
        entries: [entry('a1', { createdAt: '2026-04-10T08:00:00Z' })],
        nextCursor: null,
      })
      await more

      expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a9'])
      expect(store.feedOf('g1').nextCursor).toBe('cur-fresh')
    })

    it('replaces on a gap even when a live event arrived after ready and is on the new page', async () => {
      listMock.mockResolvedValueOnce({
        entries: [entry('a1', { createdAt: '2026-04-10T08:00:00Z' })],
        nextCursor: 'cur-old',
      })
      const store = createStore()
      await store.ensureLoaded('g1')

      const reloadPending = deferred<ActivityList>()
      listMock.mockReturnValueOnce(reloadPending.promise)

      events.emit({ type: 'ready' })

      // Live event arrives after ready, before the reload responds
      const liveAfterReady = entry('a9', { createdAt: '2026-04-10T12:00:00Z' })
      events.emit({ type: 'activityCreated', payload: { entry: liveAfterReady } })

      // Reload returns a new page containing liveAfterReady, a cursor, and no pre-ready ID
      reloadPending.resolve({
        entries: [liveAfterReady, entry('a8', { createdAt: '2026-04-10T11:30:00Z' })],
        nextCursor: 'cur-fresh',
      })
      await vi.waitFor(() =>
        expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a9', 'a8']),
      )
      expect(store.feedOf('g1').nextCursor).toBe('cur-fresh')
    })

    it('discards a loadMore started during a reload that resolves with a gap', async () => {
      listMock.mockResolvedValueOnce({
        entries: [entry('a2', { createdAt: '2026-04-10T10:00:00Z' })],
        nextCursor: 'cur-old',
      })
      const store = createStore()
      await store.ensureLoaded('g1')

      const reloadPending = deferred<ActivityList>()
      const loadMorePending = deferred<ActivityList>()
      listMock.mockReturnValueOnce(reloadPending.promise)
      listMock.mockReturnValueOnce(loadMorePending.promise)

      events.emit({ type: 'ready' })
      const more = store.loadMore('g1')

      reloadPending.resolve({
        entries: [entry('a9', { createdAt: '2026-04-10T12:00:00Z' })],
        nextCursor: 'cur-fresh',
      })
      await vi.waitFor(() => expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a9']))

      loadMorePending.resolve({
        entries: [entry('a1', { createdAt: '2026-04-10T08:00:00Z' })],
        nextCursor: 'cur-stale',
      })
      await more

      expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a9'])
      expect(store.feedOf('g1').nextCursor).toBe('cur-fresh')
    })

    it('keeps status ready and paging working when a reload fails for an already-loaded group', async () => {
      listMock.mockResolvedValueOnce({
        entries: [entry('a2', { createdAt: '2026-04-10T10:00:00Z' })],
        nextCursor: 'cur-1',
      })
      const store = createStore()
      await store.ensureLoaded('g1')

      listMock.mockRejectedValueOnce(new Error('offline'))
      events.emit({ type: 'ready' })
      await vi.waitFor(() => expect(store.feedOf('g1').errorCode).toBe(ERROR_CODE_UNKNOWN))

      expect(store.feedOf('g1').status).toBe('ready')
      expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a2'])

      // Paging still works
      listMock.mockResolvedValueOnce({
        entries: [entry('a1', { createdAt: '2026-04-10T09:00:00Z' })],
        nextCursor: null,
      })
      await store.loadMore('g1')
      expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a2', 'a1'])
    })
  })

  describe('cleanup and stale answers', () => {
    it('discards a stale load from before groupRemoved even after re-joining the same group', async () => {
      const stalePending = deferred<ActivityList>()
      const freshPending = deferred<ActivityList>()
      listMock.mockReturnValueOnce(stalePending.promise)
      listMock.mockReturnValueOnce(freshPending.promise)

      const store = createStore()
      const first = store.ensureLoaded('g1')

      events.emit({
        type: 'groupRemoved',
        payload: { groupId: 'g1', reason: 'removed', actorId: 'u2' },
      })
      const second = store.ensureLoaded('g1')

      stalePending.resolve({ entries: [entry('stale')], nextCursor: null })
      await first
      expect(store.feedOf('g1').entries).toEqual([])

      freshPending.resolve({ entries: [entry('fresh')], nextCursor: null })
      await second
      expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['fresh'])
    })
    it('removes earlier entries on listDeleted while keeping listDeleted entries, and forgets group on groupRemoved', async () => {
      listMock.mockResolvedValueOnce({
        entries: [
          entry('a1', { listId: 'l1', kind: 'added' }),
          entry('a1-created', {
            listId: 'l1',
            kind: 'listCreated',
            itemName: null,
            listName: 'Supermarkt',
          }),
          entry('a1-deleted', {
            listId: 'l1',
            kind: 'listDeleted',
            itemName: null,
            listName: 'Supermarkt',
            createdAt: '2026-04-10T11:00:00Z',
          }),
          entry('a2', { listId: 'l2' }),
        ],
        nextCursor: null,
      })
      const store = createStore()
      await store.ensureLoaded('g1')

      events.emit({ type: 'listDeleted', payload: { groupId: 'g1', listId: 'l1', actorId: 'u2' } })
      expect(store.feedOf('g1').entries.map((e) => e.id)).toEqual(['a1-deleted', 'a2'])

      events.emit({
        type: 'groupRemoved',
        payload: { groupId: 'g1', reason: 'removed', actorId: 'u2' },
      })
      expect(store.feedOf('g1').status).toBe('idle')
      expect(store.feedOf('g1').entries).toEqual([])
    })

    it('clears everything on user switch and discards late answers', async () => {
      const pending = deferred<ActivityList>()
      listMock.mockReturnValueOnce(pending.promise)

      const store = createStore()
      const loading = store.ensureLoaded('g1')

      userId.value = 'u2'
      await nextTick()

      pending.resolve({ entries: [entry('a1')], nextCursor: null })
      await loading

      expect(store.feedOf('g1').status).toBe('idle')
      expect(store.feedOf('g1').entries).toEqual([])
    })
  })
})
