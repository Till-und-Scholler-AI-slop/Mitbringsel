import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { computed, reactive, ref, watch } from 'vue'

import { ApiError, ERROR_CODE_NETWORK } from '@/services/api/client'
import { MAX_REMOVE_CHECKED, type ItemsService } from '@/services/api/items'
import type { AddableRow, NewItemFields } from '@/services/recipeMerge'
import { createClock, formatHLC } from '@/services/sync/hlc'
import {
  createOutbox,
  ERROR_CODE_OUTBOX_EXPIRED,
  MAX_AGE_MS,
  type OutboxChange,
  type OutboxEntry,
} from '@/services/sync/outbox'
import { installPreload } from '@/services/sync/preload'
import {
  createFakeOutbox,
  createRamOutboxStorage,
  fakeLocks,
  type FakeOutbox,
} from '@/services/sync/__tests__/fakeOutbox'
import { createFakeServerEvents } from '@/services/sync/__tests__/fakeServerEvents'
import { makeItem } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import type {
  AddItemsBatchRequest,
  CreateItemRequest,
  GroupItemList,
  Item,
  ServerMessage,
} from '@/types/api'

import { defineItemsStore, type ItemRejection, type ItemsLocal } from '../items'

const ANNA = '0190a8c4-0000-7000-8000-00000000000a'
const BEN = '0190a8c4-0000-7000-8000-00000000000b'
const NOW = Date.parse('2026-02-01T12:00:00Z')
const CHECKED_AT = '2026-02-01T10:00:00Z'
const CREATED_LATER = '2026-01-02T10:00:00Z'

function item(id: string, name: string, listId = 'l1', checked = false): Item {
  return makeItem({
    id,
    listId,
    name,
    checked,
    checkedBy: checked ? BEN : null,
    checkedAt: checked ? CHECKED_AT : null,
    createdBy: ANNA,
    updatedBy: ANNA,
  })
}

/**
 * A fake backend with the items of each list; tests override single
 * functions. update() answers the stored item as the real one does: the
 * item with the changed fields, checked by Anna.
 */
function fakeService(
  initial: Item[] = [],
): ItemsService & { [K in keyof ItemsService]: ReturnType<typeof vi.fn> } {
  return {
    list: vi.fn((listId: string) => Promise.resolve(initial.filter((i) => i.listId === listId))),
    // Every list of `initial` counts as an active list of g1.
    listGroup: vi.fn(() =>
      Promise.resolve({ listIds: [...new Set(initial.map((i) => i.listId))], items: initial }),
    ),
    // Created later than the items above, so it sorts after them.
    create: vi.fn((listId: string, request: CreateItemRequest) =>
      Promise.resolve({
        ...item(request.id ?? 'i-new', request.name, listId),
        createdAt: CREATED_LATER,
      }),
    ),
    update: vi.fn((id: string, change: Record<string, unknown>) => {
      const stored = initial.find((i) => i.id === id) ?? item(id, 'x')
      const checked = (change.checked as boolean | undefined) ?? stored.checked
      return Promise.resolve({
        ...stored,
        ...change,
        checkedBy: checked ? ANNA : null,
        checkedAt: checked ? CHECKED_AT : null,
      })
    }),
    remove: vi.fn(() => Promise.resolve()),
    // Deletes what is checked in `initial`, as the server deletes only
    // what is still checked.
    removeChecked: vi.fn((listId: string, itemIds: string[]) =>
      Promise.resolve(
        initial
          .filter((i) => i.listId === listId && i.checked && itemIds.includes(i.id))
          .map((i) => ({ itemId: i.id, serverSeq: 10 })),
      ),
    ),
    addBatch: vi.fn(() => Promise.resolve({ items: [], deleted: [] })),
  }
}

/**
 * The storage of the device with the items of each list. Like IndexedDB,
 * readItems gives a copy and writeItems keeps one, so tests see what was
 * written at that moment and the store cannot change what is stored.
 */
function fakeStorage(stored: Record<string, Item[]> = {}) {
  const copy = <T>(value: T) => JSON.parse(JSON.stringify(value)) as T
  const storage = {
    items: copy(stored),
    // Every state that was written, as it was at that moment.
    writes: [] as Item[][],
    readItems: vi.fn((_userId: string, listId: string): Promise<Item[] | null> => {
      const found = storage.items[listId]
      return Promise.resolve(found ? copy(found) : null)
    }),
    writeItems: vi.fn((_userId: string, listId: string, items: Item[]) => {
      storage.items[listId] = copy(items)
      storage.writes.push(copy(items))
      return Promise.resolve()
    }),
    removeItems: vi.fn((_userId: string, listId: string) => {
      delete storage.items[listId]
      return Promise.resolve()
    }),
  }
  return storage
}

/**
 * The signed-in user as a ref, so tests can switch the user, the server
 * events, the device storage and the fake outbox.
 */
function setup(
  service: ItemsService,
  userId: string | null = ANNA,
  storage: ItemsLocal = fakeStorage(),
  outbox: FakeOutbox = createFakeOutbox(),
  newId?: () => string,
) {
  let n = 0
  const user = ref(userId)
  const events = createFakeServerEvents()
  const store = defineItemsStore(service, () => user.value, events, storage, {
    openOutbox: outbox.open,
    clock: createClock('tab', () => NOW),
    newId: newId ?? (() => `new-${++n}`),
  })()
  return { store, user, events, outbox }
}

// Messages as another member's change makes the server send them.
const changed = (changedItem: Item): ServerMessage => ({
  type: 'itemChanged',
  payload: { groupId: 'g1', actorId: BEN, item: changedItem },
})
const bulkChanged = (...items: Item[]): ServerMessage => ({
  type: 'itemsChanged',
  payload: { groupId: 'g1', actorId: BEN, items },
})
const deleted = (listId: string, itemId: string, serverSeq: number): ServerMessage => ({
  type: 'itemDeleted',
  payload: { groupId: 'g1', listId, itemId, serverSeq, actorId: BEN },
})
const bulkDeleted = (
  listId: string,
  ...gone: [itemId: string, serverSeq: number][]
): ServerMessage => ({
  type: 'itemsDeleted',
  payload: {
    groupId: 'g1',
    listId,
    actorId: BEN,
    items: gone.map(([itemId, serverSeq]) => ({ itemId, serverSeq })),
  },
})

const names = (items: Item[]) => items.map((i) => i.name)

/** The same item as a later state of the server: a higher serverSeq and some changed fields. */
const later = (base: Item, serverSeq: number, change: Partial<Item> = {}): Item => ({
  ...base,
  serverSeq,
  ...change,
})

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('items store: load', () => {
  it('knows nothing about a list before it is loaded', () => {
    const { store } = setup(fakeService())

    expect(store.statusOf('l1')).toBe('idle')
    expect(store.errorCodeOf('l1')).toBeNull()
    expect(store.itemsOf('l1')).toEqual([])
    expect(store.openItems('l1')).toEqual([])
    expect(store.checkedItems('l1')).toEqual([])
  })

  it('loads the items and tells open and checked ones apart', async () => {
    const service = fakeService([
      item('i1', 'Milch'),
      item('i2', 'Brot', 'l1', true),
      item('i3', 'Eier'),
    ])
    const { store } = setup(service)

    await store.load('l1')

    expect(service.list).toHaveBeenCalledWith('l1')
    expect(store.statusOf('l1')).toBe('ready')
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot', 'Eier'])
    expect(names(store.openItems('l1'))).toEqual(['Milch', 'Eier'])
    expect(names(store.checkedItems('l1'))).toEqual(['Brot'])
  })

  it('keeps the items of each list apart', async () => {
    const { store } = setup(fakeService([item('i1', 'Milch'), item('i2', 'Nägel', 'l2')]))

    await store.load('l1')
    await store.load('l2')

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
    expect(names(store.itemsOf('l2'))).toEqual(['Nägel'])
  })

  it('finds an item of any loaded list by its ID', async () => {
    const { store } = setup(fakeService([item('i1', 'Milch'), item('i2', 'Nägel', 'l2')]))
    await store.load('l1')
    await store.load('l2')

    expect(store.byId('i2')?.name).toBe('Nägel')
    expect(store.byId('unknown')).toBeUndefined()
  })

  it('reports the error code and keeps the items from before', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store } = setup(service)
    await store.load('l1')
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))

    await store.load('l1')

    expect(store.statusOf('l1')).toBe('error')
    expect(store.errorCodeOf('l1')).toBe('NETWORK')
    expect(store.itemsOf('l1')).toHaveLength(1)
  })

  it('does not blame other lists for an error', async () => {
    const service = fakeService([item('i2', 'Nägel', 'l2')])
    const { store } = setup(service)
    await store.load('l2')
    service.list.mockRejectedValueOnce(new ApiError('LIST_NOT_FOUND', 404))

    await store.load('l1')

    expect(store.statusOf('l1')).toBe('error')
    expect(store.statusOf('l2')).toBe('ready')
  })

  it('uses UNKNOWN for errors that are not from the API', async () => {
    const service = fakeService()
    service.list.mockRejectedValueOnce(new Error('boom'))
    const { store } = setup(service)

    await store.load('l1')

    expect(store.errorCodeOf('l1')).toBe('UNKNOWN')
  })

  it('clears the error when a later load works', async () => {
    const service = fakeService([item('i1', 'Milch')])
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const { store } = setup(service)
    await store.load('l1')

    await store.load('l1')

    expect(store.statusOf('l1')).toBe('ready')
    expect(store.errorCodeOf('l1')).toBeNull()
  })
})

describe('items store: reset', () => {
  it('forgets the items when the user logs out', async () => {
    const { store, user } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    user.value = null
    await Promise.resolve()

    expect(store.itemsOf('l1')).toEqual([])
    expect(store.statusOf('l1')).toBe('idle')
  })

  it('forgets the items when another user signs in', async () => {
    const { store, user } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    user.value = BEN
    await Promise.resolve()

    expect(store.itemsOf('l1')).toEqual([])
    expect(store.byId('i1')).toBeUndefined()
  })

  it('ignores a load that was still running at the reset', async () => {
    const service = fakeService()
    const answer = deferred<Item[]>()
    service.list.mockReturnValueOnce(answer.promise)
    const { store, user } = setup(service)

    const loading = store.load('l1')
    user.value = null
    await Promise.resolve()
    answer.resolve([item('i1', 'Old user')])
    await loading

    expect(store.itemsOf('l1')).toEqual([])
    expect(store.statusOf('l1')).toBe('idle')
  })

  it('ignores a failing load that was still running at the reset', async () => {
    const service = fakeService()
    const answer = deferred<Item[]>()
    service.list.mockReturnValueOnce(answer.promise)
    const { store, user } = setup(service)

    const loading = store.load('l1')
    user.value = null
    await Promise.resolve()
    answer.reject(new ApiError('NETWORK'))
    await loading

    expect(store.statusOf('l1')).toBe('idle')
    expect(store.errorCodeOf('l1')).toBeNull()
  })

  it('does not bring back a check that was still pending at the reset', async () => {
    const { store, user, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    await store.setChecked('i1', true)
    const [entry] = outbox.entries()
    user.value = null
    await Promise.resolve()
    outbox.opened[0]!.options.onSent(entry!, {
      kind: 'update',
      item: item('i1', 'Milch', 'l1', true),
    })

    expect(store.itemsOf('l1')).toEqual([])
  })

  it('ignores events after the user changed', async () => {
    const { store, user, events } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    user.value = BEN
    await Promise.resolve()
    events.emit(changed(later(item('i1', 'Milch'), 9)))
    events.emit(deleted('l1', 'i1', 10))

    expect(store.itemsOf('l1')).toEqual([])
    expect(store.statusOf('l1')).toBe('idle')
  })

  it('forgets deletions when the user changed', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, user, events } = setup(service)
    await store.load('l1')
    events.emit(deleted('l1', 'i1', 3))

    user.value = BEN
    await Promise.resolve()
    await store.load('l1')

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  it('stops listening when the store is disposed', () => {
    const { store, events, outbox } = setup(fakeService())
    expect(events.count('itemChanged')).toBe(1)
    expect(events.count('ready')).toBe(1)

    store.$dispose()

    for (const type of [
      'ready',
      'itemChanged',
      'itemsChanged',
      'itemDeleted',
      'itemsDeleted',
    ] as const) {
      expect(events.count(type)).toBe(0)
    }
    const triggersBefore = outbox.triggers
    events.emit({ type: 'ready' })
    expect(outbox.triggers).toBe(triggersBefore)
  })

  it('ignores a create that answers after the reset', async () => {
    const { store, user, outbox } = setup(fakeService())
    await store.load('l1')

    await store.create('l1', { name: 'Brot' })
    const [entry] = outbox.entries()
    user.value = null
    await Promise.resolve()
    outbox.opened[0]!.options.onSent(entry!, { kind: 'create', item: item('new-1', 'Brot') })

    expect(store.itemsOf('l1')).toEqual([])
    expect(store.statusOf('l1')).toBe('idle')
  })
})

describe('items store: outbox lifecycle', () => {
  it('opens an outbox with a signed-in user, reads it and triggers once', async () => {
    const outbox = createFakeOutbox()
    outbox.fromOtherTab({
      kind: 'create',
      listId: 'l1',
      item: { id: 'i-old', name: 'Kaffee', clock: formatHLC(NOW, 0, 'other') },
    })
    const { store } = setup(fakeService(), ANNA, fakeStorage(), outbox)
    await store.load('l1')

    expect(outbox.opened).toHaveLength(1)
    expect(outbox.opened[0]?.stopped).toBe(false)
    expect(outbox.opened[0]?.options.userId()).toBe(ANNA)
    expect(outbox.triggers).toBe(1)
    expect(names(store.itemsOf('l1'))).toEqual(['Kaffee'])
  })

  it('does not open an outbox without a signed-in user', () => {
    const { outbox } = setup(fakeService(), null)

    expect(outbox.opened).toEqual([])
    expect(outbox.triggers).toBe(0)
  })

  it('triggers the outbox on every ready', () => {
    const { events, outbox } = setup(fakeService(), ANNA)
    expect(outbox.triggers).toBe(1)

    events.emit({ type: 'ready' })
    expect(outbox.triggers).toBe(2)

    events.emit({ type: 'ready' })
    expect(outbox.triggers).toBe(3)
  })

  it('ignores ready when nobody is signed in', () => {
    const { events, outbox } = setup(fakeService(), null)

    events.emit({ type: 'ready' })

    expect(outbox.triggers).toBe(0)
  })

  it('stops the old outbox and opens a new one when the user changes', async () => {
    const { user, outbox } = setup(fakeService(), ANNA)

    user.value = BEN
    await flushPromises()

    expect(outbox.opened).toHaveLength(2)
    expect(outbox.opened[0]?.stopped).toBe(true)
    expect(outbox.opened[0]?.options.userId()).toBeNull()
    expect(outbox.opened[1]?.stopped).toBe(false)
    expect(outbox.opened[1]?.options.userId()).toBe(BEN)
    expect(outbox.triggers).toBe(2)
  })

  it('stops the outbox when the store is disposed', () => {
    const { store, outbox } = setup(fakeService())

    store.$dispose()

    expect(outbox.opened[0]?.stopped).toBe(true)
  })

  it('ignores answers and rejections of an old outbox after a user switch', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, user, outbox } = setup(service, ANNA)
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))
    await store.load('l1')
    await store.create('l1', { name: 'Brot' })
    const [entry] = outbox.entries()

    user.value = BEN
    await flushPromises()
    await store.load('l1')

    outbox.opened[0]!.options.onSent(entry!, { kind: 'create', item: item('new-1', 'Brot') })
    outbox.opened[0]!.options.onRejected(entry!, new ApiError('FORBIDDEN', 403))

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
    expect(rejections).toEqual([])
  })

  it('drops pending changes of the previous user on logout and user switch', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, user } = setup(service, ANNA)
    await store.load('l1')
    await store.create('l1', { name: 'Brot' })
    await store.setChecked('i1', true)
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])

    user.value = BEN
    await flushPromises()
    await store.load('l1')

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
    expect(store.byId('i1')?.checked).toBe(false)
  })
})

describe('items store: create', () => {
  it('returns the ID of the new item, or null without a signed-in user', async () => {
    const { store } = setup(fakeService())
    await store.load('l1')
    const id = await store.create('l1', { name: 'Brot' })
    expect(store.byId(id!)?.name).toBe('Brot')

    setActivePinia(createPinia())
    const signedOut = setup(fakeService(), null).store
    expect(await signedOut.create('l1', { name: 'Brot' })).toBeNull()
  })

  it('enqueues with client ID and clock, shows at once and replaces with the answer', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    await store.create('l1', { name: 'Brot', quantity: 1, unit: 'pack' })

    expect(outbox.changes()).toEqual([
      {
        kind: 'create',
        listId: 'l1',
        item: {
          id: 'new-1',
          name: 'Brot',
          quantity: 1,
          unit: 'pack',
          sortKey: 'a1',
          clock: formatHLC(NOW, 0, 'tab'),
        },
      },
    ])
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
    expect(store.byId('new-1')).toMatchObject({
      id: 'new-1',
      name: 'Brot',
      quantity: 1,
      unit: 'pack',
      createdBy: ANNA,
      serverSeq: 0,
    })

    outbox.answer({
      kind: 'create',
      item: {
        ...item('new-1', 'Brot'),
        quantity: 1,
        unit: 'pack',
        createdAt: CREATED_LATER,
        serverSeq: 2,
      },
    })
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
    expect(store.byId('new-1')?.serverSeq).toBe(2)
  })

  it('does not list an item twice when the event arrives before the answer', async () => {
    const { store, events, outbox } = setup(fakeService())
    await store.load('l1')

    await store.create('l1', { name: 'Milch' })
    const created = later(item('new-1', 'Milch'), 2)
    events.emit(changed(created))
    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])

    outbox.answer({ kind: 'create', item: created })
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  it('puts a created item where the key of the answer says', async () => {
    const service = fakeService([
      item('i1', 'Milch'),
      { ...item('i3', 'Eier'), sortKey: 'a2', createdAt: '2026-01-01T09:00:00Z' },
    ])
    const { store, outbox } = setup(service)
    await store.load('l1')

    await store.create('l1', { name: 'Brot' })
    outbox.answer({
      kind: 'create',
      item: { ...item('new-1', 'Brot'), sortKey: 'a1', serverSeq: 2 },
    })
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot', 'Eier'])
  })

  it('appends a created item after every key, checked items counted', async () => {
    const service = fakeService([
      item('i1', 'Milch'),
      { ...item('i2', 'Eier', 'l1', true), sortKey: 'a5' },
    ])
    const { store, outbox } = setup(service)
    await store.load('l1')

    await store.create('l1', { name: 'Brot' })

    expect(outbox.changes()).toMatchObject([{ kind: 'create', item: { sortKey: 'a6' } }])
    expect(names(store.openItems('l1'))).toEqual(['Milch', 'Brot'])
  })

  it('appends after an item that a held removal hides, so an undo keeps keys apart', async () => {
    const service = fakeService([
      { ...item('i1', 'Milch'), sortKey: 'a0' },
      { ...item('i2', 'Eier'), sortKey: 'a5' },
    ])
    const { store, outbox } = setup(service)
    await store.load('l1')

    // Eier is hidden while the undo toast runs, but the server still has it.
    const removal = store.startRemovingItem('i2')
    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
    await store.create('l1', { name: 'Brot' })
    removal?.undo()

    const create = outbox.changes().find((change) => change.kind === 'create')
    expect(create).toMatchObject({ kind: 'create', item: { sortKey: 'a6' } })
  })

  it('sends no key and warns when the end key is outside the accepted range', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { store, outbox } = setup(fakeService([{ ...item('i1', 'Milch'), sortKey: 'dzzzz' }]))
    await store.load('l1')

    await store.create('l1', { name: 'Brot' })

    const [change] = outbox.changes()
    expect(change?.kind === 'create' && 'sortKey' in change.item).toBe(false)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('gives quick creates one after the other ascending keys', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    // Not awaited one by one: the second starts before the first is stored.
    await Promise.all([store.create('l1', { name: 'Brot' }), store.create('l1', { name: 'Käse' })])

    expect(outbox.changes()).toMatchObject([
      { kind: 'create', item: { name: 'Brot', sortKey: 'a1' } },
      { kind: 'create', item: { name: 'Käse', sortKey: 'a2' } },
    ])
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot', 'Käse'])
  })

  it('sends no key for a list the store does not hold, and shows it last', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch'), item('i2', 'Eier')]))

    await store.create('l1', { name: 'Brot' })
    await store.load('l1')

    const [change] = outbox.changes()
    expect(change?.kind === 'create' && 'sortKey' in change.item).toBe(false)
    // The placeholder sorts after every real key until the server answers.
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Eier', 'Brot'])
  })

  it('shows a created item only in lists the store holds', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch')]))

    await store.create('l1', { name: 'Brot' })

    expect(outbox.changes()).toHaveLength(1)
    expect(store.itemsOf('l1')).toEqual([])
    expect(store.statusOf('l1')).toBe('idle')

    await store.load('l1')
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
  })

  it('neither loses nor tombstones a pending create when the list reloads', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, outbox } = setup(service)
    await store.load('l1')

    await store.create('l1', { name: 'Brot' })
    await store.load('l1')

    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])

    outbox.answer({
      kind: 'create',
      item: { ...item('new-1', 'Brot'), createdAt: CREATED_LATER, serverSeq: 2 },
    })
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
    expect(store.byId('new-1')?.serverSeq).toBe(2)
  })
})

describe('items store: update', () => {
  it('shows the change at once, enqueues with a clock and takes the answer', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch'), item('i2', 'Brot')]))
    await store.load('l1')

    await store.update('i2', { name: 'Vollkornbrot', quantity: 2 })

    expect(outbox.changes()).toEqual([
      {
        kind: 'update',
        itemId: 'i2',
        change: { name: 'Vollkornbrot', quantity: 2, clock: formatHLC(NOW, 0, 'tab') },
      },
    ])
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Vollkornbrot'])
    expect(store.byId('i2')?.quantity).toBe(2)

    outbox.answer({
      kind: 'update',
      item: later(item('i2', 'Vollkornbrot'), 2, { quantity: 2 }),
    })
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Vollkornbrot'])
    expect(store.byId('i2')).toMatchObject({ name: 'Vollkornbrot', quantity: 2, serverSeq: 2 })
  })
})

describe('items store: setChecked', () => {
  it('checks at once with user and time, then takes who and when from the answer', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    await store.setChecked('i1', true)

    expect(outbox.changes()).toEqual([
      {
        kind: 'update',
        itemId: 'i1',
        change: { checked: true, clock: formatHLC(NOW, 0, 'tab') },
      },
    ])
    expect(store.byId('i1')?.checked).toBe(true)
    expect(store.byId('i1')?.checkedBy).toBe(ANNA)
    expect(store.byId('i1')?.checkedAt).not.toBeNull()
    expect(names(store.checkedItems('l1'))).toEqual(['Milch'])

    outbox.answer({
      kind: 'update',
      item: later(item('i1', 'Milch', 'l1', true), 2, { checkedBy: ANNA, checkedAt: CHECKED_AT }),
    })
    await flushPromises()

    expect(store.byId('i1')).toMatchObject({
      checked: true,
      checkedBy: ANNA,
      checkedAt: CHECKED_AT,
      serverSeq: 2,
    })
  })

  it('unchecks at once and clears who and when', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch', 'l1', true)]))
    await store.load('l1')

    await store.setChecked('i1', false)

    expect(store.byId('i1')).toMatchObject({ checked: false, checkedBy: null, checkedAt: null })
    expect(names(store.openItems('l1'))).toEqual(['Milch'])

    outbox.answer({ kind: 'update', item: later(item('i1', 'Milch'), 2) })
    await flushPromises()
    expect(store.byId('i1')?.checked).toBe(false)
  })

  it('lets the last tap win while both are pending and as answers arrive', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    await store.setChecked('i1', true)
    await store.setChecked('i1', false)
    expect(store.byId('i1')?.checked).toBe(false)

    // The first answer comes back while the second tap is still pending:
    // the second tap stays on top.
    outbox.answer({ kind: 'update', item: later(item('i1', 'Milch', 'l1', true), 2) })
    await flushPromises()
    expect(store.byId('i1')?.checked).toBe(false)

    outbox.answer({ kind: 'update', item: later(item('i1', 'Milch'), 3) })
    await flushPromises()
    expect(store.byId('i1')?.checked).toBe(false)
    expect(store.byId('i1')?.serverSeq).toBe(3)
  })

  it('still enqueues the change for an item it does not know', async () => {
    const { store, outbox } = setup(fakeService())

    await store.setChecked('unknown', true)

    expect(outbox.changes()).toEqual([
      {
        kind: 'update',
        itemId: 'unknown',
        change: { checked: true, clock: formatHLC(NOW, 0, 'tab') },
      },
    ])
  })
})

describe('items store: remove', () => {
  it('hides the item from its list at once and tombstones it on answer', async () => {
    const { store, events, outbox } = setup(
      fakeService([item('i1', 'Milch'), item('i2', 'Brot'), item('i3', 'Nägel', 'l2')]),
    )
    await store.load('l1')
    await store.load('l2')

    await store.startRemovingItem('i1')?.commit()

    expect(outbox.changes()).toEqual([{ kind: 'remove', itemId: 'i1' }])
    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
    expect(names(store.itemsOf('l2'))).toEqual(['Nägel'])
    expect(store.byId('i1')).toBeUndefined()

    outbox.answer({ kind: 'remove' })
    await flushPromises()
    events.emit(changed(later(item('i1', 'Milch'), 9)))

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })
})

