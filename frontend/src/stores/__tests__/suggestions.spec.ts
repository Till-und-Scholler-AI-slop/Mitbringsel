import { describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { ref } from 'vue'

import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import { makeItem, makeList, makeSuggestion } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import { createFakeStores } from '@/test/stores'
import type { ItemSuggestion, ServerMessage } from '@/types/api'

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

    it('merges a local record made before restore with the cached entry without replacing its server ID', async () => {
      const { stores, services, storage } = setup()
      const cached = makeSuggestion({
        id: 'srv',
        name: 'Milch',
        quantity: 2,
        unit: 'l',
        useCount: 12,
        lastUsedAt: '2026-05-01T10:00:00Z',
      })
      storage.readSuggestions.mockResolvedValueOnce([cached])
      services.suggestions.list.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))

      stores.suggestions.recordLocal(GROUP, {
        name: 'Milch',
        quantity: null,
        lastUsedAt: '2026-06-01T10:00:00Z',
      })
      const localId = stores.suggestions.suggestionsOf(GROUP)[0]!.id
      expect(stores.suggestions.isLocalOnly(localId)).toBe(true)

      await stores.suggestions.load(GROUP)
      await flushPromises()

      const expected = [
        {
          id: 'srv',
          name: 'Milch',
          quantity: 2,
          unit: 'l',
          useCount: 13,
          lastUsedAt: '2026-06-01T10:00:00Z',
        },
      ]
      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual(expected)
      expect(stores.suggestions.isLocalOnly('srv')).toBe(false)
      expect(stores.suggestions.canForget('srv')).toBe(true)
      expect(stores.suggestions.isLocalOnly(localId)).toBe(false)
      expect(storage.writeSuggestions).toHaveBeenCalledWith('u1', GROUP, expected)
    })

    // Offline each request fails at once, long before a slow device answers.
    it('shows the cached suggestions when a second load fails before they were read', async () => {
      const { stores, services, storage } = setup()
      services.suggestions.list.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))
      const read = deferred<ItemSuggestion[] | null>()
      storage.readSuggestions.mockReturnValueOnce(read.promise)

      void stores.suggestions.load(GROUP)
      void stores.suggestions.load(GROUP)
      await flushPromises()
      // No error yet: the cached suggestions may still come.
      expect(stores.suggestions.statusOf(GROUP)).toBe('loading')
      const cached = [makeSuggestion({ id: 's1', name: 'Brot' })]
      read.resolve(cached)
      await flushPromises()

      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual(cached)
      expect(stores.suggestions.statusOf(GROUP)).toBe('error')
      expect(stores.suggestions.errorCodeOf(GROUP)).toBe(ERROR_CODE_NETWORK)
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

    it('takes an older load answer after a newer load failed', async () => {
      const { stores, services } = setup()
      const first = deferred<ItemSuggestion[]>()
      services.suggestions.list
        .mockReturnValueOnce(first.promise)
        .mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))

      const p1 = stores.suggestions.load(GROUP)
      await stores.suggestions.load(GROUP)
      expect(stores.suggestions.errorCodeOf(GROUP)).toBe(ERROR_CODE_NETWORK)
      const older = [makeSuggestion({ id: 's1', name: 'Brot' })]
      first.resolve(older)
      await p1

      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual(older)
      expect(stores.suggestions.statusOf(GROUP)).toBe('ready')
      expect(stores.suggestions.errorCodeOf(GROUP)).toBeNull()
    })

    it('ignores an older load answer after a newer load found the household gone', async () => {
      const { stores, services } = setup()
      const first = deferred<ItemSuggestion[]>()
      services.suggestions.list
        .mockReturnValueOnce(first.promise)
        .mockRejectedValueOnce(new ApiError('GROUP_NOT_FOUND', 404))

      const p1 = stores.suggestions.load(GROUP)
      await stores.suggestions.load(GROUP)
      first.resolve([makeSuggestion({ id: 's1', name: 'Brot' })])
      await p1

      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([])
      expect(stores.suggestions.errorCodeOf(GROUP)).toBe('GROUP_NOT_FOUND')
    })
  })

  // What the device holds counts as all suggestions of the household after the
  // next start, so a part must never be stored (#604).
  describe('a partly known household on the device', () => {
    const assigned = makeSuggestion({
      id: 's1',
      name: 'Tofu',
      category: 'chilled',
      categoryClock: '1780000000000-0000-u1',
    })

    // Loading fails. The storage keeps what is written, as IndexedDB does.
    async function setupOffline(stored: ItemSuggestion[] | null) {
      const context = setup()
      const device = { suggestions: stored }
      context.storage.readSuggestions.mockImplementation(() => Promise.resolve(device.suggestions))
      context.storage.writeSuggestions.mockImplementation((_userId, _groupId, suggestions) => {
        device.suggestions = structuredClone(suggestions)
        return Promise.resolve()
      })
      context.services.suggestions.list.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
      await context.stores.suggestions.load(GROUP)
      return { ...context, device }
    }

    it('shows what was recorded here but does not store it', async () => {
      const { stores, device } = await setupOffline(null)

      stores.suggestions.recordLocal(GROUP, { name: 'Milch', quantity: 1, unit: 'l' })
      stores.suggestions.recordQuantityUpdate(GROUP, { name: 'Milch', quantity: 2, unit: 'l' })
      await flushPromises()

      expect(stores.suggestions.suggestionsOf(GROUP)).toMatchObject([
        { name: 'Milch', quantity: 2 },
      ])
      expect(device.suggestions).toBeNull()
    })

    it('shows a category from an event but does not store it', async () => {
      const { stores, events, device } = await setupOffline(null)

      events.emit({
        type: 'itemCategoryChanged',
        payload: { groupId: GROUP, actorId: 'u2', suggestion: assigned },
      })
      await flushPromises()

      expect(stores.suggestions.assignmentOf(GROUP, 'Tofu')?.category).toBe('chilled')
      expect(device.suggestions).toBeNull()
    })

    it('leaves alone what another tab stored meanwhile, with its categories', async () => {
      const { stores, device } = await setupOffline(null)
      device.suggestions = [assigned]

      stores.suggestions.recordLocal(GROUP, { name: 'Milch' })
      await flushPromises()

      expect(device.suggestions).toEqual([assigned])
    })

    it('stores everything once loading works', async () => {
      const { stores, services, device } = await setupOffline(null)
      stores.suggestions.recordLocal(GROUP, { name: 'Milch' })
      const milk = makeSuggestion({ id: 's2', name: 'Milch' })
      services.suggestions.list.mockResolvedValueOnce([assigned, milk])

      await stores.suggestions.load(GROUP)
      await flushPromises()

      expect(device.suggestions).toEqual([assigned, milk])
    })

    it('goes on storing a household that was stored without suggestions', async () => {
      const { stores, device } = await setupOffline([])

      stores.suggestions.recordLocal(GROUP, { name: 'Milch' })
      await flushPromises()

      expect(device.suggestions).toMatchObject([{ name: 'Milch' }])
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
      services.items.list.mockResolvedValueOnce([])
      services.suggestions.list.mockResolvedValueOnce([])
      await stores.lists.load(GROUP)
      await stores.items.load(LIST)
      await stores.suggestions.load(GROUP)

      await stores.items.create(LIST, { name: 'Eier', quantity: 6, unit: 'piece' })

      const createdId = stores.items.itemsOf(LIST)[0]?.id
      expect(createdId).toBeDefined()
      expect(stores.suggestions.suggestionsOf(GROUP)).toMatchObject([
        { name: 'Eier', quantity: 6, unit: 'piece', useCount: 1 },
      ])

      // Simulate the server broadcasting the same created item back via WebSocket.
      events.emit({
        type: 'itemChanged',
        payload: {
          groupId: GROUP,
          actorId: 'u1',
          item: makeItem({
            id: createdId!,
            listId: LIST,
            name: 'Eier',
            quantity: 6,
            unit: 'piece',
          }),
        },
      })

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

    it('counts new items of itemsChanged once, without remembering their quantity', async () => {
      const { stores, services, events } = setup()
      services.suggestions.list.mockResolvedValueOnce([
        makeSuggestion({ id: 's1', name: 'Mehl', quantity: 1, unit: 'kg', useCount: 4 }),
        makeSuggestion({ id: 's2', name: 'Butter', quantity: 250, unit: 'g', useCount: 2 }),
      ])
      await stores.suggestions.load(GROUP)
      const added = '2026-06-01T10:00:00Z'
      const message: ServerMessage = {
        type: 'itemsChanged',
        payload: {
          groupId: GROUP,
          actorId: 'u2',
          items: [
            // New on the list, but a known name.
            { id: 'i1', name: 'Mehl', quantity: 200, unit: 'g' as const, updatedAt: added },
            // A new name.
            { id: 'i2', name: 'Linsen', quantity: 300, unit: 'g' as const, updatedAt: added },
            // Was on the list already.
            { id: 'i3', name: 'Butter', quantity: 300, updatedAt: '2026-06-01T10:05:00Z' },
          ].map((fields) => makeItem({ listId: LIST, createdAt: added, ...fields })),
        },
      }

      events.emit(message)
      // The same items again, as after a repeated event: already counted.
      events.emit(message)

      const byName = new Map(stores.suggestions.suggestionsOf(GROUP).map((s) => [s.name, s]))
      expect(byName.get('Mehl')).toMatchObject({ quantity: 1, unit: 'kg', useCount: 5 })
      expect(byName.get('Linsen')).toMatchObject({ quantity: null, unit: null, useCount: 1 })
      expect(byName.get('Butter')).toMatchObject({ quantity: 250, unit: 'g', useCount: 2 })
    })

    it('counts the new items of items.addBatch once, without amounts, also after their echo', async () => {
      const { stores, services, events } = setup()
      services.lists.list.mockResolvedValueOnce([makeList({ id: LIST, groupId: GROUP })])
      services.items.list.mockResolvedValueOnce([])
      services.suggestions.list.mockResolvedValueOnce([
        makeSuggestion({ id: 's1', name: 'Mehl', quantity: 1, unit: 'kg', useCount: 4 }),
        makeSuggestion({ id: 's2', name: 'Butter', quantity: 250, unit: 'g', useCount: 2 }),
      ])
      await stores.lists.load(GROUP)
      await stores.items.load(LIST)
      await stores.suggestions.load(GROUP)
      const need = {
        optional: false,
        quantity: null,
        unit: null,
        rest: null,
        restIsBought: false,
        onlyPinches: false,
      }
      const flour = { name: 'Mehl', quantity: 200, unit: 'g' as const, note: null }
      const lentils = { name: 'Linsen', quantity: 300, unit: 'g' as const, note: null }
      const butter = { name: 'Butter', quantity: 50, unit: 'g' as const, note: null }

      await stores.items.addBatch(LIST, { id: 'r1', title: 'Lasagne' }, [
        { kind: 'create', need: { ...need, name: 'Mehl' }, item: flour, beside: null },
        { kind: 'create', need: { ...need, name: 'Linsen' }, item: lentils, beside: null },
        // Raised: counts with the next load only.
        {
          kind: 'update',
          need: { ...need, name: 'Butter' },
          itemId: 'butter',
          quantity: 300,
          unit: 'g',
          note: null,
          fallback: butter,
        },
      ])

      const counted = () => new Map(stores.suggestions.suggestionsOf(GROUP).map((s) => [s.name, s]))
      const expectCountedOnce = () => {
        expect(counted().get('Mehl')).toMatchObject({ quantity: 1, unit: 'kg', useCount: 5 })
        expect(counted().get('Linsen')).toMatchObject({ quantity: null, unit: null, useCount: 1 })
        expect(counted().get('Butter')).toMatchObject({ quantity: 250, useCount: 2 })
      }
      expectCountedOnce()

      const items = stores.items
        .itemsOf(LIST)
        .filter((i) => i.name !== 'Butter')
        .map((i) => makeItem({ ...i, serverSeq: 5 }))
      expect(items).toHaveLength(2)
      events.emit({ type: 'itemsChanged', payload: { groupId: GROUP, actorId: 'u1', items } })
      expectCountedOnce()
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

    it('updates the new name when an item is renamed and its quantity changed in one update', async () => {
      const { stores, services } = setup()
      const milkItem = makeItem({ id: 'i1', listId: LIST, name: 'Milch', quantity: 1, unit: 'l' })
      services.lists.list.mockResolvedValueOnce([makeList({ id: LIST, groupId: GROUP })])
      services.items.list.mockResolvedValueOnce([milkItem])
      services.suggestions.list.mockResolvedValueOnce([
        makeSuggestion({ id: 's1', name: 'Milch', quantity: 1, unit: 'l', useCount: 5 }),
        makeSuggestion({ id: 's2', name: 'Hafermilch', quantity: 1, unit: 'l', useCount: 2 }),
      ])
      await stores.lists.load(GROUP)
      await stores.items.load(LIST)
      await stores.suggestions.load(GROUP)

      await stores.items.update('i1', { name: 'Hafermilch', quantity: 3, unit: 'l' })

      expect(stores.suggestions.suggestionsOf(GROUP)).toMatchObject([
        { id: 's1', name: 'Milch', quantity: 1, unit: 'l', useCount: 5 },
        { id: 's2', name: 'Hafermilch', quantity: 3, unit: 'l', useCount: 2 },
      ])
    })

    it('marks optimistically created suggestions as local-only until the next server load', async () => {
      const { stores, services } = setup()
      const serverMilk = makeSuggestion({ id: 'srv-milk', name: 'Milch', useCount: 3 })
      services.suggestions.list.mockResolvedValueOnce([serverMilk])
      await stores.suggestions.load(GROUP)

      expect(stores.suggestions.isLocalOnly('srv-milk')).toBe(false)
      expect(stores.suggestions.canForget('srv-milk')).toBe(true)

      // Creating a new suggestion locally marks its client ID as local-only.
      stores.suggestions.recordLocal(GROUP, { name: 'Koriander' })
      const localEntry = stores.suggestions
        .suggestionsOf(GROUP)
        .find((s) => s.name === 'Koriander')!
      expect(stores.suggestions.isLocalOnly(localEntry.id)).toBe(true)
      expect(stores.suggestions.canForget(localEntry.id)).toBe(false)

      // Updating an existing server suggestion keeps its server ID forgettable.
      stores.suggestions.recordLocal(GROUP, { name: 'Milch' })
      expect(stores.suggestions.isLocalOnly('srv-milk')).toBe(false)
      expect(stores.suggestions.canForget('srv-milk')).toBe(true)

      // Once the server returns the canonical entry, local-only is cleared.
      services.suggestions.list.mockResolvedValueOnce([
        serverMilk,
        makeSuggestion({ id: 'srv-koriander', name: 'Koriander', useCount: 1 }),
      ])
      await stores.suggestions.load(GROUP)

      expect(stores.suggestions.isLocalOnly(localEntry.id)).toBe(false)
      expect(stores.suggestions.isLocalOnly('srv-koriander')).toBe(false)
      expect(stores.suggestions.canForget('srv-koriander')).toBe(true)
    })

    it('never blocks items.create or items.update if the suggestion hook throws', async () => {
      const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
      try {
        const { stores, services } = createFakeStores({
          userId: 'u1',
          overrides: {
            suggestions: {
              recordLocal() {
                throw new Error('boom create')
              },
              recordQuantityUpdate() {
                throw new Error('boom update')
              },
            },
          },
        })
        services.lists.list.mockResolvedValueOnce([makeList({ id: LIST, groupId: GROUP })])
        services.items.list.mockResolvedValueOnce([
          makeItem({ id: 'i1', listId: LIST, name: 'Milch', quantity: 1, unit: 'l' }),
        ])
        await stores.lists.load(GROUP)
        await stores.items.load(LIST)

        const id = await stores.items.create(LIST, { name: 'Eier' })
        expect(stores.items.itemsOf(LIST).find((i) => i.name === 'Eier')?.id).toBe(id)

        await expect(stores.items.update('i1', { quantity: 2, unit: 'l' })).resolves.toBeUndefined()
        expect(stores.items.byId('i1')?.quantity).toBe(2)
        expect(warn).toHaveBeenCalledTimes(2)
      } finally {
        warn.mockRestore()
      }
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

    it('ignores a remove() response that finishes after a user switch', async () => {
      const userId = ref<string | null>('u1')
      const { stores, services, storage } = setup(() => userId.value)
      const s1 = makeSuggestion({ id: 's1', name: 'Milch' })
      services.suggestions.list.mockResolvedValueOnce([s1])
      await stores.suggestions.load(GROUP)

      const pendingRemove = deferred<void>()
      services.suggestions.remove.mockReturnValueOnce(pendingRemove.promise)
      const removePromise = stores.suggestions.remove(GROUP, 's1')

      // Switch to u2 and load u2's own suggestion with the same ID before u1's delete finishes.
      userId.value = 'u2'
      await flushPromises()
      storage.writeSuggestions.mockClear()
      services.suggestions.list.mockResolvedValueOnce([s1])
      await stores.suggestions.load(GROUP)
      storage.writeSuggestions.mockClear()

      pendingRemove.resolve(undefined)
      await removePromise
      await flushPromises()

      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([s1])
      expect(storage.writeSuggestions).not.toHaveBeenCalled()
    })

    it('clears suggestions when groups store forgets a group', async () => {
      const { stores, services, storage } = setup()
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

      expect(stores.suggestions.suggestionsOf(GROUP)).toEqual([])
      expect(stores.suggestions.statusOf(GROUP)).toBe('idle')
      expect(storage.removeSuggestions).toHaveBeenCalledWith('u1', GROUP)
    })
  })
})
