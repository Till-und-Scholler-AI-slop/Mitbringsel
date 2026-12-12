import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'

import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import { makeItem, makeList, makeSuggestion } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import { createFakeStores } from '@/test/stores'
import type { ItemSuggestion } from '@/types/api'

const GROUP = 'g1'
const LIST = 'l1'

function setup(userId: string | null | (() => string | null) = 'u1') {
  return createFakeStores({ userId })
}

describe('suggestions store', () => {
  describe('load and IndexedDB restore/persist', () => {
    it('loads suggestions from the service and persists them to IndexedDB', async () => {
      const { stores, services, storage } = setup()
      const milk = makeSuggestion({ id: 's1', name: 'Hafermilch', quantity: 2, unit: 'l' })
      services.suggestions.list.mockResolvedValueOnce([milk])

      await stores.suggestions.load(GROUP)
      await flushPromises()

      expect(stores.suggestions.statusOf(GROUP)).toBe('ready')
      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([milk])
      expect(storage.writeSuggestions).toHaveBeenCalledWith('u1', GROUP, [milk])
    })

    it('restores cached suggestions from IndexedDB while offline', async () => {
      const { stores, services, storage } = setup()
      const cached = [makeSuggestion({ id: 's1', name: 'Brot', quantity: 1, unit: 'piece' })]
      storage.readSuggestions.mockResolvedValueOnce(cached)
      services.suggestions.list.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))

      await stores.suggestions.load(GROUP)
      await flushPromises()

      expect(stores.suggestions.statusOf(GROUP)).toBe('error')
      expect(stores.suggestions.errorCodeOf(GROUP)).toBe(ERROR_CODE_NETWORK)
      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual(cached)
    })

    it('ignores an older load answer that resolves after a newer load', async () => {
      const { stores, services } = setup()
      const first = deferred<ItemSuggestion[]>()
      const second = deferred<ItemSuggestion[]>()
      services.suggestions.list
        .mockReturnValueOnce(first.promise)
        .mockReturnValueOnce(second.promise)

      const p1 = stores.suggestions.load(GROUP)
      const p2 = stores.suggestions.load(GROUP)

      const newer = [makeSuggestion({ id: 's-new', name: 'Neu' })]
      const older = [makeSuggestion({ id: 's-old', name: 'Alt' })]
      second.resolve(newer)
      await p2
      first.resolve(older)
      await p1

      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual(newer)
    })
  })

  describe('optimistic recordLocal and recordQuantityUpdate', () => {
    it('adds a new suggestion and clears unit when quantity is null', async () => {
      const { stores, services, storage } = setup()
      services.suggestions.list.mockResolvedValueOnce([])
      await stores.suggestions.load(GROUP)
      await flushPromises()
      storage.writeSuggestions.mockClear()

      stores.suggestions.recordLocal(GROUP, {
        name: '  Basilikum  ',
        quantity: null,
        unit: 'piece',
        lastUsedAt: '2026-06-01T10:00:00Z',
      })
      await flushPromises()

      const list = stores.suggestions.suggestionsOf(GROUP)
      expect(list).toHaveLength(1)
      expect(list[0]).toMatchObject({
        name: 'Basilikum',
        quantity: null,
        unit: null,
        useCount: 1,
        lastUsedAt: '2026-06-01T10:00:00Z',
      })
      expect(storage.writeSuggestions).toHaveBeenCalledWith('u1', GROUP, list)
    })

    it('never lets a null quantity overwrite a remembered quantity/unit', async () => {
      const { stores, services } = setup()
      const milk = makeSuggestion({
        id: 's1',
        name: 'Milch',
        quantity: 2,
        unit: 'l',
        useCount: 3,
        lastUsedAt: '2026-05-01T10:00:00Z',
      })
      services.suggestions.list.mockResolvedValueOnce([milk])
      await stores.suggestions.load(GROUP)

      stores.suggestions.recordLocal(GROUP, {
        name: '  milch ',
        quantity: null,
        unit: null,
        lastUsedAt: '2026-06-01T10:00:00Z',
      })

      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([
        {
          id: 's1',
          name: 'milch',
          quantity: 2,
          unit: 'l',
          useCount: 4,
          lastUsedAt: '2026-06-01T10:00:00Z',
        },
      ])
    })

    it('overwrites remembered quantity/unit when a new quantity is given', async () => {
      const { stores, services } = setup()
      const milk = makeSuggestion({ id: 's1', name: 'Milch', quantity: 2, unit: 'l', useCount: 3 })
      services.suggestions.list.mockResolvedValueOnce([milk])
      await stores.suggestions.load(GROUP)

      stores.suggestions.recordLocal(GROUP, {
        name: 'Milch',
        quantity: 3,
        unit: null,
        lastUsedAt: '2026-06-01T10:00:00Z',
      })

      expect(stores.suggestions.suggestionsOf(GROUP)[0]).toMatchObject({
        quantity: 3,
        unit: null,
        useCount: 4,
      })
    })

    it('records items.create optimistically without double-counting its itemChanged echo', async () => {
      const { stores, services, events } = setup()
      services.lists.list.mockResolvedValueOnce([makeList({ id: LIST, groupId: GROUP })])
      services.suggestions.list.mockResolvedValueOnce([])
      await stores.lists.load(GROUP)
      await stores.suggestions.load(GROUP)

      await stores.items.create(LIST, { name: 'Eier', quantity: 6, unit: 'piece' })

      const created = stores.items.itemsOf(LIST)
      expect(stores.suggestions.suggestionsOf(GROUP)).toMatchObject([
        { name: 'Eier', quantity: 6, unit: 'piece', useCount: 1 },
      ])

      // Simulate the server broadcasting the same created item back via WebSocket.
      const createdId =
        created[0]?.id ??
        (stores.items.pendingCount > 0
          ? (await stores.items.load(LIST), stores.items.itemsOf(LIST)[0]?.id)
          : undefined)
      // Emit itemChanged with the exact ID created in the outbox.
      if (createdId) {
        events.emit({
          type: 'itemChanged',
          payload: {
            groupId: GROUP,
            actorId: 'u1',
            item: makeItem({
              id: createdId,
              listId: LIST,
              name: 'Eier',
              quantity: 6,
              unit: 'piece',
            }),
          },
        })
      }

      expect(stores.suggestions.suggestionsOf(GROUP)[0]?.useCount).toBe(1)
    })

    it('records another member creating an item via itemChanged, but ignores edits/checks', async () => {
      const { stores, services, events } = setup()
      services.suggestions.list.mockResolvedValueOnce([])
      await stores.suggestions.load(GROUP)

      // New item from Ben (createdAt === updatedAt)
      events.emit({
        type: 'itemChanged',
        payload: {
          groupId: GROUP,
          actorId: 'u2',
          item: makeItem({
            id: 'i-ben',
            listId: LIST,
            name: 'Butter',
            quantity: 250,
            unit: 'g',
            createdAt: '2026-06-01T10:00:00Z',
            updatedAt: '2026-06-01T10:00:00Z',
          }),
        },
      })

      expect(stores.suggestions.suggestionsOf(GROUP)).toMatchObject([
        { name: 'Butter', quantity: 250, unit: 'g', useCount: 1 },
      ])

      // Ben checks off the item later (updatedAt > createdAt) -> useCount stays 1
      events.emit({
        type: 'itemChanged',
        payload: {
          groupId: GROUP,
          actorId: 'u2',
          item: makeItem({
            id: 'i-ben',
            listId: LIST,
            name: 'Butter',
            quantity: 250,
            unit: 'g',
            checked: true,
            createdAt: '2026-06-01T10:00:00Z',
            updatedAt: '2026-06-01T10:05:00Z',
          }),
        },
      })

      expect(stores.suggestions.suggestionsOf(GROUP)[0]?.useCount).toBe(1)
    })

    it('updates remembered quantity on items.update without bumping useCount, ignoring null', async () => {
      const { stores, services } = setup()
      const milkItem = makeItem({ id: 'i1', listId: LIST, name: 'Milch', quantity: 1, unit: 'l' })
      services.lists.list.mockResolvedValueOnce([makeList({ id: LIST, groupId: GROUP })])
      services.items.list.mockResolvedValueOnce([milkItem])
      services.suggestions.list.mockResolvedValueOnce([
        makeSuggestion({ id: 's1', name: 'Milch', quantity: 1, unit: 'l', useCount: 5 }),
      ])
      await stores.lists.load(GROUP)
      await stores.items.load(LIST)
      await stores.suggestions.load(GROUP)

      await stores.items.update('i1', { quantity: 2, unit: 'l' })
      expect(stores.suggestions.suggestionsOf(GROUP)[0]).toMatchObject({
        quantity: 2,
        unit: 'l',
        useCount: 5,
      })

      // Clearing quantity must not erase remembered quantity.
      await stores.items.update('i1', { quantity: null, unit: null })
      expect(stores.suggestions.suggestionsOf(GROUP)[0]).toMatchObject({
        quantity: 2,
        unit: 'l',
        useCount: 5,
      })
    })
  })

  describe('remove, forgetGroup and user switch', () => {
    it('removes a suggestion on the server, locally and in IndexedDB', async () => {
      const { stores, services, storage } = setup()
      const s1 = makeSuggestion({ id: 's1', name: 'Milch' })
      const s2 = makeSuggestion({ id: 's2', name: 'Brot' })
      services.suggestions.list.mockResolvedValueOnce([s1, s2])
      services.suggestions.remove.mockResolvedValueOnce(undefined)
      await stores.suggestions.load(GROUP)
      await flushPromises()
      storage.writeSuggestions.mockClear()

      await stores.suggestions.remove(GROUP, 's1')
      await flushPromises()

      expect(services.suggestions.remove).toHaveBeenCalledWith(GROUP, 's1')
      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([s2])
      expect(storage.writeSuggestions).toHaveBeenCalledWith('u1', GROUP, [s2])
    })

    it('keeps the suggestion and rejects when remove fails', async () => {
      const { stores, services } = setup()
      const s1 = makeSuggestion({ id: 's1', name: 'Milch' })
      services.suggestions.list.mockResolvedValueOnce([s1])
      services.suggestions.remove.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
      await stores.suggestions.load(GROUP)

      await expect(stores.suggestions.remove(GROUP, 's1')).rejects.toThrow()
      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([s1])
    })

    it('does not let an older in-flight load resurrect a removed suggestion', async () => {
      const { stores, services } = setup()
      const s1 = makeSuggestion({ id: 's1', name: 'Milch' })
      const s2 = makeSuggestion({ id: 's2', name: 'Brot' })
      services.suggestions.list.mockResolvedValueOnce([s1, s2])
      await stores.suggestions.load(GROUP)

      const reload = deferred<ItemSuggestion[]>()
      services.suggestions.list.mockReturnValueOnce(reload.promise)
      services.suggestions.remove.mockResolvedValueOnce(undefined)

      const loadPromise = stores.suggestions.load(GROUP)
      await stores.suggestions.remove(GROUP, 's1')

      reload.resolve([s1, s2])
      await loadPromise

      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([s2])
    })

    it('clears memory and IndexedDB on forgetGroup and groupRemoved', async () => {
      const { stores, services, storage, events } = setup()
      services.suggestions.list.mockResolvedValueOnce([makeSuggestion({ id: 's1' })])
      await stores.suggestions.load(GROUP)
      await flushPromises()

      events.emit({
        type: 'groupRemoved',
        payload: { groupId: GROUP, actorId: 'u2', reason: 'removed' },
      })
      await flushPromises()

      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([])
      expect(stores.suggestions.statusOf(GROUP)).toBe('idle')
      expect(storage.removeSuggestions).toHaveBeenCalledWith('u1', GROUP)
    })

    it('clears all cached suggestions on logout or user switch', async () => {
      const userId = ref<string | null>('u1')
      const { stores, services } = setup(() => userId.value)
      services.suggestions.list.mockResolvedValueOnce([makeSuggestion({ id: 's1' })])
      await stores.suggestions.load(GROUP)
      expect(stores.suggestions.suggestionsOf(GROUP)).toHaveLength(1)

      userId.value = null
      await flushPromises()

      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([])
      expect(stores.suggestions.statusOf(GROUP)).toBe('idle')

      // Switching directly to another user also clears.
      userId.value = 'u1'
      await flushPromises()
      services.suggestions.list.mockResolvedValueOnce([makeSuggestion({ id: 's2' })])
      await stores.suggestions.load(GROUP)
      expect(stores.suggestions.suggestionsOf(GROUP)).toHaveLength(1)

      userId.value = 'u2'
      await flushPromises()
      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([])
    })

    it('clears suggestions when groups store forgets a group', async () => {
      const { stores, services, storage } = setup()
      const forgetSpy = vi.spyOn(stores.suggestions, 'forgetGroup')
      services.groups.list.mockResolvedValueOnce([
        {
          id: GROUP,
          name: 'WG',
          role: 'owner',
          members: [],
          createdAt: '2026-01-01T10:00:00Z',
          updatedAt: '2026-01-01T10:00:00Z',
        },
      ])
      services.groups.remove.mockResolvedValueOnce(undefined)
      services.suggestions.list.mockResolvedValueOnce([makeSuggestion({ id: 's1' })])

      await stores.groups.load()
      await stores.suggestions.load(GROUP)
      await stores.groups.remove(GROUP)
      await flushPromises()

      expect(forgetSpy).toHaveBeenCalledWith(GROUP)
      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([])
      expect(storage.removeSuggestions).toHaveBeenCalledWith('u1', GROUP)
    })
  })
})