describe('items store: load merge', () => {
  it('keeps an item that changed while the list was loading', async () => {
    const service = fakeService()
    const answer = deferred<Item[]>()
    service.list.mockReturnValueOnce(answer.promise)
    const { store, outbox } = setup(service)

    const loading = store.load('l1')
    await store.update('i1', { name: 'Hafermilch' })
    outbox.answer({ kind: 'update', item: later(item('i1', 'Hafermilch'), 3) })
    answer.resolve([item('i1', 'Milch')])
    await loading

    expect(names(store.itemsOf('l1'))).toEqual(['Hafermilch'])
  })

  it('keeps an item that was created while the list was loading', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const answer = deferred<Item[]>()
    service.list.mockReturnValueOnce(answer.promise)
    const { store, outbox } = setup(service)

    const loading = store.load('l1')
    await store.create('l1', { name: 'Brot' })
    outbox.answer({
      kind: 'create',
      item: { ...item('new-1', 'Brot'), createdAt: CREATED_LATER, serverSeq: 2 },
    })
    answer.resolve([item('i1', 'Milch')])
    await loading

    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
  })

  it('drops an item the server no longer has and does not bring it back', async () => {
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Brot')])
    const { store, outbox } = setup(service)
    await store.load('l1')
    service.list.mockResolvedValueOnce([item('i1', 'Milch')])

    await store.load('l1')
    // A late answer to a change of the dropped item must not list it again.
    await store.update('i2', { name: 'Brot' })
    outbox.answer({ kind: 'update', item: later(item('i2', 'Brot'), 5) })
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  it('does not put back an item deleted while the list was loading', async () => {
    const service = fakeService()
    const answer = deferred<Item[]>()
    service.list.mockReturnValueOnce(answer.promise)
    const { store, outbox } = setup(service)

    const loading = store.load('l1')
    outbox.fromOtherTab({ kind: 'remove', itemId: 'i1' })
    outbox.answer({ kind: 'remove' })
    answer.resolve([item('i1', 'Milch'), item('i2', 'Brot')])
    await loading

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })

  it('ignores the answer of a load that started before the one already applied', async () => {
    const service = fakeService()
    const first = deferred<Item[]>()
    const second = deferred<Item[]>()
    service.list.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise)
    const { store } = setup(service)

    const loadingFirst = store.load('l1')
    const loadingSecond = store.load('l1')
    second.resolve([item('i1', 'Milch')])
    await loadingSecond
    first.resolve([item('i1', 'Milch'), item('i2', 'Brot')])
    await loadingFirst

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  it.each<['load' | 'loadGroup']>([['load'], ['loadGroup']])(
    'takes the answer of an older %s after a newer load failed',
    async (older) => {
      const service = fakeService()
      const list = deferred<Item[]>()
      const household = deferred<GroupItemList>()
      if (older === 'load') service.list.mockReturnValueOnce(list.promise)
      service.listGroup.mockReturnValueOnce(household.promise)
      service.list.mockRejectedValueOnce(new ApiError('NETWORK'))
      const { store } = setup(service)

      const loadingFirst = older === 'load' ? store.load('l1') : store.loadGroup('g1')
      await store.load('l1')
      expect(store.errorCodeOf('l1')).toBe('NETWORK')
      list.resolve([item('i1', 'Milch')])
      household.resolve({ listIds: ['l1'], items: [item('i1', 'Milch')] })
      await loadingFirst

      expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
      expect(store.knows('l1')).toBe(true)
      expect(store.statusOf('l1')).toBe('ready')
      expect(store.errorCodeOf('l1')).toBeNull()
    },
  )

  // For the items of a deleted list the server answers ITEM_NOT_FOUND.
  it('ignores the answer of a load after a newer one found the list gone', async () => {
    const service = fakeService()
    const first = deferred<Item[]>()
    service.list.mockReturnValueOnce(first.promise)
    service.list.mockRejectedValueOnce(new ApiError('ITEM_NOT_FOUND', 404))
    const { store } = setup(service)

    const loadingFirst = store.load('l1')
    await store.load('l1')
    first.resolve([item('i1', 'Milch')])
    await loadingFirst

    expect(store.itemsOf('l1')).toEqual([])
    expect(store.statusOf('l1')).toBe('error')
    expect(store.errorCodeOf('l1')).toBe('ITEM_NOT_FOUND')
  })

  it('ignores a failing load that started before the one already applied', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const first = deferred<Item[]>()
    service.list.mockReturnValueOnce(first.promise)
    const { store } = setup(service)

    const loadingFirst = store.load('l1')
    await store.load('l1')
    first.reject(new ApiError('NETWORK'))
    await loadingFirst

    expect(store.statusOf('l1')).toBe('ready')
    expect(store.errorCodeOf('l1')).toBeNull()
  })

  it('stays ready while a loaded list reloads', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store } = setup(service)
    await store.load('l1')
    const answer = deferred<Item[]>()
    service.list.mockReturnValueOnce(answer.promise)

    const reloading = store.load('l1')

    expect(store.statusOf('l1')).toBe('ready')
    answer.resolve([item('i1', 'Milch'), item('i2', 'Brot')])
    await reloading
    expect(store.statusOf('l1')).toBe('ready')
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
  })

  it('shows loading while a list loads for the first time', async () => {
    const service = fakeService()
    service.list.mockReturnValueOnce(new Promise(() => undefined))
    const { store } = setup(service)

    void store.load('l1')

    expect(store.statusOf('l1')).toBe('loading')
  })

  it('keeps a newer item from an answer over the older one of a reload', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, outbox } = setup(service)
    await store.load('l1')

    await store.update('i1', { name: 'Hafermilch' })
    service.list.mockResolvedValueOnce([later(item('i1', 'Milch'), 3, { name: 'Sojamilch' })])
    await store.load('l1')
    outbox.answer({ kind: 'update', item: later(item('i1', 'Milch'), 2, { name: 'Hafermilch' }) })
    await flushPromises()

    expect(store.byId('i1')?.name).toBe('Sojamilch')
  })

  it('does not bring back an item after remove when an older reload arrives', async () => {
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Brot')])
    const { store, outbox } = setup(service)
    await store.load('l1')
    const answer = deferred<Item[]>()
    service.list.mockReturnValueOnce(answer.promise)

    const reloading = store.load('l1')
    await store.startRemovingItem('i1')?.commit()
    outbox.answer({ kind: 'remove' })
    answer.resolve([item('i1', 'Milch'), item('i2', 'Brot')])
    await reloading

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })
})

describe('items store: checking while the server changes', () => {
  it('keeps the own check while it is pending and takes the other fields of a reload', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, outbox } = setup(service)
    await store.load('l1')

    await store.setChecked('i1', true)
    service.list.mockResolvedValueOnce([later(item('i1', 'Milch'), 2, { name: 'Hafermilch' })])
    await store.load('l1')

    expect(store.byId('i1')).toMatchObject({ name: 'Hafermilch', checked: true, checkedBy: ANNA })
    outbox.answer({ kind: 'update', item: later(item('i1', 'Hafermilch', 'l1', true), 3) })
    await flushPromises()
    expect(store.byId('i1')).toMatchObject({ name: 'Hafermilch', checked: true, serverSeq: 3 })
  })

  it('takes the newest state of the server when a pending check is refused', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, outbox } = setup(service)
    await store.load('l1')

    await store.setChecked('i1', true)
    service.list.mockResolvedValueOnce([later(item('i1', 'Milch'), 2, { name: 'Hafermilch' })])
    await store.load('l1')
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await flushPromises()

    expect(store.byId('i1')).toMatchObject({ name: 'Hafermilch', checked: false, checkedBy: null })
  })

  it('silently drops a refused check of an item deleted meanwhile', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch'), item('i2', 'Brot')]))
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))
    await store.load('l1')

    await store.setChecked('i1', true)
    outbox.reject(new ApiError('ITEM_NOT_FOUND', 404))
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
    expect(rejections).toEqual([])
  })

  it('does not bring back an item that turned out to be deleted when it is reloaded late', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, outbox } = setup(service)
    await store.load('l1')
    const answer = deferred<Item[]>()
    service.list.mockReturnValueOnce(answer.promise)

    const reloading = store.load('l1')
    await store.setChecked('i1', true)
    outbox.reject(new ApiError('ITEM_NOT_FOUND', 404))
    answer.resolve([item('i1', 'Milch')])
    await reloading

    expect(store.itemsOf('l1')).toEqual([])
  })
})

describe('items store: live events', () => {
  it('adds an item another member created, in the order of the server', async () => {
    const service = fakeService([
      item('i1', 'Milch'),
      { ...item('i3', 'Eier'), createdAt: '2026-01-01T12:00:00Z' },
    ])
    const { store, events } = setup(service)
    await store.load('l1')

    events.emit(changed({ ...item('i2', 'Brot'), createdAt: '2026-01-01T11:00:00Z', serverSeq: 5 }))

    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot', 'Eier'])
  })

  it('ignores events for a list that is not loaded', () => {
    const { store, events } = setup(fakeService())

    events.emit(changed(item('i1', 'Milch', 'l9')))

    expect(store.itemsOf('l9')).toEqual([])
    expect(store.statusOf('l9')).toBe('idle')
  })

  it('applies a change with a greater serverSeq', async () => {
    const { store, events } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    events.emit(changed(later(item('i1', 'Milch'), 2, { name: 'Hafermilch', quantity: 2 })))

    expect(store.byId('i1')).toMatchObject({ name: 'Hafermilch', quantity: 2, serverSeq: 2 })
  })

  it('ignores a change with an equal or lower serverSeq', async () => {
    const { store, events } = setup(fakeService([later(item('i1', 'Milch'), 4)]))
    await store.load('l1')

    events.emit(changed(later(item('i1', 'Milch'), 4, { name: 'Same' })))
    events.emit(changed(later(item('i1', 'Milch'), 3, { name: 'Older' })))

    expect(store.byId('i1')?.name).toBe('Milch')
  })

  it('removes an item on itemDeleted', async () => {
    const { store, events } = setup(fakeService([item('i1', 'Milch'), item('i2', 'Brot')]))
    await store.load('l1')

    events.emit(deleted('l1', 'i1', 3))

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })

  it('does not bring back a deleted item when a change arrives late', async () => {
    const { store, events } = setup(fakeService([item('i1', 'Milch'), item('i2', 'Brot')]))
    await store.load('l1')

    events.emit(deleted('l1', 'i1', 3))
    events.emit(changed(later(item('i1', 'Milch'), 2, { name: 'Older' })))
    // Deleting wins whatever the numbers say.
    events.emit(changed(later(item('i1', 'Milch'), 9, { name: 'Newer' })))

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })

  it('remembers a deletion of an item it has not seen yet', async () => {
    const service = fakeService()
    const answer = deferred<Item[]>()
    service.list.mockReturnValueOnce(answer.promise)
    const { store, events } = setup(service)

    const loading = store.load('l1')
    events.emit(deleted('l1', 'i1', 3))
    events.emit(changed(later(item('i1', 'Milch'), 2)))
    answer.resolve([item('i1', 'Milch'), item('i2', 'Brot')])
    await loading

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })

  it('ignores a second itemDeleted with the same serverSeq', async () => {
    const { store, events } = setup(fakeService([item('i1', 'Milch'), item('i2', 'Brot')]))
    await store.load('l1')

    events.emit(deleted('l1', 'i1', 3))
    events.emit(deleted('l1', 'i1', 3))

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })

  it('ignores a deletion that is not newer than the item it has', async () => {
    const { store, events } = setup(fakeService([later(item('i1', 'Milch'), 5)]))
    await store.load('l1')

    events.emit(deleted('l1', 'i1', 5))

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  it('removes every item of itemsDeleted', async () => {
    const { store, events } = setup(
      fakeService([item('i1', 'Milch'), item('i2', 'Brot'), item('i3', 'Eier')]),
    )
    await store.load('l1')

    events.emit(bulkDeleted('l1', ['i1', 3], ['i3', 4]))
    events.emit(changed(later(item('i3', 'Eier'), 2)))

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })

  it('keeps the own check while it is pending and takes the other fields of a change', async () => {
    const { store, events, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    await store.setChecked('i1', true)
    events.emit(changed(later(item('i1', 'Milch'), 2, { name: 'Hafermilch', quantity: 2 })))

    expect(store.byId('i1')).toMatchObject({
      name: 'Hafermilch',
      quantity: 2,
      checked: true,
      checkedBy: ANNA,
    })
    outbox.answer({ kind: 'update', item: later(item('i1', 'Hafermilch', 'l1', true), 3) })
    await flushPromises()
    expect(store.byId('i1')).toMatchObject({ name: 'Hafermilch', checked: true, serverSeq: 3 })
  })

  it('lets an event with a greater serverSeq beat the answer', async () => {
    const { store, events, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    await store.setChecked('i1', true)
    // Another member renamed the item after our change was stored, and the
    // event comes before the answer to our request.
    events.emit(changed(later(item('i1', 'Hafermilch', 'l1', true), 5)))
    outbox.answer({ kind: 'update', item: later(item('i1', 'Milch', 'l1', true), 3) })
    await flushPromises()

    expect(store.byId('i1')).toMatchObject({ name: 'Hafermilch', checked: true, serverSeq: 5 })
  })

  it('falls back to the newest server state when a pending check is refused', async () => {
    const { store, events, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    await store.setChecked('i1', true)
    events.emit(changed(later(item('i1', 'Milch'), 2, { name: 'Hafermilch' })))
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await flushPromises()

    expect(store.byId('i1')).toMatchObject({ name: 'Hafermilch', checked: false, checkedBy: null })
  })

  it('does not report a refused check of an item deleted meanwhile by event', async () => {
    const { store, events, outbox } = setup(fakeService([item('i1', 'Milch'), item('i2', 'Brot')]))
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))
    await store.load('l1')

    await store.setChecked('i1', true)
    events.emit(deleted('l1', 'i1', 3))
    outbox.reject(new ApiError('ITEM_NOT_FOUND', 404))
    await flushPromises()

    expect(rejections).toEqual([])
    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })

  it('does not bring back an item that was deleted while its check succeeded', async () => {
    const { store, events, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    await store.setChecked('i1', true)
    events.emit(deleted('l1', 'i1', 4))
    outbox.answer({ kind: 'update', item: later(item('i1', 'Milch', 'l1', true), 3) })
    await flushPromises()

    expect(store.itemsOf('l1')).toEqual([])
  })

  it('keeps a newer change from an event over the answer of update', async () => {
    const { store, events, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    await store.update('i1', { name: 'Hafermilch' })
    events.emit(changed(later(item('i1', 'Milch'), 3, { name: 'Sojamilch' })))
    outbox.answer({ kind: 'update', item: later(item('i1', 'Milch'), 2, { name: 'Hafermilch' }) })
    await flushPromises()

    expect(store.byId('i1')?.name).toBe('Sojamilch')
  })

  it('does not bring back an item after remove when its echo arrives', async () => {
    const { store, events, outbox } = setup(fakeService([item('i1', 'Milch'), item('i2', 'Brot')]))
    await store.load('l1')

    await store.startRemovingItem('i1')?.commit()
    outbox.answer({ kind: 'remove' })
    await flushPromises()
    events.emit(changed(later(item('i1', 'Milch'), 9)))

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })
})

describe('items store: itemsChanged', () => {
  it('takes new and changed items in the order of the list, with their recipe', async () => {
    const { store, events } = setup(
      fakeService([
        { ...item('i1', 'Milch'), sortKey: 'a0' },
        { ...item('i2', 'Mehl'), sortKey: 'a1' },
      ]),
    )
    await store.load('l1')

    events.emit(
      bulkChanged(
        { ...item('i4', 'Eier'), sortKey: 'a3', serverSeq: 7, recipeId: 'r1' },
        { ...item('i3', 'Linsen'), sortKey: 'a2', serverSeq: 6, recipeId: 'r1' },
        later({ ...item('i2', 'Mehl'), sortKey: 'a1' }, 5, { quantity: 700, unit: 'g' }),
      ),
    )

    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Mehl', 'Linsen', 'Eier'])
    expect(store.byId('i2')).toMatchObject({ quantity: 700, unit: 'g', serverSeq: 5 })
    expect(store.byId('i2')?.recipeId).toBeUndefined()
    expect(store.byId('i3')?.recipeId).toBe('r1')
  })

  it('writes the list to the device once', async () => {
    const storage = fakeStorage()
    const { store, events } = setup(fakeService([item('i1', 'Milch')]), ANNA, storage)
    await store.load('l1')
    await flushPromises()
    storage.writeItems.mockClear()

    events.emit(
      bulkChanged(
        { ...item('i2', 'Linsen'), sortKey: 'a1', serverSeq: 5 },
        { ...item('i3', 'Eier'), sortKey: 'a2', serverSeq: 6 },
      ),
    )
    await flushPromises()

    expect(storage.writeItems).toHaveBeenCalledOnce()
    expect(names(storage.items.l1 ?? [])).toEqual(['Milch', 'Linsen', 'Eier'])
  })

  // The same items, once as one itemChanged each and once in a single
  // itemsChanged, must leave the same state behind.
  it('does the same as one itemChanged per item', async () => {
    const batch = [
      // New, and new in a list that is not loaded.
      { ...item('new', 'Linsen'), sortKey: 'a7', serverSeq: 20 },
      { ...item('far', 'Nägel', 'l9'), serverSeq: 21 },
      // Newer, equal and older than what the store holds.
      later(item('newer', 'Milch'), 22, { name: 'Hafermilch' }),
      later(item('equal', 'Brot'), 10, { name: 'Same' }),
      later(item('older', 'Eier'), 9, { name: 'Older' }),
      // Deleted before, and moved to a list that is not loaded.
      later(item('gone', 'Salz'), 23),
      later(item('moved', 'Öl', 'l9'), 24),
      // Changed here, and created here: both still in the outbox.
      later(item('pending', 'Mehl'), 25, { quantity: 700, name: 'Dinkelmehl' }),
      { ...item('new-1', 'Zucker'), sortKey: 'a8', serverSeq: 26 },
    ]

    async function run(messages: ServerMessage[]) {
      setActivePinia(createPinia())
      const service = fakeService(
        ['newer', 'equal', 'older', 'gone', 'moved', 'pending'].map((id) =>
          later(item(id, `old ${id}`), 10),
        ),
      )
      const storage = fakeStorage()
      const { store, events, outbox } = setup(service, ANNA, storage)
      await store.load('l1')
      events.emit(deleted('l1', 'gone', 11))
      await store.setChecked('pending', true)
      await store.create('l1', { name: 'Zucker' })

      messages.forEach((message) => events.emit(message))
      await flushPromises()
      const before = {
        l1: store.itemsOf('l1'),
        l9: store.itemsOf('l9'),
        l9Status: store.statusOf('l9'),
        pending: store.pendingCount,
        // A copy: the load below writes the list again.
        stored: JSON.parse(JSON.stringify(storage.items)) as typeof storage.items,
        outbox: outbox.entries().map((entry) => entry.change),
        deleted: batch.map((i) => store.isDeleted(i.id)),
      }
      // An answer of the old list from before the move must not bring the
      // item back: the store remembers where it went.
      await store.load('l1')
      return JSON.parse(JSON.stringify({ before, reloaded: store.itemsOf('l1') })) as {
        before: { l1: Item[]; l9: Item[]; l9Status: string }
        reloaded: Item[]
      }
    }

    // Pending changes carry the time they were made.
    vi.useFakeTimers({ now: NOW, toFake: ['Date'] })
    onTestFinished(() => void vi.useRealTimers())
    const single = await run(batch.map(changed))
    const bulk = await run([bulkChanged(...batch)])

    expect(bulk).toEqual(single)
    // And that state is the right one, not twice the same mistake.
    const shown = new Map(bulk.before.l1.map((i) => [i.id, i]))
    expect([...shown.keys()].sort()).toEqual(
      ['equal', 'new', 'new-1', 'newer', 'older', 'pending'].sort(),
    )
    expect(shown.get('newer')?.name).toBe('Hafermilch')
    expect(shown.get('equal')?.name).toBe('old equal')
    expect(shown.get('older')?.name).toBe('old older')
    expect(shown.get('pending')).toMatchObject({ name: 'Dinkelmehl', quantity: 700, checked: true })
    expect(bulk.before).toMatchObject({ l9: [], l9Status: 'idle' })
    expect(bulk.reloaded.map((i) => i.id)).not.toContain('moved')
  })
})

describe('items store: other tabs and reload', () => {
  it('shows pending changes made in another tab and drops them when that tab sends', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    const added = outbox.fromOtherTab({
      kind: 'create',
      listId: 'l1',
      item: { id: 'i2', name: 'Brot', clock: formatHLC(NOW, 0, 'other') },
    })
    const edited = outbox.fromOtherTab({
      kind: 'update',
      itemId: 'i1',
      change: { name: 'Hafermilch', clock: formatHLC(NOW, 1, 'other') },
    })
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(
      ['Milch', 'Brot'].map((n) => (n === 'Milch' ? 'Hafermilch' : n)),
    )

    outbox.leaveFromOtherTab(edited.seq)
    outbox.leaveFromOtherTab(added.seq)
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  it('does not bring back an answered entry from a stale outbox read', async () => {
    const fake = createFakeOutbox()
    const slowRead = deferred<OutboxEntry[]>()
    const afterAnswerRead = deferred<OutboxEntry[]>()
    let reads = 0
    const user = ref<string | null>(ANNA)
    const store = defineItemsStore(
      fakeService([item('i1', 'Milch')]),
      () => user.value,
      createFakeServerEvents(),
      fakeStorage(),
      {
        openOutbox(options) {
          const box = fake.open(options)
          return {
            ...box,
            entries() {
              reads++
              // Read 1: initial refresh at open. Read 2: after enqueue (delayed,
              // still contains seq 1). Read 3: after leave inside answer (still pending).
              if (reads === 2) return slowRead.promise
              if (reads === 3) return afterAnswerRead.promise
              return box.entries()
            },
          }
        },
        clock: createClock('tab', () => NOW),
      },
    )()

    await store.load('l1')
    // Start write; its refresh (read 2) is held back while enqueue finished.
    const writing = store.update('i1', { name: 'Hafermilch' })
    const [entry] = fake.entries()
    expect(entry).toBeDefined()

    // Server answers with another name (LWW won elsewhere); read 3 is still pending.
    fake.answer({ kind: 'update', item: later(item('i1', 'Sojamilch'), 2) })
    // Now stale read 2 resolves with the already-settled entry!
    slowRead.resolve([entry!])
    await flushPromises()

    expect(store.byId('i1')?.name).toBe('Sojamilch')

    afterAnswerRead.resolve([])
    await writing
    expect(store.byId('i1')?.name).toBe('Sojamilch')
  })

  it('shows entries left in the outbox before open over stored items on reload', async () => {
    const outbox = createFakeOutbox()
    outbox.fromOtherTab({
      kind: 'update',
      itemId: 'i1',
      change: { checked: true, clock: formatHLC(NOW, 0, 'prev') },
    })
    outbox.fromOtherTab({
      kind: 'create',
      listId: 'l1',
      item: { id: 'i-offline', name: 'Kaffee', clock: formatHLC(NOW, 1, 'prev') },
    })
    const service = fakeService()
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const storage = fakeStorage({ l1: [item('i1', 'Milch')] })
    const { store } = setup(service, ANNA, storage, outbox)

    await store.load('l1')

    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Kaffee'])
    expect(store.byId('i1')?.checked).toBe(true)
  })
})

describe('items store: a pending recipe batch', () => {
  const SEEN = formatHLC(NOW - 1000, 0, 'server')
  const BATCH = formatHLC(NOW, 0, 'other')
  const stored = (base: Item, clock = SEEN): Item => ({
    ...base,
    clocks: { name: SEEN, quantity: clock, unit: clock, note: SEEN, checked: SEEN },
  })
  const flour = stored({ ...item('flour', 'Mehl'), quantity: 500, unit: 'g' })
  const batch: OutboxChange = {
    kind: 'addBatch',
    listId: 'l1',
    recipeTitle: 'Lasagne',
    batch: {
      recipeId: 'r1',
      clock: BATCH,
      creates: [{ id: 'eggs', name: 'Eier', sortKey: 'a1' }],
      updates: [
        {
          itemId: 'flour',
          quantity: 700,
          unit: 'g',
          fallback: { id: 'more-flour', name: 'Mehl', quantity: 200, unit: 'g', sortKey: 'a2' },
        },
      ],
    },
  }
  const rows = (items: Item[]) => items.map((i) => `${i.id} ${i.quantity}`)

  // Another tab adds the batch, so the store only has to show it.
  async function withBatch(server: Item) {
    const all = setup(fakeService([server]))
    await all.store.load('l1')
    all.outbox.fromOtherTab(batch)
    await flushPromises()
    return all
  }

  it('shows the raised and the new items as not sent', async () => {
    const { store } = await withBatch(flour)

    expect(rows(store.itemsOf('l1'))).toEqual(['flour 700', 'eggs null'])
    expect(store.pendingCount).toBe(1)
    expect(['flour', 'eggs', 'more-flour'].map((id) => store.isPending(id))).toEqual([
      true,
      true,
      false,
    ])
  })

  it('keeps the raised item when the user checks it, and not a second one', async () => {
    const { store } = await withBatch(flour)

    await store.setChecked('flour', true)

    expect(rows(store.openItems('l1'))).toEqual(['eggs null'])
    expect(rows(store.checkedItems('l1'))).toEqual(['flour 700'])
  })

  it('shows the fallback once someone else checks or deletes the item', async () => {
    const { store, events } = await withBatch(flour)

    events.emit(changed(later(flour, 5, { checked: true })))
    expect(rows(store.openItems('l1'))).toEqual(['eggs null', 'more-flour 200'])
    events.emit(deleted('l1', 'flour', 6))
    expect(rows(store.itemsOf('l1'))).toEqual(['eggs null', 'more-flour 200'])
  })

  it.each<[string, Item, string[]]>([
    ['raised', flour, ['flour 700', 'eggs null']],
    ['replaced', { ...flour, checked: true }, ['flour 500', 'eggs null', 'more-flour 200']],
  ])('shows nothing twice when the event comes first: %s', async (_, server, expected) => {
    const { store, events, outbox } = await withBatch(server)
    expect(rows(store.itemsOf('l1'))).toEqual(expected)

    const eggs = { ...item('eggs', 'Eier'), sortKey: 'a1', recipeId: 'r1' }
    const flourNow = server.checked
      ? stored({ ...item('more-flour', 'Mehl'), quantity: 200, unit: 'g', sortKey: 'a2' }, BATCH)
      : later(stored(flour, BATCH), 5, { quantity: 700 })
    events.emit(bulkChanged(eggs, flourNow))
    expect(rows(store.itemsOf('l1'))).toEqual(expected)

    // Someone checks the item before the entry has left the outbox.
    events.emit(changed(later(flourNow, 6, { checked: true })))
    expect(rows(store.itemsOf('l1'))).toEqual(expected)

    outbox.leaveFromOtherTab()
    await flushPromises()
    expect(rows(store.itemsOf('l1'))).toEqual(expected)
  })

  // Both new items are gone, so only their tombstones tell that the server has
  // stored the batch. Without them it would raise the flour it has replaced.
  it('knows a stored batch by its new items, also once they are deleted', async () => {
    const { store, events } = await withBatch({ ...flour, checked: true })
    const eggs = { ...item('eggs', 'Eier'), sortKey: 'a1' }
    const moreFlour = { ...item('more-flour', 'Mehl'), quantity: 200, sortKey: 'a2' }
    events.emit(bulkChanged(eggs, moreFlour))

    events.emit(bulkDeleted('l1', ['eggs', 5], ['more-flour', 6]))
    events.emit(changed(later(flour, 7, { checked: false })))

    expect(rows(store.itemsOf('l1'))).toEqual(['flour 500'])
  })

  // After a reload the outbox is read before the stored items: until those are
  // there, the flour looks unknown, and its fallback must not flash up.
  it.each<[string, Item[] | null, string[]]>([
    ['the stored items are read', [flour], ['flour 700', 'eggs null']],
    ['it is clear that nothing is stored', null, ['eggs null', 'more-flour 200']],
  ])('shows nothing of a batch until %s', async (_, saved, expected) => {
    const outbox = createFakeOutbox()
    outbox.fromOtherTab(batch)
    const service = fakeService()
    service.list.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))
    const reading = deferred<Item[] | null>()
    const storage = fakeStorage()
    storage.readItems.mockReturnValueOnce(reading.promise)
    const { store } = setup(service, ANNA, storage, outbox)

    const loading = store.load('l1')
    await flushPromises()
    expect(store.itemsOf('l1')).toEqual([])
    expect(store.pendingCount).toBe(1)

    reading.resolve(saved)
    await loading
    expect(rows(store.itemsOf('l1'))).toEqual(expected)
  })
})

describe('items store: addBatch', () => {
  const SEEN = formatHLC(NOW - 1000, 0, 'server')
  const LASAGNE = { id: 'r1', title: 'Lasagne' }
  // Real clocks: the one of makeItem is newer than any batch.
  const stored = (id: string, name: string, change: Partial<Item> = {}): Item => ({
    ...item(id, name),
    clocks: { name: SEEN, quantity: SEEN, unit: SEEN, note: SEEN, checked: SEEN },
    ...change,
  })
  const flour = stored('flour', 'Mehl', { quantity: 500, unit: 'g', note: 'Typ 405' })

  const need = (name: string): AddableRow['need'] => ({
    name,
    optional: false,
    quantity: null,
    unit: null,
    rest: null,
    restIsBought: false,
    onlyPinches: false,
  })
  const newRow = (name: string, fields: Partial<NewItemFields> = {}): AddableRow => ({
    need: need(name),
    kind: 'create',
    item: { name, quantity: null, unit: null, note: null, ...fields },
    beside: null,
  })
  const flourRow: AddableRow = {
    need: need('Mehl'),
    kind: 'update',
    itemId: 'flour',
    quantity: 700,
    unit: 'g',
    note: { from: 'Typ 405', to: 'Typ 405 · 200 g für Lasagne' },
    fallback: { name: 'Mehl', quantity: 200, unit: 'g', note: null },
  }
  // The flour stands between two new items, as in the recipe.
  const ROWS = [newRow('Eier', { quantity: 3 }), flourRow, newRow('Salz', { note: '1 Prise' })]
  const show = (items: Item[]) => items.map((i) => `${i.name} ${i.quantity}`)

  function batchIn(outbox: FakeOutbox): AddItemsBatchRequest {
    const [change] = outbox.changes()
    if (change?.kind !== 'addBatch') throw new Error('no batch in the outbox')
    return change.batch
  }

  // What the server stores for the batch of ROWS.
  const answerOf = (batch: AddItemsBatchRequest, serverSeq = 5): Item[] => [
    ...batch.creates.map((c) =>
      stored(c.id, c.name, {
        quantity: c.quantity ?? null,
        sortKey: c.sortKey!,
        recipeId: 'r1',
        serverSeq,
      }),
    ),
    later(flour, serverSeq, { quantity: 700, note: flourRow.note!.to }),
  ]

  it('makes one change of the chosen rows, with keys in the order of the recipe', async () => {
    const { store, outbox } = setup(fakeService([flour]))
    await store.load('l1')

    await store.addBatch('l1', LASAGNE, ROWS)

    expect(outbox.changes()).toEqual([
      {
        kind: 'addBatch',
        listId: 'l1',
        recipeTitle: 'Lasagne',
        batch: {
          recipeId: 'r1',
          clock: formatHLC(NOW, 0, 'tab'),
          creates: [
            { id: 'new-1', name: 'Eier', quantity: 3, unit: null, sortKey: 'a1' },
            {
              id: 'new-2',
              name: 'Salz',
              quantity: null,
              unit: null,
              note: '1 Prise',
              sortKey: 'a3',
            },
          ],
          updates: [
            {
              itemId: 'flour',
              quantity: 700,
              unit: 'g',
              note: { from: 'Typ 405', to: 'Typ 405 · 200 g für Lasagne' },
              fallback: { id: 'new-3', name: 'Mehl', quantity: 200, unit: 'g', sortKey: 'a2' },
            },
          ],
        },
      },
    ])
    expect(show(store.itemsOf('l1'))).toEqual(['Mehl 700', 'Eier 3', 'Salz null'])
    expect(store.byId('flour')?.note).toBe('Typ 405 · 200 g für Lasagne')
    expect(store.byId('new-1')?.recipeId).toBe('r1')
  })

  it('leaves out the note of a raised item that keeps its own', async () => {
    const { store, outbox } = setup(fakeService([flour]))
    await store.load('l1')

    await store.addBatch('l1', LASAGNE, [{ ...flourRow, note: null }])

    expect(batchIn(outbox).updates[0]).not.toHaveProperty('note')
    expect(store.byId('flour')).toMatchObject({ quantity: 700, note: 'Typ 405' })
  })

  it('adds a covered row that was chosen anyway as an item of its own', async () => {
    const { store } = setup(fakeService([flour]))
    await store.load('l1')

    await store.addBatch('l1', LASAGNE, [
      {
        need: need('Mehl'),
        kind: 'covered',
        itemId: 'flour',
        item: { name: 'Mehl', quantity: null, unit: null, note: null },
      },
    ])

    expect(show(store.itemsOf('l1'))).toEqual(['Mehl 500', 'Mehl null'])
  })

  // The sheet keeps its rows in a ref, and IndexedDB cannot clone a proxy.
  it('stores plain data, also from reactive rows', async () => {
    const { store, outbox } = setup(fakeService([flour]))
    await store.load('l1')

    await store.addBatch('l1', reactive({ ...LASAGNE }), reactive([...ROWS]))

    const [change] = outbox.changes()
    expect(structuredClone(change)).toEqual(change)
  })

  it('takes up to 100 rows, and nothing at all for none or more', async () => {
    const many = (count: number) => Array.from({ length: count }, (_, i) => newRow(`Zutat ${i}`))
    const { store, outbox } = setup(fakeService())
    await store.load('l1')

    await store.addBatch('l1', LASAGNE, [])
    await expect(store.addBatch('l1', LASAGNE, many(101))).rejects.toThrow(RangeError)
    expect(outbox.changes()).toEqual([])
    expect(store.pendingCount).toBe(0)

    await store.addBatch('l1', LASAGNE, many(100))
    expect(batchIn(outbox).creates).toHaveLength(100)
    expect(names(store.itemsOf('l1'))).toEqual(many(100).map((row) => row.need.name))
  })

  it('continues the keys and takes a new clock for the next recipe', async () => {
    const { store, outbox } = setup(fakeService())
    await store.load('l1')

    await store.addBatch('l1', LASAGNE, [newRow('Eier'), newRow('Salz')])
    await store.addBatch('l1', { id: 'r2', title: 'Pizza' }, [newRow('Hefe')])

    expect(names(store.itemsOf('l1'))).toEqual(['Eier', 'Salz', 'Hefe'])
    const clocks = outbox.changes().map((c) => (c.kind === 'addBatch' ? c.batch.clock : null))
    expect(new Set(clocks).size).toBe(2)
  })

  // The server appends the creates first, then the fallbacks. IDs made in the
  // same millisecond are in random order.
  it('sends no keys for a list it does not hold, but IDs in the order of the server', async () => {
    const ids = ['c', 'a', 'b']
    const { store, outbox } = setup(fakeService(), ANNA, undefined, undefined, () => ids.shift()!)

    await store.addBatch('l1', LASAGNE, ROWS)

    const { creates, updates } = batchIn(outbox)
    expect(creates).toMatchObject([
      { id: 'a', name: 'Eier' },
      { id: 'b', name: 'Salz' },
    ])
    expect(updates[0]?.fallback).toMatchObject({ id: 'c', name: 'Mehl' })
    for (const added of [...creates, updates[0]!.fallback]) {
      expect(added).not.toHaveProperty('sortKey')
    }

    // The flour is not there, so all three show as new once the list is loaded.
    await store.load('l1')
    expect(names(store.itemsOf('l1'))).toEqual(['Eier', 'Salz', 'Mehl'])
  })

  // The server refuses the whole batch for one bad key, so one key past the
  // end takes the others with it. After "dzzzy" there is room for one key.
  it('sends the last key there is with a single row', async () => {
    const { store, outbox } = setup(fakeService([{ ...flour, sortKey: 'dzzzy' }]))
    await store.load('l1')

    await store.addBatch('l1', LASAGNE, [newRow('Eier')])

    expect(batchIn(outbox).creates).toMatchObject([{ name: 'Eier', sortKey: 'dzzzz' }])
  })

  it('sends no key at all when the keys run out within the batch', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { store, outbox } = setup(fakeService([{ ...flour, sortKey: 'dzzzy' }]))
    await store.load('l1')

    await store.addBatch('l1', LASAGNE, ROWS)

    const { creates, updates } = batchIn(outbox)
    const added = [...creates, ...updates.map((u) => u.fallback)]
    expect(added.map((i) => i.name)).toEqual(['Eier', 'Salz', 'Mehl'])
    for (const i of added) expect(i).not.toHaveProperty('sortKey')
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('counts a batch once while it is being stored into the outbox', async () => {
    const outbox = createFakeOutbox()
    const storing = deferred<void>()
    const open: FakeOutbox['open'] = (options) => {
      const box = outbox.open(options)
      return {
        ...box,
        enqueue: async (change) => {
          await box.enqueue(change)
          await storing.promise
        },
      }
    }
    const { store } = setup(fakeService([flour]), ANNA, fakeStorage(), { ...outbox, open })
    await store.load('l1')

    const writing = store.addBatch('l1', LASAGNE, ROWS)
    expect(store.pendingCount).toBe(1)
    await flushPromises()
    expect(outbox.changes()).toHaveLength(1)
    expect(store.pendingCount).toBe(1)
    expect(show(store.itemsOf('l1'))).toEqual(['Mehl 700', 'Eier 3', 'Salz null'])

    storing.resolve()
    await writing
    expect(store.pendingCount).toBe(1)
  })

  it('takes the answer in one tick and stores the list once', async () => {
    const storage = fakeStorage()
    const { store, outbox } = setup(fakeService([flour]), ANNA, storage)
    await store.load('l1')
    await store.addBatch('l1', LASAGNE, ROWS)
    await flushPromises()
    const writes = storage.writes.length
    const seen: string[][] = []
    const stop = watch(
      () => show(store.itemsOf('l1')),
      (shown) => seen.push(shown),
    )
    onTestFinished(stop)

    outbox.answer({ kind: 'addBatch', items: answerOf(batchIn(outbox)), deleted: [] })
    // At once, not only after the outbox was read again.
    expect(show(store.itemsOf('l1'))).toEqual(['Mehl 700', 'Eier 3', 'Salz null'])
    expect(store.pendingCount).toBe(0)
    expect(['flour', 'new-1', 'new-2'].some((id) => store.isPending(id))).toBe(false)

    await flushPromises()
    for (const shown of seen) expect(shown).toEqual(['Mehl 700', 'Eier 3', 'Salz null'])
    expect(storage.writes).toHaveLength(writes + 1)
    expect(show(storage.items.l1!)).toEqual(['Mehl 700', 'Eier 3', 'Salz null'])
  })

  it('takes over what the answer says is deleted or in another list', async () => {
    const { store, outbox } = setup(fakeService([flour, item('i9', 'Brot', 'l2')]))
    await store.load('l1')
    await store.load('l2')
    await store.addBatch('l1', LASAGNE, ROWS)

    const [eggs, salt] = answerOf(batchIn(outbox))
    outbox.answer({
      kind: 'addBatch',
      items: [{ ...eggs!, listId: 'l2' }],
      deleted: [
        { itemId: salt!.id, serverSeq: 6 },
        { itemId: 'flour', serverSeq: 7 },
      ],
    })
    await flushPromises()

    expect(store.itemsOf('l1')).toEqual([])
    expect(names(store.itemsOf('l2')).sort()).toEqual(['Brot', 'Eier'])
    expect(store.isDeleted('flour')).toBe(true)
    expect(store.isDeleted(salt!.id)).toBe(true)
  })

  it.each([
    ['invalid', new ApiError('INVALID_REQUEST', 400)],
    ['the list is deleted', new ApiError('LIST_NOT_FOUND', 404)],
    ['expired', new ApiError(ERROR_CODE_OUTBOX_EXPIRED)],
  ])('reports a refusal once and rolls everything back: %s', async (_, error) => {
    const { store, outbox } = setup(fakeService([flour]))
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))
    await store.load('l1')
    await store.addBatch('l1', LASAGNE, ROWS)
    const [batch] = outbox.changes()

    outbox.reject(error)
    // Another tab may still list the batch: the new items stay away.
    outbox.fromOtherTab(batch!)
    await flushPromises()

    expect(rejections).toEqual([{ kind: 'addBatch', name: 'Lasagne', code: error.code }])
    expect(show(store.itemsOf('l1'))).toEqual(['Mehl 500'])
    expect(store.byId('flour')?.note).toBe('Typ 405')
    expect(['new-1', 'new-2', 'new-3'].map((id) => store.isDeleted(id))).toEqual([true, true, true])
  })

  it('goes out after a reload as the same request, also if its answer got lost', async () => {
    const service = fakeService([flour])
    // The first try gets no answer, as offline.
    service.addBatch.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
    service.addBatch.mockImplementation((_listId: string, batch: AddItemsBatchRequest) =>
      Promise.resolve({ items: answerOf(batch), deleted: [] }),
    )
    const storage = fakeStorage()
    const outboxStorage = createRamOutboxStorage()
    const locks = fakeLocks()
    const openTab = () => {
      const tab = defineItemsStore(service, () => ANNA, createFakeServerEvents(), storage, {
        openOutbox: (options) =>
          createOutbox({ ...options, storage: outboxStorage, items: service, locks }),
        clock: createClock('tab', () => NOW),
      })(createPinia())
      onTestFinished(() => tab.$dispose())
      return tab
    }

    const before = openTab()
    await before.load('l1')
    await before.addBatch('l1', LASAGNE, ROWS)
    await vi.waitFor(() => expect(service.addBatch).toHaveBeenCalledTimes(1))
    expect(before.pendingCount).toBe(1)
    before.$dispose()

    const after = openTab()
    await after.load('l1')
    await vi.waitFor(() => expect(after.pendingCount).toBe(0))

    expect(service.addBatch).toHaveBeenCalledTimes(2)
    expect(service.addBatch.mock.calls[1]).toEqual(service.addBatch.mock.calls[0])
    expect(show(after.itemsOf('l1'))).toEqual(['Mehl 700', 'Eier 3', 'Salz null'])
    expect(outboxStorage.changes()).toEqual([])
  })
})

describe('items store: HLC', () => {
  const ahead = (minutes: number, counter = 0, node = 'other') =>
    formatHLC(NOW + minutes * 60_000, counter, node)

  const clockOf = (change: OutboxChange): string => {
    if (change.kind === 'create') return change.item.clock!
    if (change.kind === 'update') return change.change.clock!
    throw new Error(`no clock on ${change.kind}`)
  }

  it('issues clocks greater than those seen from load', async () => {
    const futureClock = ahead(4, 3)
    const loaded = item('i1', 'Milch')
    loaded.clocks.name = futureClock
    const { store, outbox } = setup(fakeService([loaded]))
    await store.load('l1')

    await store.update('i1', { name: 'Hafermilch' })

    const written = clockOf(outbox.changes()[0]!)
    expect(written > futureClock).toBe(true)
  })

  it('issues clocks greater than those seen from events, including discarded ones', async () => {
    const fromUnknownList = ahead(2, 1)
    const fromTombstoned = ahead(3, 2)
    const fromOutdatedSeq = ahead(4, 5)
    const { store, events, outbox } = setup(fakeService([later(item('i1', 'Milch'), 5)]))
    await store.load('l1')

    // Discarded: unknown list.
    const unknown = item('i9', 'X', 'l9')
    unknown.clocks.note = fromUnknownList
    events.emit(changed(unknown))

    // Discarded: tombstoned item.
    events.emit(deleted('l1', 'i2', 2))
    const dead = item('i2', 'Y')
    dead.clocks.quantity = fromTombstoned
    events.emit(changed(dead))

    // Discarded: lower serverSeq.
    const stale = later(item('i1', 'Milch'), 3)
    stale.clocks.checked = fromOutdatedSeq
    events.emit(changed(stale))

    await store.setChecked('i1', true)

    const written = clockOf(outbox.changes()[0]!)
    expect(written > fromUnknownList).toBe(true)
    expect(written > fromTombstoned).toBe(true)
    expect(written > fromOutdatedSeq).toBe(true)
  })

  it('issues clocks greater than those seen from device storage', async () => {
    const storedClock = ahead(3, 7)
    const saved = item('i1', 'Milch')
    saved.clocks.unit = storedClock
    const service = fakeService()
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const { store, outbox } = setup(service, ANNA, fakeStorage({ l1: [saved] }))
    await store.load('l1')

    await store.create('l1', { name: 'Brot' })

    expect(clockOf(outbox.changes()[0]!) > storedClock).toBe(true)
  })

  it("issues clocks greater than another tab's outbox entries", async () => {
    const createClock = ahead(2, 1, 'tab2')
    const updateClock = ahead(3, 9, 'tab2')
    const batchClock = ahead(4, 9, 'tab2')
    const { store, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    outbox.fromOtherTab({
      kind: 'create',
      listId: 'l1',
      item: { id: 'i2', name: 'Brot', clock: createClock },
    })
    outbox.fromOtherTab({
      kind: 'update',
      itemId: 'i1',
      change: { name: 'Hafermilch', clock: updateClock },
    })
    await flushPromises()

    await store.update('i1', { quantity: 2 })

    const own = clockOf(outbox.changes()[2]!)
    expect(own > createClock).toBe(true)
    expect(own > updateClock).toBe(true)

    outbox.fromOtherTab({
      kind: 'addBatch',
      listId: 'l1',
      recipeTitle: 'Lasagne',
      batch: { recipeId: 'r1', clock: batchClock, creates: [], updates: [] },
    })
    await flushPromises()

    await store.update('i1', { quantity: 3 })

    expect(clockOf(outbox.changes()[4]!) > batchClock).toBe(true)
  })

  // To a device that runs behind, the right clocks of the others look far
  // ahead. It must take them all the same, or its change loses (#516).
  describe.each([10, 60])('on a device %i minutes behind', (minutes) => {
    // Anna checks the item, at the right time.
    const seen = ahead(minutes, 0, 'anna')
    const plain = item('i1', 'Milch')
    const checked = later(item('i1', 'Milch', 'l1', true), 2)
    checked.clocks = { ...checked.clocks, checked: seen }

    const cases: [source: string, see: () => Promise<ReturnType<typeof setup>>][] = [
      [
        'a load',
        async () => {
          const app = setup(fakeService([checked]))
          await app.store.load('l1')
          return app
        },
      ],
      [
        'an event',
        async () => {
          const app = setup(fakeService([plain]))
          await app.store.load('l1')
          app.events.emit(changed(checked))
          return app
        },
      ],
      [
        'the device storage',
        async () => {
          const service = fakeService()
          service.list.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
          const app = setup(service, ANNA, fakeStorage({ l1: [checked] }))
          await app.store.load('l1')
          return app
        },
      ],
      [
        'the outbox of another tab',
        async () => {
          const app = setup(fakeService([plain]))
          await app.store.load('l1')
          app.outbox.fromOtherTab({
            kind: 'update',
            itemId: 'i1',
            change: { checked: true, clock: seen },
          })
          await flushPromises()
          return app
        },
      ],
    ]

    it.each(cases)('a change is later than what it saw from %s', async (_, see) => {
      const { store, outbox } = await see()
      expect(store.byId('i1')?.checked).toBe(true)

      await store.setChecked('i1', false)

      expect(clockOf(outbox.changes().at(-1)!) > seen).toBe(true)
    })
  })
})

describe('items store: rejections', () => {
  it('rolls back and reports kind, name and code for each rejected action', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch')]))
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))
    await store.load('l1')

    // create
    await store.create('l1', { name: 'Käse' })
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await flushPromises()
    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])

    // update (name)
    await store.update('i1', { name: 'Hafermilch' })
    outbox.reject(new ApiError('ITEM_NAME_INVALID', 400))
    await flushPromises()
    expect(store.byId('i1')?.name).toBe('Milch')

    // update with checked + another field counts as 'update', not 'check'
    await store.update('i1', { name: 'Hafermilch', checked: true })
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await flushPromises()
    expect(store.byId('i1')).toMatchObject({ name: 'Milch', checked: false })

    // check
    await store.setChecked('i1', true)
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await flushPromises()
    expect(store.byId('i1')?.checked).toBe(false)

    // remove
    await store.startRemovingItem('i1')?.commit()
    expect(store.itemsOf('l1')).toEqual([])
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await flushPromises()
    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])

    expect(rejections).toEqual([
      { kind: 'create', name: 'Käse', code: 'FORBIDDEN' },
      { kind: 'update', name: 'Milch', code: 'ITEM_NAME_INVALID' },
      { kind: 'update', name: 'Milch', code: 'FORBIDDEN' },
      { kind: 'check', name: 'Milch', code: 'FORBIDDEN' },
      { kind: 'remove', name: 'Milch', code: 'FORBIDDEN' },
    ])
  })

  it('silently forgets on ITEM_NOT_FOUND and ITEM_ID_TAKEN', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch'), item('i2', 'Brot')]))
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))
    await store.load('l1')

    await store.update('i1', { name: 'Hafermilch' })
    outbox.reject(new ApiError('ITEM_NOT_FOUND', 404))
    await store.create('l1', { name: 'Käse' })
    outbox.reject(new ApiError('ITEM_ID_TAKEN', 409))
    await store.create('l1', { name: 'Eier' })
    outbox.reject(new ApiError('ITEM_NOT_FOUND', 404))
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
    expect(rejections).toEqual([])
  })

  it('hides an expired create and reports OUTBOX_EXPIRED', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch')]))
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))
    await store.load('l1')

    await store.create('l1', { name: 'Käse' })
    outbox.reject(new ApiError(ERROR_CODE_OUTBOX_EXPIRED))
    // Even if another tab still holds a create for the same ID, it stays hidden.
    outbox.fromOtherTab({
      kind: 'create',
      listId: 'l1',
      item: { id: 'new-1', name: 'Käse', clock: formatHLC(NOW, 0, 'other') },
    })
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
    expect(store.isDeleted('new-1')).toBe(true)
    expect(rejections).toEqual([{ kind: 'create', name: 'Käse', code: ERROR_CODE_OUTBOX_EXPIRED }])
  })

  // The server stored the new items, but its answer got lost. Then someone
  // moved the cheese to l2 and deleted l1, so the second try is refused (#494).
  // For a deleted list the server answers a create with ITEM_NOT_FOUND, which
  // is dropped silently, and a batch with LIST_NOT_FOUND.
  describe.each<[string, OutboxChange, string, ItemRejection[]]>([
    [
      'create',
      { kind: 'create', listId: 'l1', item: { id: 'cheese', name: 'Käse', sortKey: 'a1' } },
      'ITEM_NOT_FOUND',
      [],
    ],
    [
      'addBatch',
      {
        kind: 'addBatch',
        listId: 'l1',
        recipeTitle: 'Lasagne',
        batch: {
          recipeId: 'r1',
          clock: formatHLC(NOW, 0, 'tab'),
          creates: [
            { id: 'cheese', name: 'Käse', sortKey: 'a1' },
            { id: 'salt', name: 'Salz', sortKey: 'a2' },
          ],
          updates: [],
        },
      },
      'LIST_NOT_FOUND',
      [{ kind: 'addBatch', name: 'Lasagne', code: 'LIST_NOT_FOUND' }],
    ],
  ])('a refused %s that the server has stored', (_, change, code, reported) => {
    const cheese = later(item('cheese', 'Käse', 'l2'), 5)
    const listGone = new ApiError(code, 404)

    // As after a reload: the change waits in the outbox, nothing is loaded.
    function reloaded(server: Item[] = [cheese], storage = fakeStorage()) {
      const outbox = createFakeOutbox()
      outbox.fromOtherTab(change)
      const service = fakeService(server)
      const all = setup(service, ANNA, storage, outbox)
      const rejections: ItemRejection[] = []
      all.store.onRejected((r) => rejections.push(r))
      return { ...all, service, storage, rejections }
    }

    it('shows the item that a load brings after the refusal', async () => {
      const { store, outbox, storage, rejections } = reloaded()

      outbox.reject(listGone)
      await store.loadGroup('g1')
      await flushPromises()

      expect(names(store.itemsOf('l2'))).toEqual(['Käse'])
      expect(store.isDeleted('cheese')).toBe(false)
      expect(names(storage.items.l2!)).toEqual(['Käse'])
      // Nothing told the store yet that the server has the item.
      expect(rejections).toEqual(reported)
    })

    it('shows the item that the device has stored, offline', async () => {
      const { store, outbox, service } = reloaded([], fakeStorage({ l2: [cheese] }))
      service.list.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))

      outbox.reject(listGone)
      await store.load('l2')

      expect(names(store.itemsOf('l2'))).toEqual(['Käse'])
    })

    it('shows the item that an event brings after the refusal', async () => {
      const { store, outbox, events } = reloaded([])
      await store.load('l2')

      outbox.reject(listGone)
      events.emit(changed(cheese))

      expect(names(store.itemsOf('l2'))).toEqual(['Käse'])
      expect(store.isDeleted('cheese')).toBe(false)
    })

    it('keeps an item it knows from the server and reports nothing', async () => {
      const { store, outbox, storage, rejections } = reloaded()
      await store.load('l2')

      outbox.reject(listGone)
      await flushPromises()

      expect(names(store.itemsOf('l2'))).toEqual(['Käse'])
      expect(store.isDeleted('cheese')).toBe(false)
      expect(names(storage.items.l2!)).toEqual(['Käse'])
      expect(rejections).toEqual([])
    })

    it('knows an item in a list that is not loaded, too', async () => {
      const { store, outbox, events, rejections } = reloaded()
      events.emit(changed(cheese))

      outbox.reject(listGone)
      expect(store.isDeleted('cheese')).toBe(false)
      await store.load('l2')

      expect(names(store.itemsOf('l2'))).toEqual(['Käse'])
      expect(rejections).toEqual([])
    })

    it('reports nothing if the item was stored and is deleted', async () => {
      const { store, outbox, events, rejections } = reloaded()
      await store.load('l2')
      events.emit(deleted('l2', 'cheese', 6))

      outbox.reject(listGone)
      events.emit(changed(later(cheese, 5)))

      expect(store.itemsOf('l2')).toEqual([])
      expect(store.isDeleted('cheese')).toBe(true)
      expect(rejections).toEqual([])
    })

    it('lets a deletion after the refusal win', async () => {
      const { store, outbox, events } = reloaded()
      outbox.reject(listGone)
      await store.load('l2')

      events.emit(deleted('l2', 'cheese', 6))
      events.emit(changed(later(cheese, 5)))

      expect(store.itemsOf('l2')).toEqual([])
      expect(store.isDeleted('cheese')).toBe(true)
    })

    it('keeps the item on its own list if the change only expired', async () => {
      const { store, outbox, rejections } = reloaded([item('cheese', 'Käse')])
      await store.load('l1')

      outbox.reject(new ApiError(ERROR_CODE_OUTBOX_EXPIRED))
      // Another tab may still list the change: what nobody stored stays away.
      outbox.fromOtherTab(change)
      await flushPromises()

      expect(names(store.itemsOf('l1'))).toEqual(['Käse'])
      expect(rejections).toEqual([])
    })
  })

  // ITEM_NOT_FOUND to a change: the item was deleted, or the user is not in the
  // household any more. The server does not tell which (#561).
  describe.each<[string, (store: ReturnType<typeof setup>['store']) => Promise<unknown>]>([
    ['update', (store) => store.update('i1', { name: 'Hafermilch' })],
    ['remove', async (store) => store.startRemovingItem('i1')?.commit()],
  ])('a refused %s of an item that is not found', (_, change) => {
    const milk = item('i1', 'Milch')
    const notFound = new ApiError('ITEM_NOT_FOUND', 404)

    async function waiting() {
      const service = fakeService([milk, item('i2', 'Brot')])
      const storage = fakeStorage()
      const all = setup(service, ANNA, storage)
      const rejections: ItemRejection[] = []
      all.store.onRejected((r) => rejections.push(r))
      await all.store.load('l1')
      await change(all.store)
      return { ...all, service, storage, rejections }
    }

    it.each<['before' | 'after', 'load' | 'loadGroup']>([
      ['before', 'load'],
      ['before', 'loadGroup'],
      ['after', 'load'],
      ['after', 'loadGroup'],
    ])(
      'shows it after a new invitation (refused %s the household went, %s)',
      async (refused, load) => {
        const { store, outbox, storage, rejections } = await waiting()

        if (refused === 'before') outbox.reject(notFound)
        store.forgetList('l1')
        if (refused === 'after') outbox.reject(notFound)
        await (load === 'load' ? store.load('l1') : store.loadGroup('g1'))
        await flushPromises()

        expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
        expect(store.isDeleted('i1')).toBe(false)
        expect(names(storage.items.l1!)).toEqual(['Milch', 'Brot'])
        expect(rejections).toEqual([])
      },
    )

    it('follows its events again after that load', async () => {
      const { store, outbox, events } = await waiting()
      outbox.reject(notFound)
      store.forgetList('l1')
      await store.load('l1')

      events.emit(changed(later(milk, 5, { name: 'Sojamilch' })))
      expect(store.byId('i1')?.name).toBe('Sojamilch')
      events.emit(deleted('l1', 'i1', 6))
      await store.load('l1')

      expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
    })

    it('keeps a deleted item away from what was on its way', async () => {
      const { store, outbox, events, service, storage } = await waiting()
      const answer = deferred<Item[]>()
      service.list.mockReturnValueOnce(answer.promise)
      service.list.mockResolvedValue([item('i2', 'Brot')])
      const newer = later(milk, 5, { name: 'Sojamilch' })

      const loading = store.load('l1')
      outbox.reject(notFound)
      events.emit(changed(newer))
      events.emit(changed(later(newer, 6, { listId: 'l2' })))
      answer.resolve([newer, item('i2', 'Brot')])
      await loading
      await flushPromises()

      expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
      expect(store.isDeleted('i1')).toBe(true)
      expect(names(storage.items.l1!)).toEqual(['Brot'])
    })

    it('does not take it from the device', async () => {
      const { store, outbox, service, storage } = await waiting()
      outbox.reject(notFound)
      store.forgetList('l1')
      await flushPromises()
      storage.items.l1 = [milk]
      service.list.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))

      await store.load('l1')

      expect(store.itemsOf('l1')).toEqual([])
    })

    it('loads once more if someone changed it during the load after the invitation', async () => {
      const { store, outbox, events, service } = await waiting()
      const newer = later(milk, 5, { name: 'Sojamilch' })
      const answer = deferred<Item[]>()
      service.list.mockReturnValueOnce(answer.promise)
      service.list.mockResolvedValue([newer])
      outbox.reject(notFound)
      store.forgetList('l1')

      const loading = store.load('l1')
      events.emit(changed(newer))
      answer.resolve([milk])
      await loading
      await flushPromises()

      expect(names(store.itemsOf('l1'))).toEqual(['Sojamilch'])
    })

    it('shows it when someone moves it back into the list that is open again', async () => {
      const { store, outbox, events, service } = await waiting()
      outbox.reject(notFound)
      store.forgetList('l1')
      // Moved to a list that is not open here, before the new invitation.
      service.list.mockResolvedValueOnce([item('i2', 'Brot')])
      await store.load('l1')
      const back = later(milk, 6)
      service.list.mockResolvedValue([back, item('i2', 'Brot')])

      events.emit(changed(back))
      await flushPromises()

      expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
      expect(store.isDeleted('i1')).toBe(false)
    })

    it('shows it when someone changes it after a refusal that came late', async () => {
      const { store, outbox, events, service } = await waiting()
      store.forgetList('l1')
      await store.load('l1')
      outbox.reject(notFound)
      const newer = later(milk, 5, { name: 'Sojamilch' })
      service.list.mockResolvedValue([newer, item('i2', 'Brot')])

      events.emit(changed(newer))
      await flushPromises()

      expect(names(store.itemsOf('l1'))).toEqual(['Sojamilch', 'Brot'])
    })

    it('tries again with the next event after such a load failed', async () => {
      const { store, outbox, events, service } = await waiting()
      outbox.reject(notFound)
      service.list.mockClear()
      service.list.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))

      events.emit(changed(later(milk, 5)))
      await flushPromises()
      expect(service.list).toHaveBeenCalledOnce()
      expect(store.statusOf('l1')).toBe('error')
      events.emit(changed(later(milk, 6)))
      await flushPromises()

      expect(service.list).toHaveBeenCalledTimes(2)
      expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
    })

    it('loads once for late events of a deleted item, and it stays gone', async () => {
      const { store, outbox, events, service } = await waiting()
      outbox.reject(notFound)
      service.list.mockClear()
      service.list.mockResolvedValue([item('i2', 'Brot')])

      events.emit(changed(later(milk, 5)))
      await flushPromises()

      expect(service.list).toHaveBeenCalledOnce()
      expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
      expect(store.isDeleted('i1')).toBe(true)
    })

    it('shares the loads of many events', async () => {
      const { outbox, events, service } = await waiting()
      outbox.reject(notFound)
      service.list.mockClear()

      for (let seq = 5; seq < 15; seq++) {
        events.emit(changed(later(milk, seq)))
      }
      await flushPromises()

      // One more after the first, which may have asked too early.
      expect(service.list).toHaveBeenCalledTimes(2)
    })

    it.each(['a newer loadGroup was answered', 'the list was forgotten'])(
      'does not wait for a load that no longer counts (%s)',
      async (why) => {
        const { store, outbox, events, service } = await waiting()
        outbox.reject(notFound)
        service.list.mockReturnValueOnce(deferred<Item[]>().promise)
        void store.load('l1')
        if (why === 'the list was forgotten') store.forgetList('l1')
        service.listGroup.mockResolvedValueOnce({ listIds: ['l1'], items: [item('i2', 'Brot')] })
        await store.loadGroup('g1')
        expect(names(store.itemsOf('l1'))).toEqual(['Brot'])

        events.emit(changed(later(milk, 5)))
        await flushPromises()

        expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
      },
    )

    it('loads nothing for an event of a list that is not open', async () => {
      const { store, outbox, events, service } = await waiting()
      outbox.reject(notFound)
      store.forgetList('l1')
      service.list.mockClear()

      events.emit(changed(later(milk, 5)))
      events.emit(changed(later(milk, 6, { listId: 'l2' })))
      await flushPromises()

      expect(service.list).not.toHaveBeenCalled()
    })

    it('shows it when a later change of it, e.g. from another tab, is answered', async () => {
      const { store, outbox } = await waiting()
      outbox.reject(notFound)
      outbox.fromOtherTab({ kind: 'update', itemId: 'i1', change: { name: 'Sojamilch' } })

      outbox.answer({ kind: 'update', item: later(milk, 5, { name: 'Sojamilch' }) })

      expect(store.byId('i1')?.name).toBe('Sojamilch')
    })
  })

  it('reports nothing when the item name is unknown', async () => {
    const { store, outbox } = setup(fakeService())
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))

    await store.update('unknown', { name: 'X' })
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await flushPromises()

    expect(rejections).toEqual([])
  })

  it('stops notifying an unsubscribed listener', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch')]))
    const rejections: ItemRejection[] = []
    const stop = store.onRejected((r) => rejections.push(r))
    await store.load('l1')

    stop()
    await store.setChecked('i1', true)
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await flushPromises()

    expect(rejections).toEqual([])
  })
})

describe('items store: loadGroup', () => {
  it('loads the items of every active list of the household at once', async () => {
    const service = fakeService([
      item('i1', 'Milch'),
      item('i2', 'Brot', 'l1', true),
      item('i3', 'Nägel', 'l2'),
    ])
    const { store } = setup(service)

    await expect(store.loadGroup('g1')).resolves.toEqual(['l1', 'l2'])

    expect(service.listGroup).toHaveBeenCalledWith('g1')
    expect(service.list).not.toHaveBeenCalled()
    expect(store.statusOf('l1')).toBe('ready')
    expect(names(store.openItems('l1'))).toEqual(['Milch'])
    expect(names(store.checkedItems('l1'))).toEqual(['Brot'])
    expect(store.statusOf('l2')).toBe('ready')
    expect(names(store.itemsOf('l2'))).toEqual(['Nägel'])
  })

  it('empties a covered list without items, on the device too', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const storage = fakeStorage({ l1: [item('i1', 'Milch')] })
    const { store } = setup(service, ANNA, storage)
    await store.load('l1')
    service.listGroup.mockResolvedValueOnce({ listIds: ['l1'], items: [] })

    await store.loadGroup('g1')
    await flushPromises()

    expect(store.itemsOf('l1')).toEqual([])
    expect(store.statusOf('l1')).toBe('ready')
    expect(storage.items.l1).toEqual([])
  })

  it('writes every covered list to the device', async () => {
    const storage = fakeStorage()
    const { store } = setup(
      fakeService([item('i1', 'Milch'), item('i2', 'Nägel', 'l2')]),
      ANNA,
      storage,
    )

    await store.loadGroup('g1')
    await flushPromises()

    expect(names(storage.items.l1 ?? [])).toEqual(['Milch'])
    expect(names(storage.items.l2 ?? [])).toEqual(['Nägel'])
  })

  it('leaves the lists alone that the answer does not cover', async () => {
    // l9 stands for an archived list the user opened: the answer of the
    // household does not cover it.
    const service = fakeService([item('i9', 'Kerzen', 'l9')])
    const { store } = setup(service)
    await store.load('l9')
    service.listGroup.mockResolvedValueOnce({ listIds: ['l1'], items: [item('i1', 'Milch')] })

    await store.loadGroup('g1')

    expect(names(store.itemsOf('l9'))).toEqual(['Kerzen'])
    expect(store.statusOf('l9')).toBe('ready')
  })

  it('changes nothing when the request fails', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store } = setup(service)
    await store.load('l1')
    service.listGroup.mockRejectedValueOnce(new ApiError('NETWORK'))

    await expect(store.loadGroup('g1')).resolves.toBeNull()

    expect(store.statusOf('l1')).toBe('ready')
    expect(store.errorCodeOf('l1')).toBeNull()
    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
    expect(store.statusOf('l2')).toBe('idle')
  })

  it('ignores an answer that arrives after the user changed', async () => {
    const service = fakeService()
    const answer = deferred<GroupItemList>()
    service.listGroup.mockReturnValueOnce(answer.promise)
    const { store, user } = setup(service)

    const loading = store.loadGroup('g1')
    user.value = BEN
    await Promise.resolve()
    answer.resolve({ listIds: ['l1'], items: [item('i1', 'Milch')] })

    await expect(loading).resolves.toBeNull()
    expect(store.itemsOf('l1')).toEqual([])
    expect(store.statusOf('l1')).toBe('idle')
  })

  it('ignores a list whose load started later and was applied already', async () => {
    const service = fakeService()
    const answer = deferred<GroupItemList>()
    service.listGroup.mockReturnValueOnce(answer.promise)
    service.list.mockResolvedValueOnce([item('i1', 'Milch'), item('i2', 'Brot')])
    const { store } = setup(service)

    const loading = store.loadGroup('g1')
    await store.load('l1')
    answer.resolve({ listIds: ['l1'], items: [item('i1', 'Milch')] })
    await loading

    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
  })

  it('does not bring back a list that was forgotten while it loaded', async () => {
    const service = fakeService()
    const answer = deferred<GroupItemList>()
    service.listGroup.mockReturnValueOnce(answer.promise)
    const storage = fakeStorage()
    const { store } = setup(service, ANNA, storage)

    const loading = store.loadGroup('g1')
    store.forgetList('l1')
    answer.resolve({ listIds: ['l1'], items: [item('i1', 'Milch')] })
    await loading
    await flushPromises()

    expect(store.itemsOf('l1')).toEqual([])
    expect(store.statusOf('l1')).toBe('idle')
    expect(storage.items.l1).toBeUndefined()
  })

  it('takes a list again that was forgotten before it started', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store } = setup(service)
    store.forgetList('l1')

    await store.loadGroup('g1')

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  it('reloads an unloaded list once more when a server state for it arrived during loadGroup', async () => {
    const unchecked = item('i1', 'Milch', 'l1', false)
    const checked = later(item('i1', 'Milch', 'l1', true), 2)
    const service = fakeService([checked])
    const groupAnswer = deferred<GroupItemList>()
    service.listGroup.mockReturnValueOnce(groupAnswer.promise)
    const { store, outbox } = setup(service)

    // Outbox has a pending check for an unloaded list (e.g. app reopened on StartView).
    outbox.fromOtherTab({
      kind: 'update',
      itemId: 'i1',
      change: { checked: true, clock: formatHLC(NOW, 0, 'prev') },
    })
    await flushPromises()

    const loading = store.loadGroup('g1')
    // Outbox finishes while loadGroup is in flight and l1 is still not in byList.
    outbox.answer({ kind: 'update', item: checked })
    await flushPromises()
    expect(store.statusOf('l1')).toBe('idle')

    // Older loadGroup snapshot arrives with the unchecked item; a single follow-up load catches up.
    groupAnswer.resolve({ listIds: ['l1'], items: [unchecked] })
    await loading
    await flushPromises()

    expect(service.list).toHaveBeenCalledTimes(1)
    expect(service.list).toHaveBeenCalledWith('l1')
    expect(store.statusOf('l1')).toBe('ready')
    expect(store.byId('i1')).toMatchObject({ checked: true, serverSeq: 2 })
  })

  it('does not trigger a follow-up load when no server state was missed during loadGroup', async () => {
    const checked = later(item('i1', 'Milch', 'l1', true), 2)
    const service = fakeService([checked])
    const { store, outbox } = setup(service)

    // An answer that arrived BEFORE loadGroup started is already covered by loadGroup.
    outbox.fromOtherTab({
      kind: 'update',
      itemId: 'i1',
      change: { checked: true, clock: formatHLC(NOW, 0, 'prev') },
    })
    await flushPromises()
    outbox.answer({ kind: 'update', item: checked })
    await flushPromises()

    await store.loadGroup('g1')
    await flushPromises()

    expect(service.list).not.toHaveBeenCalled()
    expect(store.byId('i1')).toMatchObject({ checked: true, serverSeq: 2 })
  })

  it('does not bring back items deleted by removeChecked for an unloaded list during loadGroup', async () => {
    const milch = item('i1', 'Milch', 'l1', true)
    const brot = item('i2', 'Brot', 'l1', false)
    const service = fakeService([brot])
    const groupAnswer = deferred<GroupItemList>()
    service.listGroup.mockReturnValueOnce(groupAnswer.promise)
    const { store, outbox } = setup(service)

    outbox.fromOtherTab({
      kind: 'removeChecked',
      listId: 'l1',
      itemIds: ['i1'],
    })
    await flushPromises()

    const loading = store.loadGroup('g1')
    outbox.answer({ kind: 'removeChecked', deleted: [{ itemId: 'i1', serverSeq: 5 }] })
    await flushPromises()
    expect(store.statusOf('l1')).toBe('idle')

    groupAnswer.resolve({ listIds: ['l1'], items: [milch, brot] })
    await loading
    await flushPromises()

    expect(service.list).not.toHaveBeenCalled()
    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })
})

describe('items store: reloadLoaded', () => {
  it('reloads every loaded list', async () => {
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Nägel', 'l2')])
    const { store } = setup(service)
    await store.load('l1')
    await store.load('l2')
    service.list.mockClear()
    service.list.mockResolvedValueOnce([item('i1', 'Milch'), item('i3', 'Brot')])

    store.reloadLoaded()
    await flushPromises()

    expect(service.list.mock.calls.map(([listId]) => listId).sort()).toEqual(['l1', 'l2'])
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
  })

  it('shows no spinner while it reloads', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store } = setup(service)
    await store.load('l1')
    service.list.mockReturnValueOnce(new Promise(() => undefined))

    store.reloadLoaded()

    expect(store.statusOf('l1')).toBe('ready')
  })

  it('does nothing before any list was loaded', () => {
    const service = fakeService()
    const { store } = setup(service)

    store.reloadLoaded()

    expect(service.list).not.toHaveBeenCalled()
  })

  it('does not load a list that only got an item from a create', async () => {
    const service = fakeService()
    const { store, outbox } = setup(service)
    await store.create('l1', { name: 'Brot' })
    outbox.answer({ kind: 'create', item: item('new-1', 'Brot') })
    await flushPromises()

    store.reloadLoaded()

    expect(service.list).not.toHaveBeenCalled()
    expect(store.statusOf('l1')).toBe('idle')
  })

  it('reloads a list that is still loading', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const first = deferred<Item[]>()
    service.list.mockReturnValueOnce(first.promise)
    const { store } = setup(service)

    const loading = store.load('l1')
    store.reloadLoaded()
    await flushPromises()
    expect(service.list).toHaveBeenCalledTimes(2)
    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])

    // The first answer is older than the second one and changes nothing.
    first.resolve([])
    await loading
    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  it('keeps the items and reports the error when the reload fails', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store } = setup(service)
    await store.load('l1')
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))

    store.reloadLoaded()
    await flushPromises()

    expect(store.statusOf('l1')).toBe('error')
    expect(store.errorCodeOf('l1')).toBe('NETWORK')
    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  it('skips the lists it is told to skip', async () => {
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Nägel', 'l2')])
    const { store } = setup(service)
    await store.load('l1')
    await store.load('l2')
    service.list.mockClear()

    store.reloadLoaded(new Set(['l1']))

    expect(service.list.mock.calls.map(([listId]) => listId)).toEqual(['l2'])
  })
})

describe('items store: forgetList', () => {
  it('drops the list and its items', async () => {
    const { store } = setup(fakeService([item('i1', 'Milch'), item('i2', 'Nägel', 'l2')]))
    await store.load('l1')
    await store.load('l2')

    store.forgetList('l1')

    expect(store.itemsOf('l1')).toEqual([])
    expect(store.statusOf('l1')).toBe('idle')
    expect(store.byId('i1')).toBeUndefined()
    expect(names(store.itemsOf('l2'))).toEqual(['Nägel'])
  })

  it('does not reload a forgotten list', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store } = setup(service)
    await store.load('l1')
    store.forgetList('l1')
    service.list.mockClear()

    store.reloadLoaded()
    await flushPromises()

    expect(service.list).not.toHaveBeenCalled()
  })

  it('drops events for a forgotten list', async () => {
    const { store, events } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')
    store.forgetList('l1')

    events.emit(changed(later(item('i1', 'Hafermilch'), 2)))

    expect(store.itemsOf('l1')).toEqual([])
  })

  it('ignores a load of the list that answers after it was forgotten', async () => {
    const service = fakeService()
    const answer = deferred<Item[]>()
    service.list.mockReturnValueOnce(answer.promise)
    const { store } = setup(service)

    const loading = store.load('l1')
    store.forgetList('l1')
    answer.resolve([item('i1', 'Milch')])
    await loading

    expect(store.itemsOf('l1')).toEqual([])
    expect(store.statusOf('l1')).toBe('idle')
  })

  it('loads the list again when it is opened again', async () => {
    const { store } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')
    store.forgetList('l1')

    await store.load('l1')

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })
})

describe('items store: knows', () => {
  const offline = () => {
    const service = fakeService()
    service.list.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))
    return service
  }

  it('knows a list once the server answered, also an empty one', async () => {
    const service = fakeService()
    const answer = deferred<Item[]>()
    service.list.mockReturnValueOnce(answer.promise)
    const { store } = setup(service)
    // As the sheet reads it.
    const known = computed(() => store.knows('l1'))
    expect(known.value).toBe(false)

    const loading = store.load('l1')
    await flushPromises()
    expect(known.value).toBe(false)

    answer.resolve([])
    await loading
    expect(known.value).toBe(true)
    expect(store.knows('l2')).toBe(false)
  })

  it('knows every list a household load covers', async () => {
    const service = fakeService()
    service.listGroup.mockResolvedValueOnce({ listIds: ['l1', 'l2'], items: [item('i1', 'Milch')] })
    const { store } = setup(service)

    await store.loadGroup('g1')

    expect(['l1', 'l2', 'l3'].map(store.knows)).toEqual([true, true, false])
  })

  it.each([
    { name: 'items', stored: [item('i1', 'Milch')] },
    { name: 'an empty list', stored: [] },
  ])('knows a list offline if the device stored $name', async ({ stored }) => {
    const { store } = setup(offline(), ANNA, fakeStorage({ l1: stored }))

    await store.load('l1')

    expect(store.statusOf('l1')).toBe('error')
    expect(store.knows('l1')).toBe(true)
  })

  it('does not know a list offline without stored items, whatever else arrives', async () => {
    const { store, events } = setup(offline())

    await store.load('l1')
    await store.create('l1', { name: 'Käse' })
    events.emit(changed(item('i1', 'Milch')))

    expect(names(store.openItems('l1')).sort()).toEqual(['Käse', 'Milch'])
    expect(store.knows('l1')).toBe(false)
  })

  it('still knows a list when loading it again fails', async () => {
    const service = fakeService()
    const { store } = setup(service)
    await store.load('l1')
    service.list.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))

    await store.load('l1')

    expect(store.statusOf('l1')).toBe('error')
    expect(store.knows('l1')).toBe(true)
  })

  it('forgets it with the list, also if an answer comes late', async () => {
    const service = fakeService()
    const { store } = setup(service)
    await store.load('l1')
    const answer = deferred<Item[]>()
    service.list.mockReturnValueOnce(answer.promise)
    const loading = store.load('l1')

    store.forgetList('l1')
    expect(store.knows('l1')).toBe(false)

    answer.resolve([])
    await loading
    expect(store.knows('l1')).toBe(false)
  })

  it('forgets it with the user', async () => {
    const { store, user } = setup(fakeService())
    await store.load('l1')

    user.value = BEN
    await flushPromises()

    expect(store.knows('l1')).toBe(false)
  })
})

describe('items store: removing checked items', () => {
  const shopping = () => [
    item('i1', 'Milch'),
    item('i2', 'Brot', 'l1', true),
    item('i3', 'Eier', 'l1', true),
  ]

  it('hides checked items at once and enqueues a held removal behind pending writes', async () => {
    const { store, outbox } = setup(fakeService(shopping()))
    await store.load('l1')
    // Also include a pending-checked item and a pending-created + checked item.
    await store.setChecked('i1', true)
    await store.create('l1', { name: 'Käse' })
    await store.setChecked('new-1', true)

    const removal = store.startRemovingChecked('l1')

    expect(names(removal?.items ?? [])).toEqual(['Milch', 'Brot', 'Eier', 'Käse'])
    expect(store.checkedItems('l1')).toEqual([])
    expect(store.itemsOf('l1')).toEqual([])

    const entries = outbox.entries()
    expect(entries).toHaveLength(4)
    expect(entries.map((e) => e.change.kind)).toEqual([
      'update',
      'create',
      'update',
      'removeChecked',
    ])
    const held = entries[3]!
    expect(held.change).toEqual({
      kind: 'removeChecked',
      listId: 'l1',
      itemIds: ['i1', 'i2', 'i3', 'new-1'],
    })
    expect(held.hold).toEqual(expect.any(String))
    expect(outbox.released(held.hold!)).toBe(false)
  })

  it('answers null if no item is checked', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    expect(store.startRemovingChecked('l1')).toBeNull()
    expect(outbox.entries()).toEqual([])
  })

  it('releases on commit and tombstones deleted items on answer', async () => {
    const { store, events, outbox } = setup(fakeService(shopping()))
    await store.load('l1')

    const removal = store.startRemovingChecked('l1')
    const [entry] = outbox.entries()
    expect(() => outbox.answer({ kind: 'removeChecked', deleted: [] })).toThrow(/still held/)

    await removal?.commit()
    expect(outbox.released(entry!.hold!)).toBe(true)

    outbox.answer({
      kind: 'removeChecked',
      deleted: [
        { itemId: 'i2', serverSeq: 10 },
        { itemId: 'i3', serverSeq: 11 },
      ],
    })
    await flushPromises()
    // A late state of a deleted item must not bring it back.
    events.emit(changed(later(item('i2', 'Brot', 'l1', true), 20)))

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  // A retried request also names the items an earlier try deleted (#338).
  it('changes nothing for answered items that are tombstones already', async () => {
    const { store, events, outbox } = setup(fakeService(shopping()))
    await store.load('l1')

    await store.startRemovingChecked('l1')?.commit()
    events.emit(bulkDeleted('l1', ['i2', 10], ['i3', 11]))
    outbox.answer({
      kind: 'removeChecked',
      deleted: [
        { itemId: 'i2', serverSeq: 10 },
        { itemId: 'i3', serverSeq: 11 },
      ],
    })
    await flushPromises()
    events.emit(changed(later(item('i3', 'Eier', 'l1', true), 20)))

    expect(store.checkedItems('l1')).toEqual([])
    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
    expect(store.isDeleted('i2')).toBe(true)
  })

  it('shows an item again that the server did not delete', async () => {
    const { store, events, outbox } = setup(fakeService(shopping()))
    await store.load('l1')

    await store.startRemovingChecked('l1')?.commit()
    outbox.answer({ kind: 'removeChecked', deleted: [{ itemId: 'i2', serverSeq: 10 }] })
    await flushPromises()
    events.emit(changed(later(item('i2', 'Brot', 'l1', true), 20)))

    expect(names(store.checkedItems('l1'))).toEqual(['Eier'])
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Eier'])
  })

  it('shows the items again at once on undo without flicker and empties the outbox', async () => {
    const fake = createFakeOutbox()
    const staleRead = deferred<OutboxEntry[]>()
    let reads = 0
    const user = ref<string | null>(ANNA)
    const store = defineItemsStore(
      fakeService(shopping()),
      () => user.value,
      createFakeServerEvents(),
      fakeStorage(),
      {
        openOutbox(options) {
          const box = fake.open(options)
          return {
            ...box,
            entries() {
              reads++
              // Read 1: initial refresh. Read 2: triggered by enqueueHeld (delayed
              // so it resolves AFTER undo with the cancelled held entry).
              if (reads === 2) return staleRead.promise
              return box.entries()
            },
          }
        },
        clock: createClock('tab', () => NOW),
      },
    )()

    await store.load('l1')
    const removal = store.startRemovingChecked('l1')
    const [heldEntry] = fake.entries()
    expect(heldEntry).toBeDefined()

    removal?.undo()
    // Items reappear synchronously before cancel/reads settle.
    expect(names(store.checkedItems('l1'))).toEqual(['Brot', 'Eier'])

    // Even when a stale read still delivers the undone held entry, nothing flickers.
    staleRead.resolve([heldEntry!])
    await flushPromises()
    expect(names(store.checkedItems('l1'))).toEqual(['Brot', 'Eier'])
    expect(fake.entries()).toEqual([])

    // Calling commit afterwards has no effect.
    await removal?.commit()
    expect(fake.entries()).toEqual([])
    expect(fake.released(heldEntry!.hold!)).toBe(false)
  })

  it('counts only the first call of commit or undo', async () => {
    const { store, outbox } = setup(fakeService(shopping()))
    await store.load('l1')

    const removal = store.startRemovingChecked('l1')
    const [entry] = outbox.entries()
    await Promise.all([removal?.commit(), removal?.commit()])
    removal?.undo()

    expect(outbox.released(entry!.hold!)).toBe(true)
    expect(outbox.entries()).toHaveLength(1)
    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  it('shows an item that someone unchecks meanwhile among the open items', async () => {
    const { store, events } = setup(fakeService(shopping()))
    await store.load('l1')

    store.startRemovingChecked('l1')
    events.emit(changed(later(item('i2', 'Brot'), 2)))

    expect(names(store.openItems('l1'))).toEqual(['Milch', 'Brot'])
    expect(store.checkedItems('l1')).toEqual([])
  })

  it('leaves an item alone that is checked after the start', async () => {
    const { store, outbox } = setup(fakeService(shopping()))
    await store.load('l1')

    const removal = store.startRemovingChecked('l1')
    await store.setChecked('i1', true)
    await removal?.commit()

    expect(outbox.changes()[0]).toEqual({
      kind: 'removeChecked',
      listId: 'l1',
      itemIds: ['i2', 'i3'],
    })
    expect(names(store.checkedItems('l1'))).toEqual(['Milch'])
  })

  it('takes the next removal without the items of the first', async () => {
    const { store } = setup(fakeService(shopping()))
    await store.load('l1')

    store.startRemovingChecked('l1')
    await store.setChecked('i1', true)
    const second = store.startRemovingChecked('l1')

    expect(names(second?.items ?? [])).toEqual(['Milch'])
  })

  it('keeps the items hidden while the list loads again', async () => {
    const { store } = setup(fakeService(shopping()))
    await store.load('l1')

    store.startRemovingChecked('l1')
    await store.load('l1')

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  it('brings items back and reports on a 400 refusal', async () => {
    const { store, outbox } = setup(fakeService(shopping()))
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))
    await store.load('l1')

    await store.startRemovingChecked('l1')?.commit()
    outbox.reject(new ApiError('INVALID_REQUEST', 400))
    await flushPromises()

    expect(names(store.checkedItems('l1'))).toEqual(['Brot', 'Eier'])
    expect(rejections).toEqual([{ kind: 'removeChecked', code: 'INVALID_REQUEST' }])
  })

  // The second one if the list is deleted at the same moment (#458).
  it.each(['ITEM_NOT_FOUND', 'LIST_NOT_FOUND'])(
    'reports nothing if the list is gone (%s)',
    async (code) => {
      const { store, outbox } = setup(fakeService(shopping()))
      const rejections: ItemRejection[] = []
      store.onRejected((r) => rejections.push(r))
      await store.load('l1')

      await store.startRemovingChecked('l1')?.commit()
      outbox.reject(new ApiError(code, 404))
      await flushPromises()

      expect(names(store.checkedItems('l1'))).toEqual(['Brot', 'Eier'])
      expect(rejections).toEqual([])
    },
  )

  it('reports OUTBOX_EXPIRED and brings items back', async () => {
    const { store, outbox } = setup(fakeService(shopping()))
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))
    await store.load('l1')

    await store.startRemovingChecked('l1')?.commit()
    outbox.reject(new ApiError(ERROR_CODE_OUTBOX_EXPIRED))
    await flushPromises()

    expect(names(store.checkedItems('l1'))).toEqual(['Brot', 'Eier'])
    expect(rejections).toEqual([{ kind: 'removeChecked', code: ERROR_CODE_OUTBOX_EXPIRED }])
  })

  it('splits more than 500 items into blocks under one hold and reports once on rejection', async () => {
    const many = Array.from({ length: MAX_REMOVE_CHECKED + 1 }, (_, n) =>
      item(`i${String(n).padStart(4, '0')}`, `Artikel ${n}`, 'l1', true),
    )
    const { store, outbox } = setup(fakeService(many))
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))
    await store.load('l1')

    await store.startRemovingChecked('l1')?.commit()

    const entries = outbox.entries()
    expect(entries).toHaveLength(2)
    expect(entries[0]!.hold).toBe(entries[1]!.hold)
    expect(entries[0]!.change).toEqual({
      kind: 'removeChecked',
      listId: 'l1',
      itemIds: many.slice(0, MAX_REMOVE_CHECKED).map((i) => i.id),
    })
    expect(entries[1]!.change).toEqual({
      kind: 'removeChecked',
      listId: 'l1',
      itemIds: [many[MAX_REMOVE_CHECKED]!.id],
    })

    outbox.reject(new ApiError('FORBIDDEN', 403))
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await flushPromises()

    expect(store.checkedItems('l1')).toHaveLength(MAX_REMOVE_CHECKED + 1)
    expect(rejections).toEqual([{ kind: 'removeChecked', code: 'FORBIDDEN' }])
  })

  it('keeps an answered block deleted when a later block is refused', async () => {
    const many = Array.from({ length: MAX_REMOVE_CHECKED + 1 }, (_, n) =>
      item(`i${String(n).padStart(4, '0')}`, `Artikel ${n}`, 'l1', true),
    )
    const { store, outbox } = setup(fakeService(many))
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))
    await store.load('l1')

    await store.startRemovingChecked('l1')?.commit()
    outbox.answer({
      kind: 'removeChecked',
      deleted: many.slice(0, MAX_REMOVE_CHECKED).map((i) => ({ itemId: i.id, serverSeq: 10 })),
    })
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual([`Artikel ${MAX_REMOVE_CHECKED}`])
    expect(rejections).toEqual([{ kind: 'removeChecked', code: 'FORBIDDEN' }])
  })

  it('hides the checked items in another tab sharing the outbox', async () => {
    const shared = createFakeOutbox()
    const service = fakeService(shopping())
    const piniaA = createPinia()
    const piniaB = createPinia()
    const tabA = defineItemsStore(service, () => ANNA, createFakeServerEvents(), fakeStorage(), {
      openOutbox: shared.open,
    })(piniaA)
    const tabB = defineItemsStore(service, () => ANNA, createFakeServerEvents(), fakeStorage(), {
      openOutbox: shared.open,
    })(piniaB)
    await tabA.load('l1')
    await tabB.load('l1')

    tabA.startRemovingChecked('l1')
    await flushPromises()

    expect(names(tabB.itemsOf('l1'))).toEqual(['Milch'])
    tabA.$dispose()
    tabB.$dispose()
  })

  it('releases the hold on user switch and keeps local changes out of the next user', async () => {
    const fake = createFakeOutbox()
    const storedGate = deferred<void>()
    let holdId = ''
    const user = ref<string | null>(ANNA)
    const store = defineItemsStore(
      fakeService(shopping()),
      () => user.value,
      createFakeServerEvents(),
      fakeStorage(),
      {
        openOutbox(options) {
          const box = fake.open(options)
          return {
            ...box,
            enqueueHeld(changes) {
              const held = box.enqueueHeld(changes)
              holdId = held.holdId
              return { ...held, stored: storedGate.promise }
            },
          }
        },
      },
    )()

    await store.load('l1')
    store.startRemovingChecked('l1')
    expect(fake.released(holdId)).toBe(false)

    user.value = BEN
    await flushPromises()
    expect(fake.released(holdId)).toBe(true)

    await store.load('l1')
    storedGate.resolve()
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot', 'Eier'])
  })
})

describe('items store: removing one item', () => {
  const shopping = () => [item('i1', 'Milch'), item('i2', 'Brot', 'l1', true)]

  it('hides the item at once, open or checked, and enqueues a held removal', async () => {
    const { store, outbox } = setup(fakeService(shopping()))
    await store.load('l1')

    const first = store.startRemovingItem('i1')
    store.startRemovingItem('i2')

    expect(names(first?.items ?? [])).toEqual(['Milch'])
    expect(store.itemsOf('l1')).toEqual([])
    expect(store.byId('i1')).toBeUndefined()
    expect(store.byId('i2')).toBeUndefined()

    const entries = outbox.entries()
    expect(entries).toHaveLength(2)
    expect(entries.map((e) => e.change)).toEqual([
      { kind: 'remove', itemId: 'i1' },
      { kind: 'remove', itemId: 'i2' },
    ])
    for (const entry of entries) {
      expect(entry.hold).toEqual(expect.any(String))
      expect(outbox.released(entry.hold!)).toBe(false)
    }
    expect(() => outbox.answer({ kind: 'remove' })).toThrow(/still held/)
  })

  it('answers null for an item it does not show', async () => {
    const { store } = setup(fakeService(shopping()))
    await store.load('l1')
    store.startRemovingItem('i1')

    expect(store.startRemovingItem('i1')).toBeNull()
    expect(store.startRemovingItem('unknown')).toBeNull()
  })

  it('releases on commit, keeps hidden and tombstones on answer', async () => {
    const { store, events, outbox } = setup(fakeService(shopping()))
    await store.load('l1')

    const removal = store.startRemovingItem('i1')
    const [entry] = outbox.entries()
    expect(() => outbox.answer({ kind: 'remove' })).toThrow(/still held/)

    await removal?.commit()
    expect(outbox.released(entry!.hold!)).toBe(true)
    expect(outbox.changes()).toEqual([{ kind: 'remove', itemId: 'i1' }])
    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
    expect(store.byId('i1')).toBeUndefined()

    outbox.answer({ kind: 'remove' })
    await flushPromises()
    events.emit(changed(later(item('i1', 'Hafermilch'), 20)))

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })

  it('keeps the item hidden whatever others change meanwhile', async () => {
    const { store, events } = setup(fakeService(shopping()))
    await store.load('l1')

    store.startRemovingItem('i1')
    events.emit(changed(later(item('i1', 'Milch', 'l1', true), 2)))

    expect(store.checkedItems('l1').map((i) => i.id)).toEqual(['i2'])
  })

  it('keeps the item hidden while the list loads again', async () => {
    const { store } = setup(fakeService(shopping()))
    await store.load('l1')

    store.startRemovingItem('i1')
    await store.load('l1')

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })

  it('shows the item again at once on undo without flicker and empties the outbox', async () => {
    const fake = createFakeOutbox()
    const staleRead = deferred<OutboxEntry[]>()
    let reads = 0
    const user = ref<string | null>(ANNA)
    const store = defineItemsStore(
      fakeService(shopping()),
      () => user.value,
      createFakeServerEvents(),
      fakeStorage(),
      {
        openOutbox(options) {
          const box = fake.open(options)
          return {
            ...box,
            entries() {
              reads++
              if (reads === 2) return staleRead.promise
              return box.entries()
            },
          }
        },
        clock: createClock('tab', () => NOW),
      },
    )()

    await store.load('l1')
    const removal = store.startRemovingItem('i1')
    const [heldEntry] = fake.entries()
    expect(heldEntry).toBeDefined()

    removal?.undo()
    expect(names(store.openItems('l1'))).toEqual(['Milch'])

    staleRead.resolve([heldEntry!])
    await flushPromises()
    expect(names(store.openItems('l1'))).toEqual(['Milch'])
    expect(fake.entries()).toEqual([])

    await removal?.commit()
    expect(fake.entries()).toEqual([])
    expect(fake.released(heldEntry!.hold!)).toBe(false)
  })

  it('counts only the first call of commit or undo', async () => {
    const { store, outbox } = setup(fakeService(shopping()))
    await store.load('l1')

    const removal = store.startRemovingItem('i1')
    const [entry] = outbox.entries()
    await Promise.all([removal?.commit(), removal?.commit()])
    removal?.undo()

    expect(outbox.released(entry!.hold!)).toBe(true)
    expect(outbox.entries()).toHaveLength(1)
    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })

  it('hides the item in another tab sharing the outbox and marks held removals as deleted', async () => {
    const shared = createFakeOutbox()
    const service = fakeService(shopping())
    const piniaA = createPinia()
    const piniaB = createPinia()
    const tabA = defineItemsStore(service, () => ANNA, createFakeServerEvents(), fakeStorage(), {
      openOutbox: shared.open,
    })(piniaA)
    const tabB = defineItemsStore(service, () => ANNA, createFakeServerEvents(), fakeStorage(), {
      openOutbox: shared.open,
    })(piniaB)
    try {
      await tabA.load('l1')
      await tabB.load('l1')

      tabA.startRemovingItem('i1')
      await flushPromises()

      expect(names(tabB.itemsOf('l1'))).toEqual(['Brot'])
      expect(tabB.byId('i1')).toBeUndefined()
      expect(tabB.isDeleted('i1')).toBe(true)

      shared.fromOtherTab({ kind: 'remove', itemId: 'i2' }, NOW, 'other-hold')
      await flushPromises()
      expect(tabB.isDeleted('i2')).toBe(true)
    } finally {
      tabA.$dispose()
      tabB.$dispose()
    }
  })

  it('releases the hold on user switch and keeps local changes out of the next user', async () => {
    const fake = createFakeOutbox()
    const storedGate = deferred<void>()
    let holdId = ''
    const user = ref<string | null>(ANNA)
    const store = defineItemsStore(
      fakeService(shopping()),
      () => user.value,
      createFakeServerEvents(),
      fakeStorage(),
      {
        openOutbox(options) {
          const box = fake.open(options)
          return {
            ...box,
            enqueueHeld(changes) {
              const held = box.enqueueHeld(changes)
              holdId = held.holdId
              return { ...held, stored: storedGate.promise }
            },
          }
        },
      },
    )()

    await store.load('l1')
    store.startRemovingItem('i1')
    expect(fake.released(holdId)).toBe(false)

    user.value = BEN
    await flushPromises()
    expect(fake.released(holdId)).toBe(true)

    await store.load('l1')
    storedGate.resolve()
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
  })

  it('allows removing the same item again right after undo', async () => {
    const { store, outbox } = setup(fakeService(shopping()))
    await store.load('l1')

    const first = store.startRemovingItem('i1')
    first?.undo()

    const second = store.startRemovingItem('i1')
    expect(second).not.toBeNull()
    expect(store.byId('i1')).toBeUndefined()

    await second?.commit()
    outbox.answer({ kind: 'remove' })
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Brot'])
  })

  it('handles removing an offline-created item with undo and commit', async () => {
    const { store, outbox } = setup(fakeService(shopping()))
    await store.load('l1')
    await store.create('l1', { name: 'Käse' })

    const first = store.startRemovingItem('new-1')
    expect(store.byId('new-1')).toBeUndefined()

    first?.undo()
    expect(store.byId('new-1')?.name).toBe('Käse')

    const second = store.startRemovingItem('new-1')
    await second?.commit()

    expect(outbox.changes().map((c) => c.kind)).toEqual(['create', 'remove'])
    expect(store.byId('new-1')).toBeUndefined()
  })

  it('shows the item again and notifies listeners if the server refuses', async () => {
    const { store, outbox } = setup(fakeService(shopping()))
    const rejections: ItemRejection[] = []
    store.onRejected((r) => rejections.push(r))
    await store.load('l1')

    await store.startRemovingItem('i1')?.commit()
    outbox.reject(new ApiError('FORBIDDEN', 403))
    await flushPromises()

    expect(names(store.openItems('l1'))).toEqual(['Milch'])
    expect(rejections).toEqual([{ kind: 'remove', name: 'Milch', code: 'FORBIDDEN' }])
  })
})

describe('items store: storage on the device', () => {
  // The stored items of a list as [name, checked] pairs.
  const storedOf = (storage: ReturnType<typeof fakeStorage>, listId = 'l1') =>
    (storage.items[listId] ?? []).map((i): [string, boolean] => [i.name, i.checked])

  it('shows the stored items while the server is asked', async () => {
    const service = fakeService()
    const request = deferred<Item[]>()
    service.list.mockReturnValueOnce(request.promise)
    const storage = fakeStorage({ l1: [item('i1', 'Milch')] })
    const { store } = setup(service, ANNA, storage)

    void store.load('l1')
    await flushPromises()

    expect(storage.readItems).toHaveBeenCalledWith(ANNA, 'l1')
    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
    expect(store.statusOf('l1')).toBe('loading')

    request.resolve([later(item('i1', 'Milch'), 2, { name: 'Hafermilch' })])
    await flushPromises()

    expect(store.statusOf('l1')).toBe('ready')
    expect(names(store.itemsOf('l1'))).toEqual(['Hafermilch'])
  })

  it('takes the recipe of an item from a load, also with the serverSeq it has', async () => {
    // Stored before the app knew recipeId. Deleting a recipe is the other
    // way round: the reference goes without a new serverSeq.
    const storage = fakeStorage({
      l1: [item('i1', 'Linsen'), { ...item('i2', 'Eier'), recipeId: 'r2' }],
    })
    const service = fakeService([{ ...item('i1', 'Linsen'), recipeId: 'r1' }, item('i2', 'Eier')])
    const { store } = setup(service, ANNA, storage)

    await store.load('l1')
    await flushPromises()

    expect(store.itemsOf('l1').map((i) => i.recipeId)).toEqual(['r1', undefined])
    expect(storage.items.l1?.map((i) => i.recipeId)).toEqual(['r1', undefined])
  })

  it('keeps the stored items when the server cannot be reached', async () => {
    const service = fakeService()
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const storage = fakeStorage({ l1: [item('i1', 'Milch'), item('i2', 'Brot', 'l1', true)] })
    const { store } = setup(service, ANNA, storage)

    await store.load('l1')

    expect(store.statusOf('l1')).toBe('error')
    expect(store.errorCodeOf('l1')).toBe('NETWORK')
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
    expect(names(store.openItems('l1'))).toEqual(['Milch'])
    expect(names(store.checkedItems('l1'))).toEqual(['Brot'])
  })

  it('keeps the lists apart', async () => {
    const service = fakeService()
    service.list.mockRejectedValue(new ApiError('NETWORK'))
    const storage = fakeStorage({
      l1: [item('i1', 'Milch')],
      l2: [item('i2', 'Nägel', 'l2')],
    })
    const { store } = setup(service, ANNA, storage)

    await store.load('l2')

    expect(names(store.itemsOf('l2'))).toEqual(['Nägel'])
    expect(store.itemsOf('l1')).toEqual([])
  })

  it('drops a stored item the server no longer has', async () => {
    const storage = fakeStorage({ l1: [item('i1', 'Milch'), item('i2', 'Brot')] })
    const { store, events } = setup(fakeService([item('i1', 'Milch')]), ANNA, storage)

    await store.load('l1')
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
    expect(storedOf(storage)).toEqual([['Milch', false]])

    // It does not come back with a late event either.
    events.emit(changed(later(item('i2', 'Brot'), 0)))
    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
  })

  it('drops stored items that arrive after the server answer', async () => {
    const storage = fakeStorage()
    const read = deferred<Item[] | null>()
    storage.readItems.mockReturnValueOnce(read.promise)
    const { store } = setup(fakeService([item('i1', 'Hafermilch')]), ANNA, storage)

    await store.load('l1')
    read.resolve([item('i1', 'Milch'), item('i2', 'Brot')])
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Hafermilch'])
  })

  it('keeps a newer item from an event over the stored one', async () => {
    const service = fakeService()
    service.list.mockReturnValueOnce(deferred<Item[]>().promise)
    const storage = fakeStorage()
    const read = deferred<Item[] | null>()
    storage.readItems.mockReturnValueOnce(read.promise)
    const { store, events } = setup(service, ANNA, storage)

    void store.load('l1')
    events.emit(changed(later(item('i1', 'x'), 2, { name: 'Hafermilch' })))
    read.resolve([item('i1', 'Milch'), item('i2', 'Brot')])
    await flushPromises()

    expect(names(store.itemsOf('l1'))).toEqual(['Hafermilch', 'Brot'])
  })

  // Offline each request fails at once, long before a slow device answers.
  it('shows the stored items when a second load fails before they were read', async () => {
    const service = fakeService()
    service.list.mockRejectedValue(new ApiError('NETWORK'))
    const storage = fakeStorage()
    const read = deferred<Item[] | null>()
    storage.readItems.mockReturnValueOnce(read.promise)
    const { store, events } = setup(service, ANNA, storage)

    void store.load('l1')
    void store.load('l1')
    await flushPromises()
    // No error yet: the stored items may still come.
    expect(store.statusOf('l1')).toBe('loading')
    events.emit(deleted('l1', 'i2', 5))
    read.resolve([item('i1', 'Milch'), item('i2', 'Brot')])
    await flushPromises()

    // The one deleted meanwhile stays gone.
    expect(store.itemsOf('l1').map((i) => i.name)).toEqual(['Milch'])
    expect(store.knows('l1')).toBe(true)
    expect(store.statusOf('l1')).toBe('error')
    expect(store.errorCodeOf('l1')).toBe('NETWORK')
  })

  it('does not bring back an item deleted before the stored items were read', async () => {
    const service = fakeService()
    service.list.mockReturnValueOnce(deferred<Item[]>().promise)
    const storage = fakeStorage()
    const read = deferred<Item[] | null>()
    storage.readItems.mockReturnValueOnce(read.promise)
    const { store, events } = setup(service, ANNA, storage)

    void store.load('l1')
    events.emit(deleted('l1', 'i1', 2))
    read.resolve([item('i1', 'Milch')])
    await flushPromises()

    expect(store.itemsOf('l1')).toEqual([])
  })

  it('writes the items back after a load, own writes and events', async () => {
    const storage = fakeStorage()
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Brot'), item('i3', 'Eier')])
    const { store, events, outbox } = setup(service, ANNA, storage)

    await store.load('l1')
    await flushPromises()
    expect(storage.writeItems).toHaveBeenCalledWith(ANNA, 'l1', expect.anything())
    expect(names(storage.items.l1 ?? [])).toEqual(['Milch', 'Brot', 'Eier'])

    await store.create('l1', { name: 'Käse' })
    outbox.answer({
      kind: 'create',
      item: { ...item('new-1', 'Käse'), createdAt: CREATED_LATER, serverSeq: 2 },
    })
    await flushPromises()
    expect(names(storage.items.l1 ?? [])).toEqual(['Milch', 'Brot', 'Eier', 'Käse'])

    await store.update('i1', { name: 'Hafermilch' })
    outbox.answer({ kind: 'update', item: later(item('i1', 'Hafermilch'), 2) })
    await flushPromises()
    expect(names(storage.items.l1 ?? [])).toEqual(['Hafermilch', 'Brot', 'Eier', 'Käse'])

    events.emit(changed(later(item('i2', 'Brot'), 2, { name: 'Roggenbrot' })))
    await flushPromises()
    expect(names(storage.items.l1 ?? [])).toEqual(['Hafermilch', 'Roggenbrot', 'Eier', 'Käse'])

    events.emit(deleted('l1', 'i3', 3))
    await flushPromises()
    expect(names(storage.items.l1 ?? [])).toEqual(['Hafermilch', 'Roggenbrot', 'Käse'])

    events.emit(bulkDeleted('l1', ['i1', 4], ['i2', 4]))
    await flushPromises()
    expect(names(storage.items.l1 ?? [])).toEqual(['Käse'])
  })

  it('writes once for several changes in one go', async () => {
    const storage = fakeStorage()
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Brot'), item('i3', 'Eier')])
    const { store, events } = setup(service, ANNA, storage)
    await store.load('l1')
    await flushPromises()
    storage.writeItems.mockClear()

    events.emit(bulkDeleted('l1', ['i1', 2], ['i2', 2]))
    await flushPromises()

    expect(storage.writeItems).toHaveBeenCalledOnce()
    expect(names(storage.items.l1 ?? [])).toEqual(['Eier'])
  })

  it('removes the stored items of a forgotten list', async () => {
    const storage = fakeStorage({ l2: [item('i2', 'Nägel', 'l2')] })
    const { store } = setup(fakeService([item('i1', 'Milch')]), ANNA, storage)
    await store.load('l1')
    await flushPromises()

    store.forgetList('l1')
    // Never loaded in this session, but stored from an earlier one.
    store.forgetList('l2')
    await flushPromises()

    expect(storage.removeItems).toHaveBeenCalledWith(ANNA, 'l1')
    expect(storage.removeItems).toHaveBeenCalledWith(ANNA, 'l2')
    expect(storage.items).toEqual({})
  })

  it('does not treat a list as read that was forgotten while it loaded', async () => {
    const service = fakeService()
    const request = deferred<Item[]>()
    service.list.mockReturnValueOnce(request.promise)
    const storage = fakeStorage()
    const { store, outbox } = setup(service, ANNA, storage)

    void store.load('l1')
    await flushPromises()
    store.forgetList('l1')
    request.resolve([item('i1', 'Milch')])
    await flushPromises()
    expect(storage.items).toEqual({})

    // The list is opened again; until its stored items are read, nothing is
    // written, as for any list that was not loaded yet.
    service.list.mockReturnValueOnce(deferred<Item[]>().promise)
    storage.readItems.mockReturnValueOnce(deferred<Item[] | null>().promise)
    void store.load('l1')
    await store.create('l1', { name: 'Käse' })
    outbox.answer({ kind: 'create', item: item('new-1', 'Käse') })
    await flushPromises()

    expect(storage.writeItems).not.toHaveBeenCalled()
  })

  it('writes nothing before the stored items were read', async () => {
    const service = fakeService()
    service.list.mockReturnValueOnce(deferred<Item[]>().promise)
    const storage = fakeStorage()
    storage.readItems.mockReturnValueOnce(deferred<Item[] | null>().promise)
    const { store, outbox } = setup(service, ANNA, storage)

    void store.load('l1')
    await store.create('l1', { name: 'Käse' })
    outbox.answer({ kind: 'create', item: item('new-1', 'Käse') })
    await flushPromises()

    expect(storage.writeItems).not.toHaveBeenCalled()
  })

  // Nothing was stored for l1 and loading it failed: the store does not know
  // what is on it, so what arrives is a part of the list, not the list (#499).
  describe('a list the store does not know', () => {
    async function neverLoaded(storage = fakeStorage(), outbox = createFakeOutbox()) {
      const service = fakeService([item('i2', 'Nägel', 'l2')])
      service.list.mockImplementation((listId: string) =>
        listId === 'l1'
          ? Promise.reject(new ApiError(ERROR_CODE_NETWORK))
          : Promise.resolve([item('i2', 'Nägel', 'l2')]),
      )
      const ctx = setup(service, ANNA, storage, outbox)
      await ctx.store.load('l1')
      await flushPromises()
      return { ...ctx, service, storage }
    }

    // The app starts again with the same device, and loading l1 fails again.
    async function restart({ store, storage, outbox }: Awaited<ReturnType<typeof neverLoaded>>) {
      store.$dispose()
      setActivePinia(createPinia())
      return neverLoaded(storage, outbox)
    }

    it('does not take a part of the list for the whole list after a restart', async () => {
      const before = await neverLoaded()
      before.events.emit(changed(item('i1', 'Milch')))
      await flushPromises()
      expect(names(before.store.itemsOf('l1'))).toEqual(['Milch'])

      const { store } = await restart(before)

      expect(store.knows('l1')).toBe(false)
      expect(store.itemsOf('l1')).toEqual([])
    })

    it.each<{ name: string; arrive: (ctx: Awaited<ReturnType<typeof neverLoaded>>) => unknown }>([
      {
        name: 'an event',
        arrive: ({ events }) => events.emit(changed(item('i1', 'Milch'))),
      },
      {
        name: 'the answer to an own new item',
        arrive: async ({ store, outbox }) => {
          await store.create('l1', { name: 'Milch' })
          outbox.answer({ kind: 'create', item: item('new-1', 'Milch') })
        },
      },
      {
        name: 'an item moved in from a known list',
        arrive: async ({ store, outbox }) => {
          await store.load('l2')
          await store.update('i2', { listId: 'l1' })
          outbox.answer({ kind: 'update', item: later(item('i2', 'Milch'), 2) })
        },
      },
      {
        name: 'the deletion of one of two items',
        arrive: ({ events }) => {
          events.emit(bulkChanged(item('i1', 'Milch'), item('i3', 'Eier')))
          events.emit(deleted('l1', 'i3', 5))
        },
      },
    ])('shows $name, but does not store the list', async ({ arrive }) => {
      const ctx = await neverLoaded()

      await arrive(ctx)
      await flushPromises()

      expect(names(ctx.store.itemsOf('l1'))).toEqual(['Milch'])
      expect(ctx.storage.items.l1).toBeUndefined()
    })

    it('leaves the whole list alone that another tab stored meanwhile', async () => {
      const { events, storage } = await neverLoaded()
      storage.items.l1 = [item('i1', 'Milch'), item('i3', 'Eier')]

      events.emit(changed(item('i4', 'Brot')))
      await flushPromises()

      expect(names(storage.items.l1)).toEqual(['Milch', 'Eier'])
    })

    it('stores the whole list, with what arrived before, once loading works', async () => {
      const { store, events, service, storage } = await neverLoaded()
      events.emit(changed(item('i1', 'Milch')))
      service.list.mockResolvedValueOnce([item('i1', 'Milch'), item('i3', 'Eier')])

      await store.load('l1')
      await flushPromises()
      expect(names(storage.items.l1 ?? [])).toEqual(['Milch', 'Eier'])

      events.emit(changed(item('i4', 'Brot')))
      await flushPromises()
      expect(names(storage.items.l1 ?? [])).toEqual(['Milch', 'Eier', 'Brot'])
    })

    it('keeps storing a list the device knows as empty', async () => {
      const { events, storage } = await neverLoaded(fakeStorage({ l1: [] }))

      events.emit(changed(item('i1', 'Milch')))
      await flushPromises()

      expect(names(storage.items.l1 ?? [])).toEqual(['Milch'])
    })

    it('keeps unsent changes over a restart, as they are in the outbox', async () => {
      const before = await neverLoaded()
      before.events.emit(changed(item('i1', 'Milch')))
      await before.store.create('l1', { name: 'Käse' })
      await before.store.setChecked('i1', true)
      const unsent = before.outbox.changes()
      expect(unsent).toHaveLength(2)

      const { store, outbox, service } = await restart(before)

      expect(outbox.changes()).toEqual(unsent)
      expect(names(store.itemsOf('l1'))).toEqual(['Käse'])

      // The check shows again as soon as the store has the item.
      service.list.mockResolvedValueOnce([item('i1', 'Milch')])
      await store.load('l1')
      expect(names(store.checkedItems('l1'))).toEqual(['Milch'])
      expect(names(store.openItems('l1'))).toEqual(['Käse'])
    })
  })

  it('writes nothing from a load of the previous user', async () => {
    const service = fakeService()
    const request = deferred<Item[]>()
    service.list.mockReturnValueOnce(request.promise)
    const storage = fakeStorage()
    const { store, user } = setup(service, ANNA, storage)

    void store.load('l1')
    await flushPromises()
    user.value = BEN
    await flushPromises()
    request.resolve([item('i1', 'Milch')])
    await flushPromises()

    expect(storage.writeItems).not.toHaveBeenCalled()
  })

  describe('pending changes', () => {
    async function loadedWithPendingChanges() {
      const service = fakeService([item('i1', 'Milch'), item('i2', 'Brot')])
      const storage = fakeStorage()
      const { store, events, outbox } = setup(service, ANNA, storage)
      await store.load('l1')
      await flushPromises()
      await store.setChecked('i1', true)
      return { store, events, storage, outbox }
    }

    it('never writes pending changes to the device until the server confirms them', async () => {
      const { store, events, storage, outbox } = await loadedWithPendingChanges()
      await store.create('l1', { name: 'Käse' })
      await store.startRemovingItem('i2')?.commit()
      // Another change makes the store write while everything is pending.
      events.emit(changed(later(item('i1', 'Milch'), 2, { name: 'Hafermilch' })))
      await flushPromises()

      expect(names(store.itemsOf('l1'))).toEqual(['Hafermilch', 'Käse'])
      expect(store.byId('i1')?.checked).toBe(true)
      expect(storedOf(storage)).toEqual([
        ['Hafermilch', false],
        ['Brot', false],
      ])

      outbox.answer({ kind: 'update', item: later(item('i1', 'Hafermilch', 'l1', true), 3) })
      outbox.answer({
        kind: 'create',
        item: { ...item('new-1', 'Käse'), createdAt: CREATED_LATER, serverSeq: 4 },
      })
      outbox.answer({ kind: 'remove' })
      await flushPromises()

      expect(storedOf(storage)).toEqual([
        ['Hafermilch', true],
        ['Käse', false],
      ])
    })

    it('never stores a pending change that the server refuses', async () => {
      const { events, storage, outbox } = await loadedWithPendingChanges()
      events.emit(changed(later(item('i2', 'Brot'), 2, { name: 'Roggenbrot' })))
      await flushPromises()
      expect(storage.writes.length).toBeGreaterThan(0)

      outbox.reject(new ApiError('FORBIDDEN', 403))
      await flushPromises()

      expect(storedOf(storage)).toEqual([
        ['Milch', false],
        ['Roggenbrot', false],
      ])
      for (const written of storage.writes) {
        expect(written.every((entry) => !entry.checked)).toBe(true)
      }
    })

    it('keeps a pending tap over a stored item when the load answers', async () => {
      const service = fakeService()
      const request = deferred<Item[]>()
      service.list.mockReturnValueOnce(request.promise)
      const storage = fakeStorage({ l1: [item('i1', 'Milch')] })
      const { store, outbox } = setup(service, ANNA, storage)

      void store.load('l1')
      await flushPromises()
      await store.setChecked('i1', true)
      request.resolve([item('i1', 'Milch')])
      await flushPromises()

      expect(store.statusOf('l1')).toBe('ready')
      expect(store.byId('i1')?.checked).toBe(true)
      expect(storedOf(storage)).toEqual([['Milch', false]])

      outbox.answer({ kind: 'update', item: later(item('i1', 'Milch', 'l1', true), 2) })
      await flushPromises()

      expect(store.byId('i1')?.checked).toBe(true)
      expect(storedOf(storage)).toEqual([['Milch', true]])
    })
  })

  describe('removals', () => {
    // A loaded and stored list: Milch (checked), Brot (open), Eier (checked).
    async function loadedWithChecked() {
      const service = fakeService([
        item('i1', 'Milch', 'l1', true),
        item('i2', 'Brot'),
        item('i3', 'Eier', 'l1', true),
      ])
      const storage = fakeStorage()
      const { store, events, outbox } = setup(service, ANNA, storage)
      await store.load('l1')
      await flushPromises()
      return { service, store, events, storage, outbox }
    }

    it('keeps the items of a pending removal until the server confirms them', async () => {
      const { store, events, storage, outbox } = await loadedWithChecked()

      const removal = store.startRemovingChecked('l1')
      // Another change makes the store write while the items are hidden.
      events.emit(changed(later(item('i2', 'Brot'), 2, { name: 'Roggenbrot' })))
      await flushPromises()

      expect(names(store.itemsOf('l1'))).toEqual(['Roggenbrot'])
      expect(storedOf(storage)).toEqual([
        ['Milch', true],
        ['Roggenbrot', false],
        ['Eier', true],
      ])

      await removal?.commit()
      await flushPromises()
      // Still stored while the outbox has not received the server answer yet.
      expect(storedOf(storage)).toEqual([
        ['Milch', true],
        ['Roggenbrot', false],
        ['Eier', true],
      ])

      outbox.answer({
        kind: 'removeChecked',
        deleted: [
          { itemId: 'i1', serverSeq: 10 },
          { itemId: 'i3', serverSeq: 11 },
        ],
      })
      await flushPromises()

      expect(storedOf(storage)).toEqual([['Roggenbrot', false]])
    })

    it('keeps the items stored when the removal is undone', async () => {
      const { store, events, storage } = await loadedWithChecked()

      const removal = store.startRemovingChecked('l1')
      removal?.undo()
      events.emit(changed(later(item('i2', 'Brot'), 2, { name: 'Roggenbrot' })))
      await flushPromises()

      expect(storedOf(storage)).toEqual([
        ['Milch', true],
        ['Roggenbrot', false],
        ['Eier', true],
      ])
    })

    it('removes a single item from the storage once the server confirmed it', async () => {
      const { store, storage, outbox } = await loadedWithChecked()

      await store.startRemovingItem('i2')?.commit()
      await flushPromises()
      expect(storedOf(storage)).toEqual([
        ['Milch', true],
        ['Brot', false],
        ['Eier', true],
      ])

      outbox.answer({ kind: 'remove' })
      await flushPromises()

      expect(storedOf(storage)).toEqual([
        ['Milch', true],
        ['Eier', true],
      ])
    })

    it('removes an item from the storage that is gone when it is checked', async () => {
      const { store, storage, outbox } = await loadedWithChecked()

      await store.setChecked('i2', true)
      outbox.reject(new ApiError('ITEM_NOT_FOUND', 404))
      await flushPromises()

      expect(storedOf(storage)).toEqual([
        ['Milch', true],
        ['Eier', true],
      ])
    })
  })
})

describe('items store: real outbox integration', () => {
  it('sends a create through the real outbox, shows it once and stores it', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const storage = fakeStorage()
    const outboxStorage = createRamOutboxStorage()
    const store = defineItemsStore(service, () => ANNA, createFakeServerEvents(), storage, {
      openOutbox: (options) =>
        createOutbox({
          ...options,
          storage: outboxStorage,
          items: service,
          locks: (_, fn) => fn(),
        }),
      clock: createClock('tab', () => NOW),
      newId: () => 'new-1',
    })()

    try {
      await store.load('l1')
      await store.create('l1', { name: 'Käse' })
      await flushPromises()

      expect(service.create).toHaveBeenCalledWith('l1', {
        id: 'new-1',
        name: 'Käse',
        sortKey: 'a1',
        clock: formatHLC(NOW, 0, 'tab'),
      })
      expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Käse'])
      expect(store.byId('new-1')?.serverSeq).toBe(1)
      expect(names(storage.items.l1 ?? [])).toEqual(['Milch', 'Käse'])
    } finally {
      store.$dispose()
    }
  })

  it('rolls back and reports a 400 update through the real outbox', async () => {
    const service = fakeService([item('i1', 'Milch')])
    service.update.mockRejectedValueOnce(new ApiError('ITEM_NAME_INVALID', 400))
    const outboxStorage = createRamOutboxStorage()
    const store = defineItemsStore(service, () => ANNA, createFakeServerEvents(), fakeStorage(), {
      openOutbox: (options) =>
        createOutbox({
          ...options,
          storage: outboxStorage,
          items: service,
          locks: (_, fn) => fn(),
        }),
      clock: createClock('tab', () => NOW),
    })()

    try {
      const rejections: ItemRejection[] = []
      store.onRejected((r) => rejections.push(r))
      await store.load('l1')

      await store.update('i1', { name: 'Bad' })
      await flushPromises()

      expect(store.byId('i1')?.name).toBe('Milch')
      expect(rejections).toEqual([{ kind: 'update', name: 'Milch', code: 'ITEM_NAME_INVALID' }])
    } finally {
      store.$dispose()
    }
  })

  it('sends a pending check before removeChecked through the real outbox', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const calls: string[] = []
    const checkAnswer = deferred<Item>()
    service.update.mockImplementationOnce(() => {
      calls.push('update')
      return checkAnswer.promise
    })
    service.removeChecked.mockImplementationOnce((_listId: string, ids: string[]) => {
      calls.push('removeChecked')
      return Promise.resolve(ids.map((itemId) => ({ itemId, serverSeq: 10 })))
    })
    const outboxStorage = createRamOutboxStorage()
    const locks = fakeLocks()
    const store = defineItemsStore(service, () => ANNA, createFakeServerEvents(), fakeStorage(), {
      openOutbox: (options) =>
        createOutbox({ ...options, storage: outboxStorage, items: service, locks }),
      clock: createClock('tab', () => NOW),
    })()

    try {
      await store.load('l1')
      await store.setChecked('i1', true)
      const removal = store.startRemovingChecked('l1')
      expect(names(removal?.items ?? [])).toEqual(['Milch'])
      expect(store.itemsOf('l1')).toEqual([])

      await removal?.commit()
      await flushPromises()
      expect(calls).toEqual(['update'])

      checkAnswer.resolve(later(item('i1', 'Milch', 'l1', true), 2))
      await vi.waitFor(() => expect(calls).toEqual(['update', 'removeChecked']))
      await flushPromises()

      expect(service.removeChecked).toHaveBeenCalledWith('l1', ['i1'])
      expect(store.itemsOf('l1')).toEqual([])
    } finally {
      store.$dispose()
    }
  })

  it('sends a held removeChecked from a new tab after the first tab closes without commit', async () => {
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Brot', 'l1', true)])
    const outboxStorage = createRamOutboxStorage()
    const locks = fakeLocks()
    const makeStore = () =>
      defineItemsStore(service, () => ANNA, createFakeServerEvents(), fakeStorage(), {
        openOutbox: (options) =>
          createOutbox({ ...options, storage: outboxStorage, items: service, locks }),
        clock: createClock('tab', () => NOW),
      })(createPinia())

    const tabA = makeStore()
    let tabB: ReturnType<typeof makeStore> | null = null
    try {
      await tabA.load('l1')
      tabA.startRemovingChecked('l1')
      await vi.waitFor(async () => expect(await outboxStorage.readOutbox(ANNA)).toHaveLength(1))
      await flushPromises()
      expect(service.removeChecked).not.toHaveBeenCalled()

      // Closing the tab releases the hold lock without sending from tab A.
      tabA.$dispose()
      await flushPromises()
      expect(service.removeChecked).not.toHaveBeenCalled()

      tabB = makeStore()
      await vi.waitFor(() => expect(service.removeChecked).toHaveBeenCalledWith('l1', ['i2']))
      expect(await outboxStorage.readOutbox(ANNA)).toEqual([])
    } finally {
      tabA.$dispose()
      tabB?.$dispose()
    }
  })

  it('sends a held single removal from a new tab after the first tab closes without commit', async () => {
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Brot')])
    const outboxStorage = createRamOutboxStorage()
    const locks = fakeLocks()
    const makeStore = () =>
      defineItemsStore(service, () => ANNA, createFakeServerEvents(), fakeStorage(), {
        openOutbox: (options) =>
          createOutbox({ ...options, storage: outboxStorage, items: service, locks }),
        clock: createClock('tab', () => NOW),
      })(createPinia())

    const tabA = makeStore()
    let tabB: ReturnType<typeof makeStore> | null = null
    try {
      await tabA.load('l1')
      tabA.startRemovingItem('i1')
      await vi.waitFor(async () => expect(await outboxStorage.readOutbox(ANNA)).toHaveLength(1))
      await flushPromises()
      expect(service.remove).not.toHaveBeenCalled()

      // Closing the tab releases the hold lock without sending from tab A.
      tabA.$dispose()
      await flushPromises()
      expect(service.remove).not.toHaveBeenCalled()

      tabB = makeStore()
      await vi.waitFor(() => expect(service.remove).toHaveBeenCalledWith('i1'))
      expect(await outboxStorage.readOutbox(ANNA)).toEqual([])
    } finally {
      tabA.$dispose()
      tabB?.$dispose()
    }
  })

  it('sends nothing on undo through the real outbox, even with a second sender', async () => {
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Brot', 'l1', true)])
    const outboxStorage = createRamOutboxStorage()
    const locks = fakeLocks()
    const store = defineItemsStore(service, () => ANNA, createFakeServerEvents(), fakeStorage(), {
      openOutbox: (options) =>
        createOutbox({ ...options, storage: outboxStorage, items: service, locks }),
      clock: createClock('tab', () => NOW),
    })(createPinia())
    const otherTab = createOutbox({
      storage: outboxStorage,
      items: service,
      userId: () => ANNA,
      locks,
    })

    try {
      await store.load('l1')
      const removal = store.startRemovingChecked('l1')
      await vi.waitFor(async () => expect(await outboxStorage.readOutbox(ANNA)).toHaveLength(1))
      otherTab.trigger()
      await flushPromises()
      expect(service.removeChecked).not.toHaveBeenCalled()

      removal?.undo()
      await vi.waitFor(async () => expect(await outboxStorage.readOutbox(ANNA)).toEqual([]))
      otherTab.trigger()
      await flushPromises()

      expect(service.removeChecked).not.toHaveBeenCalled()
      expect(names(store.checkedItems('l1'))).toEqual(['Brot'])
    } finally {
      store.$dispose()
      otherTab.stop()
    }
  })

  it('sends nothing on undo of a single removal through the real outbox, even with a second sender', async () => {
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Brot')])
    const outboxStorage = createRamOutboxStorage()
    const locks = fakeLocks()
    const store = defineItemsStore(service, () => ANNA, createFakeServerEvents(), fakeStorage(), {
      openOutbox: (options) =>
        createOutbox({ ...options, storage: outboxStorage, items: service, locks }),
      clock: createClock('tab', () => NOW),
    })(createPinia())
    const otherTab = createOutbox({
      storage: outboxStorage,
      items: service,
      userId: () => ANNA,
      locks,
    })

    try {
      await store.load('l1')
      const removal = store.startRemovingItem('i1')
      await vi.waitFor(async () => expect(await outboxStorage.readOutbox(ANNA)).toHaveLength(1))
      otherTab.trigger()
      await flushPromises()
      expect(service.remove).not.toHaveBeenCalled()

      removal?.undo()
      await vi.waitFor(async () => expect(await outboxStorage.readOutbox(ANNA)).toEqual([]))
      otherTab.trigger()
      await flushPromises()

      expect(service.remove).not.toHaveBeenCalled()
      expect(names(store.openItems('l1'))).toEqual(['Milch', 'Brot'])
    } finally {
      store.$dispose()
      otherTab.stop()
    }
  })

  it('sends a pending create and update before a held single removal through the real outbox', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const calls: string[] = []
    const createAnswer = deferred<Item>()
    const updateAnswer = deferred<Item>()
    service.create.mockImplementationOnce(() => {
      calls.push('create')
      return createAnswer.promise
    })
    service.update.mockImplementationOnce(() => {
      calls.push('update')
      return updateAnswer.promise
    })
    service.remove.mockImplementationOnce(() => {
      calls.push('remove')
      return Promise.resolve()
    })
    const outboxStorage = createRamOutboxStorage()
    const locks = fakeLocks()
    const store = defineItemsStore(service, () => ANNA, createFakeServerEvents(), fakeStorage(), {
      openOutbox: (options) =>
        createOutbox({ ...options, storage: outboxStorage, items: service, locks }),
      clock: createClock('tab', () => NOW),
      newId: () => 'new-1',
    })()

    try {
      await store.load('l1')
      await store.create('l1', { name: 'Käse' })
      await store.update('new-1', { quantity: 2 })
      const removal = store.startRemovingItem('new-1')
      expect(store.byId('new-1')).toBeUndefined()

      await removal?.commit()
      await flushPromises()
      expect(calls).toEqual(['create'])

      createAnswer.resolve({ ...item('new-1', 'Käse'), createdAt: CREATED_LATER, serverSeq: 2 })
      await vi.waitFor(() => expect(calls).toEqual(['create', 'update']))

      updateAnswer.resolve({
        ...item('new-1', 'Käse'),
        quantity: 2,
        createdAt: CREATED_LATER,
        serverSeq: 3,
      })
      await vi.waitFor(() => expect(calls).toEqual(['create', 'update', 'remove']))
      await flushPromises()

      expect(service.remove).toHaveBeenCalledWith('new-1')
      expect(store.byId('new-1')).toBeUndefined()
      expect(await outboxStorage.readOutbox(ANNA)).toEqual([])
    } finally {
      store.$dispose()
    }
  })

  it('wakes a retry-delayed outbox at once on ready', async () => {
    vi.useFakeTimers({ now: NOW })
    const service = fakeService([item('i1', 'Milch')])
    service.update.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
    const outboxStorage = createRamOutboxStorage()
    const events = createFakeServerEvents()
    const store = defineItemsStore(service, () => ANNA, events, fakeStorage(), {
      openOutbox: (options) =>
        createOutbox({
          ...options,
          storage: outboxStorage,
          items: service,
          locks: (_, fn) => fn(),
          random: () => 1,
        }),
      clock: createClock('tab', () => NOW),
    })()

    try {
      await store.load('l1')
      await store.setChecked('i1', true)
      await vi.advanceTimersByTimeAsync(0)

      // First try failed with NETWORK; outbox is now waiting for its retry timer.
      expect(service.update).toHaveBeenCalledTimes(1)
      expect(store.pendingCount).toBe(1)

      // Without advancing timers, ready wakes the outbox and sends at once.
      events.emit({ type: 'ready' })
      await vi.advanceTimersByTimeAsync(0)

      expect(service.update).toHaveBeenCalledTimes(2)
      expect(store.pendingCount).toBe(0)
      expect(await outboxStorage.readOutbox(ANNA)).toEqual([])
      expect(store.byId('i1')?.checked).toBe(true)
    } finally {
      store.$dispose()
      vi.useRealTimers()
    }
  })

  it('resumes an outbox paused by 401 on ready', async () => {
    vi.useFakeTimers({ now: NOW })
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Brot')])
    service.update.mockRejectedValueOnce(new ApiError('UNAUTHENTICATED', 401))
    const outboxStorage = createRamOutboxStorage()
    const events = createFakeServerEvents()
    const store = defineItemsStore(service, () => ANNA, events, fakeStorage(), {
      openOutbox: (options) =>
        createOutbox({
          ...options,
          storage: outboxStorage,
          items: service,
          locks: (_, fn) => fn(),
        }),
      clock: createClock('tab', () => NOW),
    })()

    try {
      await store.load('l1')
      await store.setChecked('i1', true)
      await vi.advanceTimersByTimeAsync(0)
      // Paused after 401: neither time nor another change resumes sending.
      await store.setChecked('i2', true)
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000)

      expect(service.update).toHaveBeenCalledTimes(1)
      expect(store.pendingCount).toBe(2)

      // Socket reaches ready (valid session): 401 pause ends and both changes send.
      events.emit({ type: 'ready' })
      await vi.advanceTimersByTimeAsync(0)

      expect(service.update).toHaveBeenCalledTimes(3)
      expect(store.pendingCount).toBe(0)
      expect(await outboxStorage.readOutbox(ANNA)).toEqual([])
      expect(store.byId('i1')?.checked).toBe(true)
      expect(store.byId('i2')?.checked).toBe(true)
    } finally {
      store.$dispose()
      vi.useRealTimers()
    }
  })

  it('keeps pending changes over a concurrent preload reload on ready', async () => {
    vi.useFakeTimers({ now: NOW })
    const milch = item('i1', 'Milch')
    const brot = item('i2', 'Brot')
    const service = fakeService([milch, brot])
    const outboxStorage = createRamOutboxStorage()
    const events = createFakeServerEvents()
    const store = defineItemsStore(service, () => ANNA, events, fakeStorage(), {
      openOutbox: (options) =>
        createOutbox({
          ...options,
          storage: outboxStorage,
          items: service,
          locks: (_, fn) => fn(),
          random: () => 1,
        }),
      clock: createClock('tab', () => NOW),
      newId: () => 'new-1',
    })()
    const stopPreload = installPreload(events, {
      userId: () => ANNA,
      connected: () => true,
      loadGroups: () => Promise.resolve(),
      groupIds: () => ['g1'],
      loadLists: () => Promise.resolve(),
      loadGroupItems: (groupId) => store.loadGroup(groupId),
      loadSuggestions: () => Promise.resolve(),
      reloadItems: (skip) => store.reloadLoaded(skip),
      recipesEnabled: () => false,
      syncRecipes: () => Promise.resolve(),
    })

    try {
      await store.load('l1')
      // Offline: first outbox try fails with NETWORK and waits in backoff.
      service.update.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
      await store.setChecked('i1', true)
      await store.create('l1', { name: 'Käse' })
      await store.startRemovingItem('i2')?.commit()
      await vi.advanceTimersByTimeAsync(0)
      expect(store.pendingCount).toBe(3)

      // On ready, loadGroup resolves first (with another member's rename + new item),
      // while the outbox writes are still in flight.
      const updateAnswer = deferred<Item>()
      const createAnswer = deferred<Item>()
      const removeAnswer = deferred<void>()
      service.update.mockReturnValueOnce(updateAnswer.promise)
      service.create.mockReturnValueOnce(createAnswer.promise)
      service.remove.mockReturnValueOnce(removeAnswer.promise)
      service.listGroup.mockResolvedValueOnce({
        listIds: ['l1'],
        items: [
          later(milch, 2, { name: 'Hafermilch' }),
          brot,
          { ...item('i3', 'Eier'), createdAt: '2026-01-01T11:00:00Z', serverSeq: 3 },
        ],
      })

      events.emit({ type: 'ready' })
      await vi.advanceTimersByTimeAsync(0)

      // Pending fields stay on top of the reloaded state; other member's changes appear.
      expect(names(store.itemsOf('l1'))).toEqual(['Hafermilch', 'Eier', 'Käse'])
      expect(store.byId('i1')).toMatchObject({ name: 'Hafermilch', checked: true })
      expect(store.byId('i2')).toBeUndefined()
      expect(store.pendingCount).toBe(3)

      // Outbox answers arrive one by one.
      updateAnswer.resolve(later(milch, 4, { name: 'Hafermilch', checked: true }))
      await vi.advanceTimersByTimeAsync(0)
      createAnswer.resolve({
        ...item('new-1', 'Käse'),
        createdAt: CREATED_LATER,
        serverSeq: 5,
      })
      await vi.advanceTimersByTimeAsync(0)
      removeAnswer.resolve()
      await vi.advanceTimersByTimeAsync(0)

      expect(names(store.itemsOf('l1'))).toEqual(['Hafermilch', 'Eier', 'Käse'])
      expect(store.byId('i1')).toMatchObject({ name: 'Hafermilch', checked: true, serverSeq: 4 })
      expect(store.byId('new-1')?.serverSeq).toBe(5)
      expect(store.pendingCount).toBe(0)
    } finally {
      stopPreload()
      store.$dispose()
      vi.useRealTimers()
    }
  })

  it('keeps settled outbox changes when an older concurrent loadGroup answers later', async () => {
    vi.useFakeTimers({ now: NOW })
    const milch = item('i1', 'Milch')
    const brot = item('i2', 'Brot')
    const service = fakeService([milch, brot])
    const outboxStorage = createRamOutboxStorage()
    const events = createFakeServerEvents()
    const store = defineItemsStore(service, () => ANNA, events, fakeStorage(), {
      openOutbox: (options) =>
        createOutbox({
          ...options,
          storage: outboxStorage,
          items: service,
          locks: (_, fn) => fn(),
          random: () => 1,
        }),
      clock: createClock('tab', () => NOW),
      newId: () => 'new-1',
    })()
    const stopPreload = installPreload(events, {
      userId: () => ANNA,
      connected: () => true,
      loadGroups: () => Promise.resolve(),
      groupIds: () => ['g1'],
      loadLists: () => Promise.resolve(),
      loadGroupItems: (groupId) => store.loadGroup(groupId),
      loadSuggestions: () => Promise.resolve(),
      reloadItems: (skip) => store.reloadLoaded(skip),
      recipesEnabled: () => false,
      syncRecipes: () => Promise.resolve(),
    })

    try {
      await store.load('l1')
      service.update.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
      await store.setChecked('i1', true)
      await store.create('l1', { name: 'Käse' })
      await store.startRemovingItem('i2')?.commit()
      await vi.advanceTimersByTimeAsync(0)

      // On ready, loadGroup stays in flight while the outbox settles all three changes first.
      const groupAnswer = deferred<GroupItemList>()
      service.listGroup.mockReturnValueOnce(groupAnswer.promise)
      service.update.mockResolvedValueOnce(later(milch, 4, { checked: true }))
      service.create.mockResolvedValueOnce({
        ...item('new-1', 'Käse'),
        createdAt: CREATED_LATER,
        serverSeq: 5,
      })

      events.emit({ type: 'ready' })
      await vi.advanceTimersByTimeAsync(0)
      expect(store.pendingCount).toBe(0)

      // Now the older loadGroup snapshot (predating all three writes) resolves.
      groupAnswer.resolve({ listIds: ['l1'], items: [milch, brot] })
      await vi.advanceTimersByTimeAsync(0)

      expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Käse'])
      expect(store.byId('i1')).toMatchObject({ checked: true, serverSeq: 4 })
      expect(store.byId('new-1')?.serverSeq).toBe(5)
      expect(store.byId('i2')).toBeUndefined()
    } finally {
      stopPreload()
      store.$dispose()
      vi.useRealTimers()
    }
  })
})

describe('items store: pendingCount and isPending', () => {
  it('counts outbox entries (not items) and drops them on answer and rejection', async () => {
    const milch = item('i1', 'Milch')
    const brot = item('i2', 'Brot')
    const { store, outbox } = setup(fakeService([milch, brot]))
    await store.load('l1')

    expect(store.pendingCount).toBe(0)
    expect(store.isPending('i1')).toBe(false)
    expect(store.isPending('i2')).toBe(false)

    // Two changes on the same item count as two pending entries.
    await store.update('i1', { name: 'Hafermilch' })
    await store.update('i1', { quantity: 2, unit: 'l' })
    await store.create('l1', { name: 'Olivenöl' })

    expect(store.pendingCount).toBe(3)
    expect(store.isPending('i1')).toBe(true)
    expect(store.isPending('new-1')).toBe(true)
    expect(store.isPending('i2')).toBe(false)

    outbox.answer({ kind: 'update', item: later(milch, 2, { name: 'Hafermilch' }) })
    await flushPromises()
    expect(store.pendingCount).toBe(2)
    expect(store.isPending('i1')).toBe(true)

    outbox.reject(new ApiError('ITEM_QUANTITY_INVALID', 400))
    await flushPromises()
    expect(store.pendingCount).toBe(1)
    expect(store.isPending('i1')).toBe(false)
    expect(store.isPending('new-1')).toBe(true)

    outbox.answer({ kind: 'create', item: item('new-1', 'Olivenöl') })
    await flushPromises()
    expect(store.pendingCount).toBe(0)
    expect(store.isPending('new-1')).toBe(false)
  })

  it('never double-counts while a write is being stored into the outbox', async () => {
    const { store } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    const writing = store.update('i1', { name: 'Hafermilch' })
    expect(store.pendingCount).toBe(1)
    expect(store.isPending('i1')).toBe(true)

    await writing
    expect(store.pendingCount).toBe(1)
    expect(store.isPending('i1')).toBe(true)
  })

  it('tracks entries added and sent by another tab', async () => {
    const { store, outbox } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    const entry = outbox.fromOtherTab({
      kind: 'update',
      itemId: 'i1',
      change: { name: 'Hafermilch', clock: formatHLC(NOW, 1, 'other') },
    })
    await flushPromises()

    expect(store.pendingCount).toBe(1)
    expect(store.isPending('i1')).toBe(true)

    outbox.leaveFromOtherTab(entry.seq)
    await flushPromises()

    expect(store.pendingCount).toBe(0)
    expect(store.isPending('i1')).toBe(false)
  })

  it('counts held removeChecked entries until undo or server answer, without marking unchecked items pending', async () => {
    const milch = item('i1', 'Milch', 'l1', true)
    const brot = item('i2', 'Brot', 'l1', true)
    const { store, events, outbox } = setup(fakeService([milch, brot]))
    await store.load('l1')

    const removal = store.startRemovingChecked('l1')
    expect(store.pendingCount).toBe(1)
    await flushPromises()
    expect(store.pendingCount).toBe(1)

    // Another member unchecks Milch while removeChecked is still waiting:
    // Milch reappears open and has no pending change of its own.
    events.emit(changed(later(milch, 2, { checked: false, checkedBy: null, checkedAt: null })))
    expect(store.isPending('i1')).toBe(false)

    removal?.undo()
    expect(store.pendingCount).toBe(0)
    await flushPromises()
    expect(store.pendingCount).toBe(0)

    const second = store.startRemovingChecked('l1')
    await second?.commit()
    expect(store.pendingCount).toBe(1)

    outbox.answer({ kind: 'removeChecked', deleted: [{ itemId: 'i2', serverSeq: 3 }] })
    await flushPromises()
    expect(store.pendingCount).toBe(0)
  })

  it('counts held single removals once until undo or server answer', async () => {
    const fake = createFakeOutbox()
    const storedGate = deferred<void>()
    const store = defineItemsStore(
      fakeService([item('i1', 'Milch')]),
      () => ANNA,
      createFakeServerEvents(),
      fakeStorage(),
      {
        openOutbox(options) {
          const box = fake.open(options)
          return {
            ...box,
            enqueueHeld(changes) {
              const held = box.enqueueHeld(changes)
              return { ...held, stored: storedGate.promise }
            },
          }
        },
      },
    )()
    await store.load('l1')

    const removal = store.startRemovingItem('i1')
    // Both local and stored contain the held entry while storing is pending: counted once.
    expect(store.pendingCount).toBe(1)
    expect(store.isPending('i1')).toBe(true)
    await flushPromises()
    expect(store.pendingCount).toBe(1)

    storedGate.resolve()
    await flushPromises()
    expect(store.pendingCount).toBe(1)

    removal?.undo()
    expect(store.pendingCount).toBe(0)
    expect(store.isPending('i1')).toBe(false)
    await flushPromises()
    expect(store.pendingCount).toBe(0)

    const second = store.startRemovingItem('i1')
    await second?.commit()
    expect(store.pendingCount).toBe(1)

    fake.answer({ kind: 'remove' })
    await flushPromises()
    expect(store.pendingCount).toBe(0)
    expect(store.isPending('i1')).toBe(false)
  })

  it('clears pendingCount and isPending when signing out or switching users', async () => {
    const { store, user } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')
    await store.update('i1', { name: 'Hafermilch' })
    expect(store.pendingCount).toBe(1)
    expect(store.isPending('i1')).toBe(true)

    user.value = null
    await flushPromises()
    expect(store.pendingCount).toBe(0)
    expect(store.isPending('i1')).toBe(false)
  })
})

describe('items store: heldCount', () => {
  it('counts the entries of a removal until commit, then they are only pending', async () => {
    const { store, outbox } = setup(
      fakeService([item('i1', 'Milch', 'l1', true), item('i2', 'Brot')]),
    )
    await store.load('l1')
    await store.update('i2', { name: 'Vollkornbrot' })

    const removal = store.startRemovingItem('i1')
    expect(store.heldCount).toBe(1)
    await flushPromises()
    expect(store.heldCount).toBe(1)
    expect(store.pendingCount).toBe(2)

    await removal?.commit()
    expect(store.heldCount).toBe(0)
    expect(store.pendingCount).toBe(2)

    outbox.answer({ kind: 'update', item: later(item('i2', 'Vollkornbrot'), 2) })
    outbox.answer({ kind: 'remove' })
    await flushPromises()
    expect(store.heldCount).toBe(0)
    expect(store.pendingCount).toBe(0)
  })

  it('counts every block of a removal of checked items until undo', async () => {
    const many = Array.from({ length: MAX_REMOVE_CHECKED + 1 }, (_, n) =>
      item(`i${String(n).padStart(4, '0')}`, `Artikel ${n}`, 'l1', true),
    )
    const { store } = setup(fakeService(many))
    await store.load('l1')

    const removal = store.startRemovingChecked('l1')
    await flushPromises()
    expect(store.heldCount).toBe(2)
    expect(store.pendingCount).toBe(2)

    removal?.undo()
    // Both fall in the same tick: if pendingCount fell later, the sync cloud
    // would see changes being sent for a moment and start its slow-send timer.
    expect(store.heldCount).toBe(0)
    expect(store.pendingCount).toBe(0)
    await flushPromises()
    expect(store.heldCount).toBe(0)
    expect(store.pendingCount).toBe(0)
  })

  it('does not count the shared hold of a reorder with several keys', async () => {
    const { store } = setup(
      fakeService([
        { ...item('i1', 'Milch'), sortKey: 'a0' },
        { ...item('i2', 'Brot'), sortKey: 'a1' },
        { ...item('i3', 'Eier'), sortKey: 'a1' },
        { ...item('i4', 'Käse'), sortKey: 'a2' },
      ]),
    )
    await store.load('l1')

    const reordering = store.reorder('l1', 'i4', 2)
    expect(store.heldCount).toBe(0)
    await reordering
    expect(store.pendingCount).toBe(2)
    expect(store.heldCount).toBe(0)
  })

  it('is 0 after a user switch, also when the removal is committed later', async () => {
    const { store, user } = setup(fakeService([item('i1', 'Milch', 'l1', true)]))
    await store.load('l1')
    const removal = store.startRemovingItem('i1')
    await flushPromises()
    expect(store.heldCount).toBe(1)

    user.value = BEN
    await flushPromises()
    expect(store.heldCount).toBe(0)

    await removal?.commit()
    expect(store.heldCount).toBe(0)
  })
})

describe('items store: moving an item', () => {
  // i1 in l1 and i2 in l2, both lists loaded, both with the key a0. In the
  // answers below a moved i1 keeps it, so it sorts before i2 by ID.
  async function twoLists(storage = fakeStorage()) {
    const service = fakeService([
      item('i1', 'Milch'),
      { ...item('i2', 'Nägel', 'l2'), createdAt: CREATED_LATER },
    ])
    const ctx = setup(service, ANNA, storage)
    await ctx.store.load('l1')
    await ctx.store.load('l2')
    return { ...ctx, service }
  }
  const moved = (serverSeq: number, change: Partial<Item> = {}) =>
    later(item('i1', 'Milch'), serverSeq, { listId: 'l2', ...change })

  it('shows the item in the target list at once, as pending', async () => {
    const { store, outbox } = await twoLists()

    await store.update('i1', { listId: 'l2', note: 'fettarm' })

    // The key at the end of the target list comes with the move.
    expect(outbox.changes()).toEqual([
      {
        kind: 'update',
        itemId: 'i1',
        change: {
          listId: 'l2',
          note: 'fettarm',
          sortKey: 'a1',
          clock: formatHLC(NOW, 0, 'tab'),
        },
      },
    ])
    expect(store.itemsOf('l1')).toEqual([])
    expect(names(store.itemsOf('l2'))).toEqual(['Nägel', 'Milch'])
    expect(store.byId('i1')).toMatchObject({ listId: 'l2', note: 'fettarm' })
    expect(store.isPending('i1')).toBe(true)
  })

  it('takes the answer into the target list and writes both lists to the device', async () => {
    const storage = fakeStorage()
    const { store, outbox } = await twoLists(storage)

    await store.update('i1', { listId: 'l2' })
    outbox.answer({ kind: 'update', item: moved(2) })
    await flushPromises()

    expect(store.itemsOf('l1')).toEqual([])
    expect(names(store.itemsOf('l2'))).toEqual(['Milch', 'Nägel'])
    expect(store.isPending('i1')).toBe(false)
    expect(storage.items.l1).toEqual([])
    expect(storage.items.l2?.map((i) => i.id)).toEqual(['i1', 'i2'])
  })

  it.each(['LIST_ARCHIVED', 'LIST_NOT_FOUND'])(
    'puts the item back with all fields and reports a move on %s',
    async (code) => {
      const { store, outbox } = await twoLists()
      const rejections: ItemRejection[] = []
      store.onRejected((r) => rejections.push(r))

      await store.update('i1', { listId: 'l2', name: 'Hafermilch' })
      outbox.reject(new ApiError(code, code === 'LIST_ARCHIVED' ? 409 : 404))
      await flushPromises()

      expect(store.byId('i1')).toMatchObject({ listId: 'l1', name: 'Milch' })
      expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
      expect(names(store.itemsOf('l2'))).toEqual(['Nägel'])
      expect(rejections).toEqual([{ kind: 'move', name: 'Milch', code }])
    },
  )

  it('moves the item on an event of another member', async () => {
    const { store, events } = await twoLists()

    events.emit(changed(moved(2)))

    expect(store.itemsOf('l1')).toEqual([])
    expect(names(store.itemsOf('l2'))).toEqual(['Milch', 'Nägel'])
  })

  it('takes the item out when it moves to a list that is not loaded', async () => {
    const { store, events } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    events.emit(changed(later(item('i1', 'Milch'), 2, { listId: 'l9' })))

    expect(store.itemsOf('l1')).toEqual([])
    expect(store.byId('i1')).toBeUndefined()
    expect(store.isDeleted('i1')).toBe(false)
  })

  it('drops an outdated move event', async () => {
    const { store, events } = await twoLists()
    events.emit(changed(later(item('i1', 'Milch'), 3, { name: 'Hafermilch' })))

    events.emit(changed(moved(2)))

    expect(names(store.itemsOf('l1'))).toEqual(['Hafermilch'])
    expect(names(store.itemsOf('l2'))).toEqual(['Nägel'])
  })

  it('does not count a moved item as deleted when the old list loads again', async () => {
    const { store, events, service } = await twoLists()
    events.emit(changed(moved(2)))
    service.list.mockResolvedValueOnce([])

    await store.load('l1')
    events.emit(changed(moved(3, { name: 'Hafermilch' })))

    expect(store.isDeleted('i1')).toBe(false)
    expect(names(store.itemsOf('l2'))).toEqual(['Hafermilch', 'Nägel'])
  })

  it('does not bring a moved item back with an outdated answer of the old list', async () => {
    const { store, outbox, service } = await twoLists()
    const request = deferred<Item[]>()
    service.list.mockReturnValueOnce(request.promise)
    const loading = store.load('l1')

    await store.update('i1', { listId: 'l2' })
    outbox.answer({ kind: 'update', item: moved(2) })
    await flushPromises()
    request.resolve([item('i1', 'Milch')])
    await loading

    expect(store.itemsOf('l1')).toEqual([])
    expect(names(store.itemsOf('l2'))).toEqual(['Milch', 'Nägel'])
  })

  it('takes the old copy out when the target list loads a newer state', async () => {
    const storage = fakeStorage()
    const { store, service } = await twoLists(storage)
    service.list.mockResolvedValueOnce([
      moved(2),
      { ...item('i2', 'Nägel', 'l2'), createdAt: CREATED_LATER },
    ])

    await store.load('l2')
    await flushPromises()

    expect(store.itemsOf('l1')).toEqual([])
    expect(names(store.itemsOf('l2'))).toEqual(['Milch', 'Nägel'])
    expect(storage.items.l1).toEqual([])
  })

  it('does not count a moved item as deleted when loadGroup lists the old list first', async () => {
    const { store, service } = await twoLists()
    service.listGroup.mockResolvedValueOnce({
      listIds: ['l1', 'l2'],
      items: [moved(2), { ...item('i2', 'Nägel', 'l2'), createdAt: CREATED_LATER }],
    })

    await store.loadGroup('g1')

    expect(store.isDeleted('i1')).toBe(false)
    expect(store.itemsOf('l1')).toEqual([])
    expect(names(store.itemsOf('l2'))).toEqual(['Milch', 'Nägel'])
  })

  it('does not show a moved item twice from the stored items of the old list', async () => {
    const service = fakeService([moved(2)])
    const request = deferred<Item[]>()
    const storage = fakeStorage({ l1: [item('i1', 'Milch')] })
    const { store } = setup(service, ANNA, storage)
    await store.load('l2')
    service.list.mockReturnValueOnce(request.promise)

    void store.load('l1')
    await flushPromises()

    expect(store.itemsOf('l1')).toEqual([])
    expect(names(store.itemsOf('l2'))).toEqual(['Milch'])
    request.resolve([])
  })

  it('deletes a moved item on a deletion with its old list', async () => {
    const { store, events } = await twoLists()
    events.emit(changed(moved(2)))

    events.emit(deleted('l1', 'i1', 3))

    expect(store.byId('i1')).toBeUndefined()
    expect(names(store.itemsOf('l2'))).toEqual(['Nägel'])
    expect(store.isDeleted('i1')).toBe(true)
  })

  it('shows a created item that is moved before the answer in the target list', async () => {
    const { store } = await twoLists()

    await store.create('l1', { name: 'Käse' })
    await store.update('new-1', { listId: 'l2' })

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
    expect(names(store.itemsOf('l2'))).toContain('Käse')
  })

  it('tells a deleted item from a moved one', async () => {
    const { store, events } = await twoLists()

    events.emit(changed(moved(2)))
    expect(store.isDeleted('i1')).toBe(false)

    events.emit(deleted('l2', 'i2', 2))
    expect(store.isDeleted('i2')).toBe(true)
  })

  it('counts an item that a pending removal hides as deleted', async () => {
    const service = fakeService([
      item('i1', 'Milch'),
      item('i2', 'Brot', 'l1', true),
      item('i3', 'Eier'),
      item('i4', 'Käse', 'l1', true),
    ])
    const { store, outbox } = setup(service)
    await store.load('l1')

    store.startRemovingItem('i1')
    store.startRemovingChecked('l1')
    await store.startRemovingItem('i3')?.commit()
    await flushPromises()

    expect(store.isDeleted('i1')).toBe(true)
    expect(store.isDeleted('i2')).toBe(true)
    expect(store.isDeleted('i3')).toBe(true)

    // A removeChecked hides an item only while it is checked.
    outbox.fromOtherTab({ kind: 'update', itemId: 'i4', change: { checked: false } })
    await flushPromises()
    expect(store.isDeleted('i4')).toBe(false)
  })

  it('keeps an item moved to an unloaded list when loadGroup fails and the old list loads first', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, events } = setup(service)
    await store.load('l1')

    // Move event l1 -> l2 was missed; loadGroup fails, fallback loads l1 alone.
    service.listGroup.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK, 0))
    expect(await store.loadGroup('g1')).toBeNull()

    service.list.mockResolvedValueOnce([])
    await store.load('l1')
    expect(store.itemsOf('l1')).toEqual([])

    service.list.mockResolvedValueOnce([moved(2)])
    await store.load('l2')
    expect(names(store.itemsOf('l2'))).toEqual(['Milch'])
    expect(store.isDeleted('i1')).toBe(false)

    events.emit(changed(moved(3, { name: 'Hafermilch' })))
    expect(names(store.itemsOf('l2'))).toEqual(['Hafermilch'])
  })

  it('keeps an item moved between loaded lists when loadGroup fails and reloadLoaded answers the old list first', async () => {
    const { store, service } = await twoLists()

    // Move event l1 -> l2 was missed; loadGroup fails, reloadLoaded reloads l1 and l2.
    service.listGroup.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK, 0))
    expect(await store.loadGroup('g1')).toBeNull()

    const l1Answer = deferred<Item[]>()
    const l2Answer = deferred<Item[]>()
    service.list.mockImplementation((listId: string) =>
      listId === 'l1' ? l1Answer.promise : l2Answer.promise,
    )

    store.reloadLoaded()
    l1Answer.resolve([])
    await flushPromises()

    l2Answer.resolve([moved(2), { ...item('i2', 'Nägel', 'l2'), createdAt: CREATED_LATER }])
    await flushPromises()

    expect(store.itemsOf('l1')).toEqual([])
    expect(names(store.itemsOf('l2'))).toEqual(['Milch', 'Nägel'])
    expect(store.isDeleted('i1')).toBe(false)
  })

  it('does not bring back an item moved to an unloaded list when an in-flight load of the old list resolves', async () => {
    const movedToUnloaded = later(item('i1', 'Milch'), 2, { listId: 'l9' })
    const service = fakeService([item('i1', 'Milch')])
    const { store, events } = setup(service)
    await store.load('l1')

    const staleLoad = deferred<Item[]>()
    service.list.mockReturnValueOnce(staleLoad.promise)
    const loading = store.load('l1')

    events.emit(changed(movedToUnloaded))
    expect(store.itemsOf('l1')).toEqual([])

    staleLoad.resolve([item('i1', 'Milch')])
    await loading
    expect(store.itemsOf('l1')).toEqual([])

    // Next load of l1 returns [] and must not tombstone i1.
    service.list.mockResolvedValueOnce([])
    await store.load('l1')

    service.list.mockResolvedValueOnce([movedToUnloaded])
    await store.load('l9')
    expect(names(store.itemsOf('l9'))).toEqual(['Milch'])
    expect(store.isDeleted('i1')).toBe(false)
  })

  it('does not bring back an item moved to an unloaded list when restore of the old list resolves', async () => {
    const movedToUnloaded = later(item('i1', 'Milch'), 2, { listId: 'l9' })
    const readL1 = deferred<Item[] | null>()
    const storage = fakeStorage({ l1: [item('i1', 'Milch')] })
    storage.readItems.mockReturnValueOnce(readL1.promise)

    const loadL1 = deferred<Item[]>()
    const service = fakeService()
    service.list.mockReturnValueOnce(loadL1.promise)
    const { store, events } = setup(service, ANNA, storage)

    const loading = store.load('l1')
    events.emit(changed(movedToUnloaded))

    readL1.resolve([item('i1', 'Milch')])
    await flushPromises()
    expect(store.itemsOf('l1')).toEqual([])

    loadL1.resolve([])
    await loading

    service.list.mockResolvedValueOnce([movedToUnloaded])
    await store.load('l9')
    expect(names(store.itemsOf('l9'))).toEqual(['Milch'])
    expect(store.isDeleted('i1')).toBe(false)
  })

  it('drops a late event for the old list after the item moved to an unloaded list', async () => {
    const movedToUnloaded = later(item('i1', 'Milch'), 2, { listId: 'l9' })
    const { store, events } = setup(fakeService([item('i1', 'Milch')]))
    await store.load('l1')

    events.emit(changed(movedToUnloaded))
    events.emit(changed(item('i1', 'Milch')))

    expect(store.itemsOf('l1')).toEqual([])
    expect(store.isDeleted('i1')).toBe(false)
  })

  it('accepts a newer event or answer in another list after the item vanished from a load', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, events, outbox } = setup(service)
    await store.load('l1')

    // Missed move l1 -> l2; load(l1) marks i1 as missingFrom l1.
    service.list.mockResolvedValueOnce([])
    await store.load('l1')
    expect(store.isDeleted('i1')).toBe(true)

    // Live event for unloaded target list l2 with higher serverSeq promotes to seenElsewhere.
    events.emit(changed(moved(3, { name: 'Hafermilch' })))
    expect(store.isDeleted('i1')).toBe(false)

    service.list.mockResolvedValueOnce([moved(3, { name: 'Hafermilch' })])
    await store.load('l2')
    expect(names(store.itemsOf('l2'))).toEqual(['Hafermilch'])

    // Also works when an own outbox answer arrives for a loaded target list after missingFrom.
    await store.update('i1', { listId: 'l1', name: 'Sojamilch' })
    service.list.mockResolvedValueOnce([])
    await store.load('l2')
    expect(store.isDeleted('i1')).toBe(true)

    outbox.answer({ kind: 'update', item: later(item('i1', 'Sojamilch', 'l1'), 4) })
    await flushPromises()
    expect(store.isDeleted('i1')).toBe(false)
    expect(names(store.itemsOf('l1'))).toEqual(['Sojamilch'])
  })

  it('recovers an item moved back to the original list on a fresh load with higher serverSeq', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store } = setup(service)
    await store.load('l1')

    service.list.mockResolvedValueOnce([])
    await store.load('l1')
    expect(store.isDeleted('i1')).toBe(true)

    // Item was moved l1 -> l2 -> l1 on the server (serverSeq: 3).
    service.list.mockResolvedValueOnce([later(item('i1', 'Milch', 'l1'), 3)])
    await store.load('l1')

    expect(names(store.itemsOf('l1'))).toEqual(['Milch'])
    expect(store.isDeleted('i1')).toBe(false)
  })

  it('lets explicit itemDeleted override both seenElsewhere and missingFrom with a hard tombstone', async () => {
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Brot')])
    const { store, events } = setup(service)
    await store.load('l1')

    // i1 -> seenElsewhere (unloaded l9)
    events.emit(changed(later(item('i1', 'Milch'), 2, { listId: 'l9' })))
    // i2 -> missingFrom (vanished from l1 load)
    service.list.mockResolvedValueOnce([])
    await store.load('l1')
    expect(store.isDeleted('i1')).toBe(false)
    expect(store.isDeleted('i2')).toBe(true)

    events.emit(deleted('l9', 'i1', 3))
    events.emit(deleted('l1', 'i2', 3))
    expect(store.isDeleted('i1')).toBe(true)
    expect(store.isDeleted('i2')).toBe(true)

    // Hard tombstones block even higher serverSeq in another list (event and load).
    events.emit(changed(later(item('i1', 'Milch', 'l2'), 10)))
    events.emit(changed(later(item('i2', 'Brot', 'l2'), 10)))
    service.list.mockResolvedValueOnce([
      later(item('i1', 'Milch', 'l2'), 10),
      later(item('i2', 'Brot', 'l2'), 10),
    ])
    await store.load('l2')

    expect(store.itemsOf('l2')).toEqual([])
    expect(store.isDeleted('i1')).toBe(true)
    expect(store.isDeleted('i2')).toBe(true)
  })

  it('drops a late event for the same list after the item vanished from a load', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, events } = setup(service)
    await store.load('l1')

    service.list.mockResolvedValueOnce([])
    await store.load('l1')

    events.emit(changed(later(item('i1', 'Hafermilch', 'l1'), 5)))
    expect(store.itemsOf('l1')).toEqual([])
    expect(store.isDeleted('i1')).toBe(true)
  })

  it('does not revive an item in missingFrom from IndexedDB restore of another list', async () => {
    const storage = fakeStorage({ l2: [later(item('i1', 'Milch', 'l2'), 2)] })
    const service = fakeService([item('i1', 'Milch')])
    const { store } = setup(service, ANNA, storage)
    await store.load('l1')

    service.list.mockResolvedValueOnce([])
    await store.load('l1')
    expect(store.isDeleted('i1')).toBe(true)

    const loadL2 = deferred<Item[]>()
    service.list.mockReturnValueOnce(loadL2.promise)
    const loadingL2 = store.load('l2')
    await flushPromises()

    expect(store.itemsOf('l2')).toEqual([])
    expect(store.isDeleted('i1')).toBe(true)
    loadL2.resolve([])
    await loadingL2
  })

  it('restores stored items of an unloaded list after a live event for that same list', async () => {
    const storage = fakeStorage({ l9: [item('x1', 'Milch', 'l9')] })
    const service = fakeService()
    const { store, events } = setup(service, ANNA, storage)

    events.emit(changed(later(item('x1', 'Hafermilch', 'l9'), 2)))
    service.list.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK, 0))
    await store.load('l9')
    await flushPromises()

    expect(names(store.itemsOf('l9'))).toEqual(['Milch'])
  })

  it('keeps an item moved to an unloaded list during loadGroup and reloads that list', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, events } = setup(service)
    await store.load('l1')

    const groupAnswer = deferred<GroupItemList>()
    service.listGroup.mockReturnValueOnce(groupAnswer.promise)
    const loadingGroup = store.loadGroup('g1')

    // Move to unloaded l2 happens while loadGroup is in flight (seenAt > startedAt).
    const movedItem = moved(2, { name: 'Hafermilch' })
    events.emit(changed(movedItem))
    expect(store.itemsOf('l1')).toEqual([])

    const reloadL2 = deferred<Item[]>()
    service.list.mockReturnValueOnce(reloadL2.promise)

    // Stale loadGroup answer still lists i1 in l1 and nothing in l2.
    groupAnswer.resolve({ listIds: ['l1', 'l2'], items: [item('i1', 'Milch', 'l1')] })
    await loadingGroup

    // Stale l1 entry was skipped, sweep skipped l2 because seenAt > startedAt, and l2 reload started.
    expect(store.itemsOf('l1')).toEqual([])
    expect(store.isDeleted('i1')).toBe(false)
    expect(service.list).toHaveBeenCalledWith('l2')

    reloadL2.resolve([movedItem])
    await flushPromises()

    expect(names(store.itemsOf('l2'))).toEqual(['Hafermilch'])
    expect(store.isDeleted('i1')).toBe(false)
  })

  it('skips seenElsewhere sweep in loadGroup when another list in the answer carries the item', async () => {
    const service = fakeService()
    const { store, events } = setup(service)

    // Item was seen in unloaded l2 (seenAt < loadGroup startedAt), then moved to l3 (missed event).
    events.emit(changed(later(item('i1', 'Milch', 'l2'), 2)))
    service.listGroup.mockResolvedValueOnce({
      listIds: ['l2', 'l3'],
      items: [later(item('i1', 'Milch', 'l3'), 3)],
    })

    await store.loadGroup('g1')

    expect(store.itemsOf('l2')).toEqual([])
    expect(names(store.itemsOf('l3'))).toEqual(['Milch'])
    expect(store.isDeleted('i1')).toBe(false)
  })

  it('transitions seenElsewhere to missingFrom when loading that list no longer contains the item', async () => {
    const service = fakeService([item('i1', 'Milch')])
    const { store, events } = setup(service)
    await store.load('l1')

    events.emit(changed(later(item('i1', 'Milch'), 2, { listId: 'l9' })))
    expect(store.isDeleted('i1')).toBe(false)

    // Item was deleted or moved away from l9 (event missed); l9 loads empty.
    service.list.mockResolvedValueOnce([])
    await store.load('l9')
    expect(store.isDeleted('i1')).toBe(true)

    // Late event for l9 is dropped.
    events.emit(changed(later(item('i1', 'Milch', 'l9'), 5)))
    expect(store.itemsOf('l9')).toEqual([])
    expect(store.isDeleted('i1')).toBe(true)

    // A newer state in another list still wins (proves another move).
    service.list.mockResolvedValueOnce([moved(3)])
    await store.load('l2')
    expect(names(store.itemsOf('l2'))).toEqual(['Milch'])
    expect(store.isDeleted('i1')).toBe(false)
  })

  it('clears seenElsewhere and missingFrom on user switch', async () => {
    const service = fakeService([item('i1', 'Milch'), item('i2', 'Brot')])
    const { store, user, events } = setup(service)
    await store.load('l1')

    // i1 -> seenElsewhere (seq 2 in l9), i2 -> missingFrom (seq 1 in l1)
    events.emit(changed(later(item('i1', 'Milch'), 2, { listId: 'l9' })))
    service.list.mockResolvedValueOnce([])
    await store.load('l1')
    expect(store.isDeleted('i2')).toBe(true)

    user.value = BEN
    await flushPromises()
    expect(store.isDeleted('i2')).toBe(false)

    service.list.mockResolvedValueOnce([item('i1', 'Milch'), item('i2', 'Brot')])
    await store.load('l1')
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Brot'])
  })
})

describe('items store: shared order', () => {
  // Milch a0, Brot a1, Eier a2, Käse a3 in l1; Nägel a0 in l2.
  async function keyed() {
    const service = fakeService([
      { ...item('i1', 'Milch'), sortKey: 'a0' },
      { ...item('i2', 'Brot'), sortKey: 'a1' },
      { ...item('i3', 'Eier'), sortKey: 'a2' },
      { ...item('i4', 'Käse'), sortKey: 'a3' },
      { ...item('i5', 'Nägel', 'l2'), sortKey: 'a0' },
    ])
    const ctx = setup(service)
    await ctx.store.load('l1')
    return { ...ctx, service }
  }

  it('sorts by key, then by ID, not by createdAt', async () => {
    const service = fakeService([
      { ...item('i1', 'Milch'), sortKey: 'a1', createdAt: '2026-01-01T08:00:00Z' },
      { ...item('i3', 'Eier'), sortKey: 'a0', createdAt: '2026-01-01T09:00:00Z' },
      { ...item('i2', 'Brot'), sortKey: 'a0', createdAt: '2026-01-01T10:00:00Z' },
    ])
    const { store } = setup(service)

    await store.load('l1')

    expect(names(store.itemsOf('l1'))).toEqual(['Brot', 'Eier', 'Milch'])
  })

  it('shows a reorder at once and sends only the key and the clock', async () => {
    const { store, outbox } = await keyed()

    await store.reorder('l1', 'i4', 0)

    expect(names(store.openItems('l1'))).toEqual(['Käse', 'Milch', 'Brot', 'Eier'])
    expect(outbox.changes()).toEqual([
      {
        kind: 'update',
        itemId: 'i4',
        change: { sortKey: 'Zz', clock: formatHLC(NOW, 0, 'tab') },
      },
    ])
    expect(store.isPending('i4')).toBe(true)
  })

  it('sends nothing for a reorder to the same place', async () => {
    const { store, outbox } = await keyed()

    await store.reorder('l1', 'i2', 1)

    expect(outbox.changes()).toEqual([])
  })

  it('takes the answer of a reorder in place of the item', async () => {
    const { store, outbox } = await keyed()

    await store.reorder('l1', 'i1', 2)
    outbox.answer({ kind: 'update', item: later(item('i1', 'Milch'), 2, { sortKey: 'a2V' }) })
    await flushPromises()

    expect(names(store.openItems('l1'))).toEqual(['Brot', 'Eier', 'Milch', 'Käse'])
    expect(store.byId('i1')).toMatchObject({ sortKey: 'a2V', serverSeq: 2 })
    expect(store.isPending('i1')).toBe(false)
  })

  it('sorts an item again when an event of someone else changes its key', async () => {
    const { store, events } = await keyed()

    events.emit(changed(later(item('i1', 'Milch'), 2, { sortKey: 'a4' })))

    expect(names(store.itemsOf('l1'))).toEqual(['Brot', 'Eier', 'Käse', 'Milch'])
  })

  it.each(['LIST_ORDER_FULL', 'ITEM_SORT_KEY_INVALID'])(
    'rolls a refused reorder back and reports it (%s)',
    async (code) => {
      const { store, outbox } = await keyed()
      const rejections: ItemRejection[] = []
      store.onRejected((r) => rejections.push(r))

      await store.reorder('l1', 'i4', 0)
      outbox.reject(new ApiError(code, code === 'LIST_ORDER_FULL' ? 409 : 400))
      await flushPromises()

      expect(names(store.openItems('l1'))).toEqual(['Milch', 'Brot', 'Eier', 'Käse'])
      expect(rejections).toEqual([{ kind: 'reorder', name: 'Käse', code }])
    },
  )

  describe('the undo of a reorder', () => {
    const keys = (outbox: { changes: () => OutboxChange[] }) =>
      outbox.changes().map((c) => (c.kind === 'update' ? [c.itemId, c.change.sortKey] : [c.kind]))

    it('is not there if nothing moved', async () => {
      const { store } = await keyed()

      expect(await store.reorder('l1', 'i2', 1)).toBeNull()
    })

    it('gives the old key back, also while the move waits in the outbox', async () => {
      const { store, outbox } = await keyed()

      const move = await store.reorder('l1', 'i4', 0)
      await move!.undo()

      expect(keys(outbox)).toEqual([
        ['i4', 'Zz'],
        ['i4', 'a3'],
      ])
      expect(names(store.openItems('l1'))).toEqual(['Milch', 'Brot', 'Eier', 'Käse'])
    })

    it('goes back one move at a time offline', async () => {
      const { store, outbox } = await keyed()

      await store.reorder('l1', 'i4', 0)
      const second = await store.reorder('l1', 'i4', 1)
      await second!.undo()

      expect(keys(outbox).at(-1)).toEqual(['i4', 'Zz'])
    })

    it('leaves a later move of its own', async () => {
      const { store, outbox } = await keyed()

      const first = await store.reorder('l1', 'i4', 0)
      await store.reorder('l1', 'i4', 1)
      const before = keys(outbox)
      await first!.undo()

      expect(keys(outbox)).toEqual(before)
    })

    it('gives every key back that the move changed', async () => {
      const service = fakeService([
        { ...item('i1', 'Milch'), sortKey: 'a0' },
        { ...item('i2', 'Brot'), sortKey: 'a1' },
        { ...item('i3', 'Eier'), sortKey: 'a1' },
        { ...item('i4', 'Käse'), sortKey: 'a2' },
      ])
      const { store, outbox } = setup(service)
      await store.load('l1')

      const move = await store.reorder('l1', 'i4', 2)
      await move!.undo()

      expect(keys(outbox).slice(2)).toEqual([
        ['i4', 'a2'],
        ['i3', 'a1'],
      ])
    })

    it.each([
      { name: 'after the answer', answered: true },
      { name: 'while the move still waits', answered: false },
    ])('leaves an item that someone else moved since, $name', async ({ answered }) => {
      const { store, outbox, events } = await keyed()
      const move = await store.reorder('l1', 'i4', 0)
      if (answered) {
        outbox.answer({ kind: 'update', item: later(item('i4', 'Käse'), 2, { sortKey: 'Zz' }) })
      }
      events.emit(changed(later(item('i4', 'Käse'), 3, { sortKey: 'a1V' })))
      await flushPromises()
      const before = keys(outbox)

      await move!.undo()

      expect(keys(outbox)).toEqual(before)
    })

    it('leaves an item that is gone or in another list', async () => {
      const { store, outbox } = await keyed()
      await store.load('l2')
      const gone = await store.reorder('l1', 'i4', 0)
      const moved = await store.reorder('l1', 'i3', 0)
      // The same key in another list says something else.
      await store.update('i3', { listId: 'l2', sortKey: store.byId('i3')!.sortKey })
      await store.startRemovingItem('i4')!.commit()
      const before = keys(outbox)

      await gone!.undo()
      await moved!.undo()

      expect(keys(outbox)).toEqual(before)
    })
  })

  it('repairs equal keys left by concurrent moves with several updates', async () => {
    const service = fakeService([
      { ...item('i1', 'Milch'), sortKey: 'a0' },
      { ...item('i2', 'Brot'), sortKey: 'a1' },
      { ...item('i3', 'Eier'), sortKey: 'a1' },
      { ...item('i4', 'Käse'), sortKey: 'a2' },
    ])
    const { store, outbox } = setup(service)
    await store.load('l1')

    await store.reorder('l1', 'i4', 2)

    expect(names(store.openItems('l1'))).toEqual(['Milch', 'Brot', 'Käse', 'Eier'])
    expect(outbox.changes().map((change) => change.kind === 'update' && change.itemId)).toEqual([
      'i4',
      'i3',
    ])
  })

  describe('a reorder with several keys', () => {
    // Milch a0, Brot a1, Eier a1, Käse a2: moving Käse between Brot and Eier
    // needs a new key for Eier too.
    const tied = () =>
      fakeService([
        { ...item('i1', 'Milch'), sortKey: 'a0' },
        { ...item('i2', 'Brot'), sortKey: 'a1' },
        { ...item('i3', 'Eier'), sortKey: 'a1' },
        { ...item('i4', 'Käse'), sortKey: 'a2' },
      ])

    function rejectAll(outbox: FakeOutbox, code: string) {
      while (outbox.entries().length > 0) outbox.reject(new ApiError(code, 409))
    }

    it('puts the updates under one released hold', async () => {
      const { store, outbox } = setup(tied())
      await store.load('l1')

      await store.reorder('l1', 'i4', 2)

      const holds = outbox.entries().map((entry) => entry.hold)
      expect(holds).toHaveLength(2)
      expect(holds[0]).toBeDefined()
      expect(holds[1]).toBe(holds[0])
      expect(outbox.released(holds[0] ?? '')).toBe(true)
      expect(store.pendingCount).toBe(2)
    })

    it('reports a refusal once and rolls every key back', async () => {
      const { store, outbox } = setup(tied())
      const rejections: ItemRejection[] = []
      store.onRejected((r) => rejections.push(r))
      await store.load('l1')

      await store.reorder('l1', 'i4', 2)
      rejectAll(outbox, 'LIST_ORDER_FULL')
      await flushPromises()

      expect(names(store.openItems('l1'))).toEqual(['Milch', 'Brot', 'Eier', 'Käse'])
      expect(store.isPending('i3')).toBe(false)
      expect(store.isPending('i4')).toBe(false)
      expect(rejections).toEqual([{ kind: 'reorder', name: 'Käse', code: 'LIST_ORDER_FULL' }])
    })

    it('reports expired entries of one reorder once after a reload', async () => {
      const outbox = createFakeOutbox()
      const queuedAt = NOW - MAX_AGE_MS - 1
      // Stored by the tab before the reload, under one hold.
      for (const [itemId, sortKey] of [
        ['i4', 'a1V'],
        ['i3', 'a1k'],
      ] as const) {
        outbox.fromOtherTab(
          { kind: 'update', itemId, change: { sortKey, clock: formatHLC(NOW, 0, 'tab') } },
          queuedAt,
          'hold-before-reload',
        )
      }
      const { store } = setup(tied(), ANNA, fakeStorage(), outbox)
      const rejections: ItemRejection[] = []
      store.onRejected((r) => rejections.push(r))
      await store.load('l1')

      rejectAll(outbox, ERROR_CODE_OUTBOX_EXPIRED)
      await flushPromises()

      expect(names(store.openItems('l1'))).toEqual(['Milch', 'Brot', 'Eier', 'Käse'])
      expect(rejections).toEqual([
        { kind: 'reorder', name: 'Käse', code: ERROR_CODE_OUTBOX_EXPIRED },
      ])
    })

    it('reports each of two refused reorders', async () => {
      const { store, outbox } = setup(tied())
      const rejections: ItemRejection[] = []
      store.onRejected((r) => rejections.push(r))
      await store.load('l1')

      for (let n = 0; n < 2; n++) {
        await store.reorder('l1', 'i4', 2)
        expect(outbox.entries()).toHaveLength(2)
        rejectAll(outbox, 'LIST_ORDER_FULL')
        await flushPromises()
      }

      expect(rejections).toHaveLength(2)
    })

    it('reports each of two reorders refused while both wait', async () => {
      // Two ties: Brot and Eier share a1, Obst and Salz share a3.
      const { store, outbox } = setup(
        fakeService([
          { ...item('i1', 'Milch'), sortKey: 'a0' },
          { ...item('i2', 'Brot'), sortKey: 'a1' },
          { ...item('i3', 'Eier'), sortKey: 'a1' },
          { ...item('i4', 'Käse'), sortKey: 'a2' },
          { ...item('i5', 'Obst'), sortKey: 'a3' },
          { ...item('i6', 'Salz'), sortKey: 'a3' },
          { ...item('i7', 'Tee'), sortKey: 'a4' },
        ]),
      )
      const rejections: ItemRejection[] = []
      store.onRejected((r) => rejections.push(r))
      await store.load('l1')

      await store.reorder('l1', 'i4', 2)
      await store.reorder('l1', 'i7', 5)
      const holds = outbox.entries().map((entry) => entry.hold)
      expect(holds).toHaveLength(4)
      expect(new Set(holds).size).toBe(2)

      rejectAll(outbox, 'LIST_ORDER_FULL')
      await flushPromises()

      expect(names(store.openItems('l1'))).toEqual([
        'Milch',
        'Brot',
        'Eier',
        'Käse',
        'Obst',
        'Salz',
        'Tee',
      ])
      expect(rejections).toEqual([
        { kind: 'reorder', name: 'Käse', code: 'LIST_ORDER_FULL' },
        { kind: 'reorder', name: 'Tee', code: 'LIST_ORDER_FULL' },
      ])
    })

    it('reports a refusal after a sent key once and rolls back only that item', async () => {
      const { store, outbox } = setup(tied())
      const rejections: ItemRejection[] = []
      store.onRejected((r) => rejections.push(r))
      await store.load('l1')

      await store.reorder('l1', 'i4', 2)
      const [first] = outbox.changes()
      if (first?.kind !== 'update') throw new Error('expected the update of Käse')
      const sortKey = first.change.sortKey ?? ''
      outbox.answer({
        kind: 'update',
        item: later({ ...item('i4', 'Käse'), sortKey: 'a2' }, 2, { sortKey }),
      })
      outbox.reject(new ApiError('LIST_ORDER_FULL', 409))
      await flushPromises()

      expect(store.openItems('l1').map((i) => [i.name, i.sortKey])).toEqual([
        ['Milch', 'a0'],
        ['Brot', 'a1'],
        ['Eier', 'a1'],
        ['Käse', sortKey],
      ])
      expect(sortKey > 'a1').toBe(true)
      expect(store.isPending('i3')).toBe(false)
      expect(store.isPending('i4')).toBe(false)
      expect(rejections).toEqual([{ kind: 'reorder', name: 'Eier', code: 'LIST_ORDER_FULL' }])
    })

    it('reports the refusal when the first item is gone meanwhile', async () => {
      const { store, outbox } = setup(tied())
      const rejections: ItemRejection[] = []
      store.onRejected((r) => rejections.push(r))
      await store.load('l1')

      await store.reorder('l1', 'i4', 2)
      outbox.reject(new ApiError('ITEM_NOT_FOUND', 404))
      outbox.reject(new ApiError('LIST_ORDER_FULL', 409))
      await flushPromises()

      expect(rejections).toEqual([{ kind: 'reorder', name: 'Eier', code: 'LIST_ORDER_FULL' }])
    })

    it('shows every new key at once, before the outbox stored them', async () => {
      const fake = createFakeOutbox()
      const written = deferred<void>()
      const reported = deferred<void>()
      const store = defineItemsStore(tied(), () => ANNA, createFakeServerEvents(), fakeStorage(), {
        openOutbox(options) {
          const box = fake.open(options)
          return {
            ...box,
            // Like a slow IndexedDB: the entries appear under the hold only
            // when `written` resolves, and `stored` follows after `reported`.
            // In between, the store lists them while `local` still has them.
            enqueueHeld(changes) {
              const holdId = 'slow-hold'
              const stored = written.promise.then(() => {
                for (const change of changes) fake.fromOtherTab(change, Date.now(), holdId)
                return reported.promise
              })
              return { holdId, stored, release: () => {}, cancel: () => Promise.resolve() }
            },
          }
        },
        clock: createClock('tab', () => NOW),
      })()
      await store.load('l1')

      const done = store.reorder('l1', 'i4', 2)

      expect(fake.entries()).toEqual([])
      expect(names(store.openItems('l1'))).toEqual(['Milch', 'Brot', 'Käse', 'Eier'])
      expect(store.isPending('i3')).toBe(true)
      expect(store.isPending('i4')).toBe(true)
      expect(store.pendingCount).toBe(2)

      written.resolve()
      await flushPromises()

      // Stored and still local: counted once.
      expect(fake.entries().map((entry) => entry.hold)).toEqual(['slow-hold', 'slow-hold'])
      expect(names(store.openItems('l1'))).toEqual(['Milch', 'Brot', 'Käse', 'Eier'])
      expect(store.pendingCount).toBe(2)

      reported.resolve()
      await done

      expect(names(store.openItems('l1'))).toEqual(['Milch', 'Brot', 'Käse', 'Eier'])
      expect(store.pendingCount).toBe(2)
    })
  })

  it('writes a reorder with one key without a hold', async () => {
    const { store, outbox } = await keyed()

    await store.reorder('l1', 'i4', 0)

    expect(outbox.entries()).toHaveLength(1)
    expect(outbox.entries()[0]?.hold).toBeUndefined()
  })

  it('brings an unchecked item back to its old place after a reorder across it', async () => {
    const { store, outbox } = await keyed()

    await store.setChecked('i2', true)
    // Käse between Milch and Eier, across the checked Brot.
    await store.reorder('l1', 'i4', 1)
    await store.setChecked('i2', false)

    const reorder = outbox
      .changes()
      .find((change) => change.kind === 'update' && change.change.sortKey !== undefined)
    const key = reorder?.kind === 'update' ? reorder.change.sortKey : undefined
    expect(key).toBeDefined()
    expect(key).not.toBe('a1')
    expect(names(store.itemsOf('l1'))).toEqual(['Milch', 'Käse', 'Brot', 'Eier'])
  })

  it('brings an unchecked item back to its old place', async () => {
    const { store } = await keyed()

    await store.setChecked('i2', true)
    expect(names(store.openItems('l1'))).toEqual(['Milch', 'Eier', 'Käse'])
    await store.setChecked('i2', false)

    expect(names(store.openItems('l1'))).toEqual(['Milch', 'Brot', 'Eier', 'Käse'])
  })

  it('moves an item to the end of a loaded target list', async () => {
    const { store, outbox } = await keyed()
    await store.load('l2')

    await store.update('i1', { listId: 'l2' })

    expect(outbox.changes()).toMatchObject([{ change: { listId: 'l2', sortKey: 'a1' } }])
    expect(names(store.itemsOf('l2'))).toEqual(['Nägel', 'Milch'])
  })

  it('sends no key when the target list is not loaded', async () => {
    const { store, outbox } = await keyed()

    await store.update('i1', { listId: 'l2' })

    const [change] = outbox.changes()
    expect(change?.kind === 'update' && 'sortKey' in change.change).toBe(false)
  })

  it('keeps a key the caller gives with a move', async () => {
    const { store, outbox } = await keyed()
    await store.load('l2')

    await store.update('i1', { listId: 'l2', sortKey: 'Zz' })

    expect(outbox.changes()).toMatchObject([{ change: { listId: 'l2', sortKey: 'Zz' } }])
    expect(names(store.itemsOf('l2'))).toEqual(['Milch', 'Nägel'])
  })
})
