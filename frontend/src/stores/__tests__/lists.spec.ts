import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { ref } from 'vue'

import { ApiError } from '@/services/api/client'
import type { ListsService } from '@/services/api/lists'
import {
  createLocalData,
  LOCAL_DATA_DB_NAME,
  LOCAL_DATA_DB_VERSION,
} from '@/services/storage/localData'
import { createFakeServerEvents } from '@/services/sync/__tests__/fakeServerEvents'
import { makeItem, makeList, makeUser } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import type { List, ListIcon, ServerMessage } from '@/types/api'

import { defineListsStore, type ListsLocal } from '../lists'

const ANNA = '0190a8c4-0000-7000-8000-00000000000a'
const BEN = '0190a8c4-0000-7000-8000-00000000000b'
const ARCHIVED_AT = '2026-02-01T10:00:00Z'
const CREATED_LATER = '2026-01-02T10:00:00Z'

function list(id: string, name: string, groupId = 'g1', archivedAt: string | null = null): List {
  return makeList({ id, groupId, name, archivedAt })
}

/**
 * A fake backend with the lists of each group; tests override single
 * functions. Like the real one, it answers archived lists only on request,
 * and the write calls answer the list as it is afterwards.
 */
function fakeService(
  initial: List[] = [],
): ListsService & { [K in keyof ListsService]: ReturnType<typeof vi.fn> } {
  return {
    list: vi.fn((groupId: string, { includeArchived }: { includeArchived: boolean }) =>
      Promise.resolve(
        initial.filter((l) => l.groupId === groupId && (includeArchived || l.archivedAt === null)),
      ),
    ),
    // Created later than the lists above, so it sorts after them.
    create: vi.fn((groupId: string, name: string, icon: ListIcon) =>
      Promise.resolve({ ...list('l-new', name, groupId), icon, createdAt: CREATED_LATER }),
    ),
    update: vi.fn((id: string, name: string, icon: ListIcon) =>
      Promise.resolve({ ...(initial.find((l) => l.id === id) ?? list(id, name)), name, icon }),
    ),
    setArchived: vi.fn((id: string, archived: boolean) =>
      Promise.resolve({
        ...(initial.find((l) => l.id === id) ?? list(id, 'x')),
        archivedAt: archived ? ARCHIVED_AT : null,
      }),
    ),
    remove: vi.fn(() => Promise.resolve()),
  }
}

/**
 * The storage of the device with the lists of each group. Writing keeps a
 * copy, as IndexedDB does, so tests see what was written at that moment.
 * updateLists leaves out the order and the serverSeq, see localData.spec.ts.
 */
function fakeStorage(stored: Record<string, List[]> = {}) {
  const storage = {
    lists: { ...stored } as Record<string, List[]>,
    readLists: vi.fn((_userId: string, groupId: string): Promise<List[] | null> =>
      Promise.resolve(storage.lists[groupId] ?? null),
    ),
    writeLists: vi.fn((_userId: string, groupId: string, lists: List[]) => {
      storage.lists[groupId] = JSON.parse(JSON.stringify(lists)) as List[]
      return Promise.resolve()
    }),
    updateLists: vi.fn((_userId: string, groupId: string, put: List[], removeIds: string[]) => {
      const held = storage.lists[groupId]
      if (held) {
        const changed = new Set([...put.map((l) => l.id), ...removeIds])
        const kept = held.filter((l) => !changed.has(l.id))
        storage.lists[groupId] = [...kept, ...(JSON.parse(JSON.stringify(put)) as List[])]
      }
      return Promise.resolve()
    }),
    removeLists: vi.fn((_userId: string, groupId: string) => {
      delete storage.lists[groupId]
      return Promise.resolve()
    }),
  }
  return storage
}

/**
 * The signed-in user as a ref, so tests can switch the user, the server
 * events, so tests can send them, a spy in place of the items store, and
 * the storage of the device.
 */
function setup(
  service: ListsService,
  userId: string | null = ANNA,
  storage: ListsLocal = fakeStorage(),
) {
  const user = ref(userId)
  const events = createFakeServerEvents()
  const forgetItems = vi.fn()
  const store = defineListsStore(service, () => user.value, events, forgetItems, storage)()
  return { store, user, events, forgetItems }
}

// Messages as another member's change makes the server send them.
const changed = (changedList: List): ServerMessage => ({
  type: 'listChanged',
  payload: { actorId: BEN, list: changedList },
})
const deleted = (listId: string, groupId = 'g1'): ServerMessage => ({
  type: 'listDeleted',
  payload: { groupId, listId, actorId: BEN },
})
const removedFrom = (groupId: string): ServerMessage => ({
  type: 'groupRemoved',
  payload: { groupId, reason: 'removed', actorId: BEN },
})

/** The same list as a later state of the server: a higher serverSeq and some changed fields. */
const later = (base: List, serverSeq: number, change: Partial<List> = {}): List => ({
  ...base,
  serverSeq,
  ...change,
})

/** A promise the test settles by hand, to look at the state in between. */
const names = (lists: List[]) => lists.map((l) => l.name)

beforeEach(() => {
  setActivePinia(createPinia())
})

describe('lists store: load', () => {
  it('knows nothing about a group before it is loaded', () => {
    const { store } = setup(fakeService())

    expect(store.statusOf('g1')).toBe('idle')
    expect(store.errorCodeOf('g1')).toBeNull()
    expect(store.listsOf('g1')).toEqual([])
    expect(store.activeLists('g1')).toEqual([])
    expect(store.archivedLists('g1')).toEqual([])
  })

  it('loads archived lists too and tells them apart', async () => {
    const service = fakeService([
      list('l1', 'Supermarkt'),
      list('l2', 'Baumarkt', 'g1', ARCHIVED_AT),
      list('l3', 'Drogerie'),
    ])
    const { store } = setup(service)

    await store.load('g1')

    expect(service.list).toHaveBeenCalledWith('g1', { includeArchived: true })
    expect(store.statusOf('g1')).toBe('ready')
    expect(names(store.listsOf('g1'))).toEqual(['Supermarkt', 'Baumarkt', 'Drogerie'])
    expect(names(store.activeLists('g1'))).toEqual(['Supermarkt', 'Drogerie'])
    expect(names(store.archivedLists('g1'))).toEqual(['Baumarkt'])
  })

  it('keeps the lists of each group apart', async () => {
    const { store } = setup(fakeService([list('l1', 'Eins'), list('l2', 'Zwei', 'g2')]))

    await store.load('g1')
    await store.load('g2')

    expect(names(store.listsOf('g1'))).toEqual(['Eins'])
    expect(names(store.listsOf('g2'))).toEqual(['Zwei'])
  })

  it('finds a list of any loaded group by its ID', async () => {
    const { store } = setup(fakeService([list('l1', 'Eins'), list('l2', 'Zwei', 'g2')]))
    await store.load('g1')
    await store.load('g2')

    expect(store.byId('l2')?.name).toBe('Zwei')
    expect(store.byId('unknown')).toBeUndefined()
  })

  it('reports the error code and keeps the lists from before', async () => {
    const service = fakeService([list('l1', 'Supermarkt')])
    const { store } = setup(service)
    await store.load('g1')
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))

    await store.load('g1')

    expect(store.statusOf('g1')).toBe('error')
    expect(store.errorCodeOf('g1')).toBe('NETWORK')
    expect(store.listsOf('g1')).toHaveLength(1)
  })

  it('does not blame other groups for an error', async () => {
    const service = fakeService([list('l2', 'Zwei', 'g2')])
    const { store } = setup(service)
    await store.load('g2')
    service.list.mockRejectedValueOnce(new ApiError('LIST_NOT_FOUND', 404))

    await store.load('g1')

    expect(store.statusOf('g1')).toBe('error')
    expect(store.statusOf('g2')).toBe('ready')
  })

  it('uses UNKNOWN for errors that are not from the API', async () => {
    const service = fakeService()
    service.list.mockRejectedValueOnce(new Error('boom'))
    const { store } = setup(service)

    await store.load('g1')

    expect(store.errorCodeOf('g1')).toBe('UNKNOWN')
  })

  it('clears the error when a later load works', async () => {
    const service = fakeService([list('l1', 'Supermarkt')])
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const { store } = setup(service)
    await store.load('g1')

    await store.load('g1')

    expect(store.statusOf('g1')).toBe('ready')
    expect(store.errorCodeOf('g1')).toBeNull()
  })

  it('stays ready while a loaded group reloads', async () => {
    const service = fakeService([list('l1', 'Eins')])
    const { store } = setup(service)
    await store.load('g1')
    service.list.mockReturnValueOnce(new Promise(() => undefined))

    void store.load('g1')

    expect(store.statusOf('g1')).toBe('ready')
  })
})

describe('lists store: reset', () => {
  it('forgets the lists when the user logs out', async () => {
    const { store, user } = setup(fakeService([list('l1', 'Supermarkt')]))
    await store.load('g1')

    user.value = null
    await Promise.resolve()

    expect(store.listsOf('g1')).toEqual([])
    expect(store.statusOf('g1')).toBe('idle')
  })

  it('forgets the lists when another user signs in', async () => {
    const { store, user } = setup(fakeService([list('l1', 'Supermarkt')]))
    await store.load('g1')

    user.value = BEN
    await Promise.resolve()

    expect(store.listsOf('g1')).toEqual([])
    expect(store.byId('l1')).toBeUndefined()
  })

  it('ignores a load that was still running at the reset', async () => {
    const service = fakeService()
    let answer: (lists: List[]) => void = () => undefined
    service.list.mockReturnValueOnce(new Promise<List[]>((resolve) => (answer = resolve)))
    const { store, user } = setup(service)

    const loading = store.load('g1')
    user.value = null
    await Promise.resolve()
    answer([list('l1', 'Old user')])
    await loading

    expect(store.listsOf('g1')).toEqual([])
    expect(store.statusOf('g1')).toBe('idle')
  })

  it('ignores a failing load that was still running at the reset', async () => {
    const service = fakeService()
    let fail: (err: Error) => void = () => undefined
    service.list.mockReturnValueOnce(new Promise<List[]>((_, reject) => (fail = reject)))
    const { store, user } = setup(service)

    const loading = store.load('g1')
    user.value = null
    await Promise.resolve()
    fail(new ApiError('NETWORK'))
    await loading

    expect(store.statusOf('g1')).toBe('idle')
    expect(store.errorCodeOf('g1')).toBeNull()
  })
})

describe('lists store: create', () => {
  it('adds a created list at the end and returns it', async () => {
    const service = fakeService([list('l1', 'Supermarkt')])
    const { store } = setup(service)
    await store.load('g1')

    const created = await store.create('g1', 'Baumarkt', 'hardware')

    expect(service.create).toHaveBeenCalledWith('g1', 'Baumarkt', 'hardware')
    expect(created.id).toBe('l-new')
    expect(store.byId('l-new')?.icon).toBe('hardware')
    expect(names(store.activeLists('g1'))).toEqual(['Supermarkt', 'Baumarkt'])
  })

  it('does not add a list when creating fails', async () => {
    const service = fakeService()
    service.create.mockRejectedValueOnce(new ApiError('LIST_NAME_INVALID', 400))
    const { store } = setup(service)

    await expect(store.create('g1', '', 'general')).rejects.toMatchObject({
      code: 'LIST_NAME_INVALID',
    })
    expect(store.listsOf('g1')).toEqual([])
  })
})

describe('lists store: update and archive', () => {
  it('takes the changed list from the answer of the server', async () => {
    const service = fakeService([list('l1', 'Supermarkt'), list('l2', 'Baumarkt')])
    const { store } = setup(service)
    await store.load('g1')

    await store.update('l2', 'Drogerie', 'drugstore')

    expect(service.update).toHaveBeenCalledWith('l2', 'Drogerie', 'drugstore')
    expect(names(store.listsOf('g1'))).toEqual(['Supermarkt', 'Drogerie'])
    expect(store.byId('l2')?.icon).toBe('drugstore')
  })

  it('keeps the name when updating fails', async () => {
    const service = fakeService([list('l1', 'Supermarkt')])
    service.update.mockRejectedValueOnce(new ApiError('LIST_NAME_INVALID', 400))
    const { store } = setup(service)
    await store.load('g1')

    await expect(store.update('l1', ' ', 'general')).rejects.toMatchObject({
      code: 'LIST_NAME_INVALID',
    })
    expect(store.byId('l1')?.name).toBe('Supermarkt')
  })

  it('moves an archived list to the archive and back', async () => {
    const service = fakeService([list('l1', 'Supermarkt'), list('l2', 'Baumarkt')])
    const { store } = setup(service)
    await store.load('g1')

    await store.archive('l1')

    expect(service.setArchived).toHaveBeenLastCalledWith('l1', true)
    expect(names(store.activeLists('g1'))).toEqual(['Baumarkt'])
    expect(names(store.archivedLists('g1'))).toEqual(['Supermarkt'])

    await store.unarchive('l1')

    expect(service.setArchived).toHaveBeenLastCalledWith('l1', false)
    expect(names(store.activeLists('g1'))).toEqual(['Supermarkt', 'Baumarkt'])
    expect(store.archivedLists('g1')).toEqual([])
  })

  it('keeps the list active when archiving fails', async () => {
    const service = fakeService([list('l1', 'Supermarkt')])
    service.setArchived.mockRejectedValueOnce(new ApiError('LIST_NOT_FOUND', 404))
    const { store } = setup(service)
    await store.load('g1')

    await expect(store.archive('l1')).rejects.toMatchObject({ code: 'LIST_NOT_FOUND' })
    expect(names(store.activeLists('g1'))).toEqual(['Supermarkt'])
  })
})

describe('lists store: remove', () => {
  it('drops a deleted list from its group only', async () => {
    const { store } = setup(
      fakeService([list('l1', 'Eins'), list('l2', 'Zwei'), list('l3', 'Drei', 'g2')]),
    )
    await store.load('g1')
    await store.load('g2')

    await store.remove('l1')

    expect(names(store.listsOf('g1'))).toEqual(['Zwei'])
    expect(names(store.listsOf('g2'))).toEqual(['Drei'])
  })

  it('keeps the list when deleting is refused', async () => {
    const service = fakeService([list('l1', 'Supermarkt')])
    service.remove.mockRejectedValueOnce(new ApiError('FORBIDDEN', 403))
    const { store } = setup(service)
    await store.load('g1')

    await expect(store.remove('l1')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(names(store.listsOf('g1'))).toEqual(['Supermarkt'])
  })

  it('still asks the server about a list it does not know', async () => {
    const service = fakeService()
    const { store } = setup(service)

    await store.remove('unknown')

    expect(service.remove).toHaveBeenCalledWith('unknown')
  })
})

describe('lists store: own deletion and items', () => {
  it('tells the items store when it deletes a list', async () => {
    const { store, forgetItems } = setup(fakeService([list('l1', 'Supermarkt')]))
    await store.load('g1')

    await store.remove('l1')

    expect(forgetItems).toHaveBeenCalledWith('l1')
  })

  it('keeps the items when deleting is refused', async () => {
    const service = fakeService([list('l1', 'Supermarkt')])
    service.remove.mockRejectedValueOnce(new ApiError('FORBIDDEN', 403))
    const { store, forgetItems } = setup(service)
    await store.load('g1')

    await expect(store.remove('l1')).rejects.toMatchObject({ code: 'FORBIDDEN' })
    expect(forgetItems).not.toHaveBeenCalled()
  })
})

describe('lists store: live events', () => {
  it('adds a list another member created, in the order of the server', async () => {
    const { store, events } = setup(fakeService([list('l1', 'Supermarkt'), list('l3', 'Drogerie')]))
    await store.load('g1')

    events.emit(changed(list('l2', 'Baumarkt')))

    expect(names(store.listsOf('g1'))).toEqual(['Supermarkt', 'Baumarkt', 'Drogerie'])
  })

  it('takes a rename or an archive with a greater serverSeq', async () => {
    const base = list('l1', 'Supermarkt')
    const { store, events } = setup(fakeService([base]))
    await store.load('g1')

    events.emit(changed(later(base, 2, { name: 'Wochenmarkt' })))
    events.emit(changed(later(base, 3, { name: 'Wochenmarkt', archivedAt: ARCHIVED_AT })))

    expect(store.activeLists('g1')).toEqual([])
    expect(names(store.archivedLists('g1'))).toEqual(['Wochenmarkt'])
  })

  it('drops an event that is not newer than what it has', async () => {
    const base = list('l1', 'Supermarkt')
    const { store, events } = setup(fakeService([base]))
    await store.load('g1')
    events.emit(changed(later(base, 3, { name: 'Neu' })))

    events.emit(changed(later(base, 2, { name: 'Älter' })))
    events.emit(changed(later(base, 3, { name: 'Gleich' })))

    expect(store.byId('l1')?.name).toBe('Neu')
  })

  it('drops events for a group it has not loaded', () => {
    const { store, events } = setup(fakeService())

    events.emit(changed(list('l1', 'Supermarkt')))

    expect(store.listsOf('g1')).toEqual([])
    expect(store.statusOf('g1')).toBe('idle')
  })

  it('shows its own new list once, when the event comes before the answer', async () => {
    const service = fakeService()
    const answer = deferred<List>()
    service.create.mockReturnValueOnce(answer.promise)
    const { store, events } = setup(service)
    await store.load('g1')

    const creating = store.create('g1', 'Baumarkt', 'general')
    events.emit(changed(list('l-new', 'Baumarkt')))
    answer.resolve(list('l-new', 'Baumarkt'))
    await creating

    expect(names(store.listsOf('g1'))).toEqual(['Baumarkt'])
  })

  it('shows its own new list once, when the event comes after the answer', async () => {
    const { store, events } = setup(fakeService())
    await store.load('g1')

    const created = await store.create('g1', 'Baumarkt', 'general')
    events.emit(changed(created))

    expect(names(store.listsOf('g1'))).toEqual(['Baumarkt'])
  })

  it('keeps a newer event when the answer to its own rename comes late', async () => {
    const base = list('l1', 'Supermarkt')
    const service = fakeService([base])
    const answer = deferred<List>()
    service.update.mockReturnValueOnce(answer.promise)
    const { store, events } = setup(service)
    await store.load('g1')

    const renaming = store.update('l1', 'Mein Name', 'general')
    events.emit(changed(later(base, 3, { name: 'Name von Ben' })))
    answer.resolve(later(base, 2, { name: 'Mein Name' }))
    await renaming

    expect(store.byId('l1')?.name).toBe('Name von Ben')
  })

  it('drops a list another member deleted and its items', async () => {
    const { store, events, forgetItems } = setup(
      fakeService([list('l1', 'Eins'), list('l2', 'Zwei'), list('l3', 'Drei', 'g2')]),
    )
    await store.load('g1')
    await store.load('g2')

    events.emit(deleted('l1'))

    expect(names(store.listsOf('g1'))).toEqual(['Zwei'])
    expect(names(store.listsOf('g2'))).toEqual(['Drei'])
    expect(forgetItems).toHaveBeenCalledWith('l1')
  })

  it('does not bring a deleted list back with a late change', async () => {
    const base = list('l1', 'Supermarkt')
    const { store, events } = setup(fakeService([base]))
    await store.load('g1')

    events.emit(deleted('l1'))
    events.emit(changed(later(base, 5, { name: 'Zu spät' })))

    expect(store.listsOf('g1')).toEqual([])
  })

  it('forgets a group it was removed from, with the items of its lists', async () => {
    const { store, events, forgetItems } = setup(
      fakeService([list('l1', 'Eins'), list('l2', 'Zwei'), list('l3', 'Drei', 'g2')]),
    )
    await store.load('g1')
    await store.load('g2')

    events.emit(removedFrom('g1'))

    expect(store.listsOf('g1')).toEqual([])
    expect(store.statusOf('g1')).toBe('idle')
    expect(forgetItems.mock.calls.map(([listId]) => listId)).toEqual(['l1', 'l2'])
    expect(names(store.listsOf('g2'))).toEqual(['Drei'])
  })

  it('shows the lists again after being invited back', async () => {
    const { store, events } = setup(fakeService([list('l1', 'Eins')]))
    await store.load('g1')
    events.emit(removedFrom('g1'))

    await store.load('g1')

    expect(names(store.listsOf('g1'))).toEqual(['Eins'])
  })

  it('ignores groupRemoved for a group it has not loaded', () => {
    const { store, events, forgetItems } = setup(fakeService())

    events.emit(removedFrom('g1'))

    expect(store.statusOf('g1')).toBe('idle')
    expect(forgetItems).not.toHaveBeenCalled()
  })

  it('stops listening when the store is disposed', () => {
    const { store, events } = setup(fakeService())

    store.$dispose()

    expect(events.count('listChanged')).toBe(0)
    expect(events.count('listDeleted')).toBe(0)
    expect(events.count('groupRemoved')).toBe(0)
  })
})

describe('lists store: load merge', () => {
  it('drops a list the answer no longer has, with its items', async () => {
    const service = fakeService([list('l1', 'Eins'), list('l2', 'Zwei')])
    const { store, forgetItems } = setup(service)
    await store.load('g1')
    service.list.mockResolvedValueOnce([list('l1', 'Eins')])

    await store.load('g1')

    expect(names(store.listsOf('g1'))).toEqual(['Eins'])
    expect(forgetItems).toHaveBeenCalledWith('l2')
  })

  it('keeps a list that came by event while the load was on its way', async () => {
    const service = fakeService()
    const answer = deferred<List[]>()
    const { store, events } = setup(service)
    await store.load('g1')
    service.list.mockReturnValueOnce(answer.promise)

    const loading = store.load('g1')
    events.emit(changed(list('l1', 'Neu')))
    answer.resolve([])
    await loading

    expect(names(store.listsOf('g1'))).toEqual(['Neu'])
  })

  it('keeps a state that is newer than the answer', async () => {
    const base = list('l1', 'Supermarkt')
    const service = fakeService([base])
    const answer = deferred<List[]>()
    const { store, events } = setup(service)
    await store.load('g1')
    service.list.mockReturnValueOnce(answer.promise)

    const loading = store.load('g1')
    events.emit(changed(later(base, 3, { name: 'Neu' })))
    answer.resolve([later(base, 2, { name: 'Alt' })])
    await loading

    expect(store.byId('l1')?.name).toBe('Neu')
  })

  it('does not bring back a list deleted while the load was on its way', async () => {
    const service = fakeService([list('l1', 'Eins')])
    const answer = deferred<List[]>()
    const { store, events } = setup(service)
    await store.load('g1')
    service.list.mockReturnValueOnce(answer.promise)

    const loading = store.load('g1')
    events.emit(deleted('l1'))
    answer.resolve([list('l1', 'Eins')])
    await loading

    expect(store.listsOf('g1')).toEqual([])
  })

  it('shows the answer of a load after one that started later failed', async () => {
    const service = fakeService()
    const first = deferred<List[]>()
    service.list.mockReturnValueOnce(first.promise)
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const { store } = setup(service)

    const firstLoad = store.load('g1')
    await store.load('g1')
    expect(store.errorCodeOf('g1')).toBe('NETWORK')
    first.resolve([list('l1', 'Eins')])
    await firstLoad

    expect(names(store.listsOf('g1'))).toEqual(['Eins'])
    expect(store.knows('g1')).toBe(true)
    expect(store.statusOf('g1')).toBe('ready')
    expect(store.errorCodeOf('g1')).toBeNull()
  })

  // The API answers this for a household that is gone or not ours.
  it('drops the answer of a load after a later one found the household gone', async () => {
    const service = fakeService()
    const first = deferred<List[]>()
    service.list.mockReturnValueOnce(first.promise)
    service.list.mockRejectedValueOnce(new ApiError('LIST_NOT_FOUND', 404))
    const { store } = setup(service)

    const firstLoad = store.load('g1')
    await store.load('g1')
    first.resolve([list('l1', 'Eins')])
    await firstLoad

    expect(store.listsOf('g1')).toEqual([])
    expect(store.statusOf('g1')).toBe('error')
    expect(store.errorCodeOf('g1')).toBe('LIST_NOT_FOUND')
  })

  it('drops the answer of a load that started before an applied one', async () => {
    const service = fakeService()
    const first = deferred<List[]>()
    service.list.mockReturnValueOnce(first.promise)
    service.list.mockResolvedValueOnce([list('l1', 'Eins')])
    const { store } = setup(service)

    const firstLoad = store.load('g1')
    await store.load('g1')
    first.resolve([])
    await firstLoad

    expect(names(store.listsOf('g1'))).toEqual(['Eins'])
  })
})

describe('lists store: deletions', () => {
  it('remembers when another member deletes a list, and keeps self on own delete', async () => {
    const service = fakeService([list('l1', 'Supermarkt'), list('l2', 'Baumarkt')])
    const { store, events } = setup(service)
    await store.load('g1')

    expect(store.deletionOf('l1')).toBeUndefined()

    events.emit(deleted('l1'))
    expect(store.deletionOf('l1')).toEqual({ name: 'Supermarkt', cause: 'deleted' })

    await store.remove('l2')
    events.emit({ type: 'listDeleted', payload: { groupId: 'g1', listId: 'l2', actorId: ANNA } })
    expect(store.deletionOf('l2')).toEqual({ name: 'Baumarkt', cause: 'self' })
  })

  it('marks a list deleted by our own listDeleted event before remove settles as self', async () => {
    const service = fakeService([list('l1', 'Supermarkt')])
    const removing = deferred<void>()
    service.remove.mockReturnValueOnce(removing.promise)
    const { store, events } = setup(service)
    await store.load('g1')

    const call = store.remove('l1')
    events.emit({ type: 'listDeleted', payload: { groupId: 'g1', listId: 'l1', actorId: ANNA } })
    removing.resolve(undefined)
    await call

    expect(store.deletionOf('l1')).toEqual({ name: 'Supermarkt', cause: 'self' })
  })

  it('treats a listDeleted event of the same user from another device or tab as deleted', async () => {
    const service = fakeService([list('l1', 'Supermarkt')])
    const { store, events } = setup(service)
    await store.load('g1')

    events.emit({ type: 'listDeleted', payload: { groupId: 'g1', listId: 'l1', actorId: ANNA } })

    expect(store.deletionOf('l1')).toEqual({ name: 'Supermarkt', cause: 'deleted' })
  })

  it('remembers a list missing after reload as unknown and forgets deletions on user change', async () => {
    const service = fakeService([list('l1', 'Supermarkt')])
    const { store, user } = setup(service)
    await store.load('g1')
    service.list.mockResolvedValueOnce([])

    await store.load('g1')
    expect(store.deletionOf('l1')).toEqual({ name: 'Supermarkt', cause: 'unknown' })

    user.value = null
    await flushPromises()
    expect(store.deletionOf('l1')).toBeUndefined()
  })
})

describe('lists store: storage on the device', () => {
  it('shows the stored lists while the server is asked', async () => {
    const service = fakeService()
    const request = deferred<List[]>()
    service.list.mockReturnValueOnce(request.promise)
    const storage = fakeStorage({ g1: [list('l1', 'Wocheneinkauf')] })
    const { store } = setup(service, ANNA, storage)

    void store.load('g1')
    await flushPromises()

    expect(storage.readLists).toHaveBeenCalledWith(ANNA, 'g1')
    expect(names(store.listsOf('g1'))).toEqual(['Wocheneinkauf'])
    expect(store.statusOf('g1')).toBe('loading')

    request.resolve([later(list('l1', 'Wocheneinkauf'), 2, { name: 'Großeinkauf' })])
    await flushPromises()

    expect(store.statusOf('g1')).toBe('ready')
    expect(names(store.listsOf('g1'))).toEqual(['Großeinkauf'])
  })

  it('keeps the stored lists when the server cannot be reached', async () => {
    const service = fakeService()
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const storage = fakeStorage({ g1: [list('l1', 'Wocheneinkauf')] })
    const { store } = setup(service, ANNA, storage)

    await store.load('g1')

    expect(store.statusOf('g1')).toBe('error')
    expect(store.errorCodeOf('g1')).toBe('NETWORK')
    expect(names(store.listsOf('g1'))).toEqual(['Wocheneinkauf'])
  })

  it('keeps the groups apart', async () => {
    const service = fakeService()
    service.list.mockRejectedValue(new ApiError('NETWORK'))
    const storage = fakeStorage({ g1: [list('l1', 'WG')], g2: [list('l2', 'Familie', 'g2')] })
    const { store } = setup(service, ANNA, storage)

    await store.load('g2')

    expect(names(store.listsOf('g2'))).toEqual(['Familie'])
    expect(store.listsOf('g1')).toEqual([])
  })

  it('drops a stored list the server no longer lists', async () => {
    const storage = fakeStorage({ g1: [list('l1', 'Wocheneinkauf'), list('l2', 'Drogerie')] })
    const { store, forgetItems } = setup(fakeService([list('l1', 'Wocheneinkauf')]), ANNA, storage)

    await store.load('g1')
    await flushPromises()

    expect(names(store.listsOf('g1'))).toEqual(['Wocheneinkauf'])
    expect(store.deletionOf('l2')).toEqual({ name: 'Drogerie', cause: 'unknown' })
    expect(forgetItems).toHaveBeenCalledWith('l2')
    expect(names(storage.lists.g1 ?? [])).toEqual(['Wocheneinkauf'])
  })

  it('drops stored lists that arrive after the server answer', async () => {
    const storage = fakeStorage()
    const read = deferred<List[] | null>()
    storage.readLists.mockReturnValueOnce(read.promise)
    const { store } = setup(fakeService([list('l1', 'Großeinkauf')]), ANNA, storage)

    await store.load('g1')
    read.resolve([list('l1', 'Wocheneinkauf'), list('l2', 'Drogerie')])
    await flushPromises()

    expect(names(store.listsOf('g1'))).toEqual(['Großeinkauf'])
  })

  // Offline each request fails at once, long before a slow device answers.
  it('shows the stored lists when a second load fails before they were read', async () => {
    const service = fakeService()
    service.list.mockRejectedValue(new ApiError('NETWORK'))
    const storage = fakeStorage()
    const read = deferred<List[] | null>()
    storage.readLists.mockReturnValueOnce(read.promise)
    const { store, events } = setup(service, ANNA, storage)

    void store.load('g1')
    void store.load('g1')
    await flushPromises()
    // No error yet: the stored lists may still come.
    expect(store.statusOf('g1')).toBe('loading')
    events.emit(deleted('l2'))
    read.resolve([list('l1', 'Wocheneinkauf'), list('l2', 'Drogerie')])
    await flushPromises()

    // The one deleted meanwhile stays gone.
    expect(names(store.listsOf('g1'))).toEqual(['Wocheneinkauf'])
    expect(store.knows('g1')).toBe(true)
    expect(store.statusOf('g1')).toBe('error')
    expect(store.errorCodeOf('g1')).toBe('NETWORK')
  })

  it('keeps a newer list from an event over the stored one', async () => {
    const service = fakeService()
    service.list.mockReturnValueOnce(deferred<List[]>().promise)
    const storage = fakeStorage()
    const read = deferred<List[] | null>()
    storage.readLists.mockReturnValueOnce(read.promise)
    const { store, events } = setup(service, ANNA, storage)

    void store.load('g1')
    events.emit(changed(later(list('l1', 'x'), 2, { name: 'Großeinkauf' })))
    read.resolve([list('l1', 'Wocheneinkauf'), list('l2', 'Drogerie')])
    await flushPromises()

    expect(names(store.listsOf('g1'))).toEqual(['Großeinkauf', 'Drogerie'])
  })

  it('does not bring back a list deleted before the stored lists were read', async () => {
    const service = fakeService()
    service.list.mockReturnValueOnce(deferred<List[]>().promise)
    const storage = fakeStorage()
    const read = deferred<List[] | null>()
    storage.readLists.mockReturnValueOnce(read.promise)
    const { store, events } = setup(service, ANNA, storage)

    void store.load('g1')
    events.emit(deleted('l1'))
    read.resolve([list('l1', 'Wocheneinkauf')])
    await flushPromises()

    expect(store.listsOf('g1')).toEqual([])
  })

  it('writes the lists back after a load, own writes and events', async () => {
    const storage = fakeStorage()
    const { store, events } = setup(fakeService([list('l1', 'Wocheneinkauf')]), ANNA, storage)

    await store.load('g1')
    await flushPromises()
    expect(storage.writeLists).toHaveBeenCalledWith(ANNA, 'g1', expect.anything())
    expect(names(storage.lists.g1 ?? [])).toEqual(['Wocheneinkauf'])

    await store.create('g1', 'Drogerie', 'drugstore')
    await flushPromises()
    expect(names(storage.lists.g1 ?? [])).toEqual(['Wocheneinkauf', 'Drogerie'])

    events.emit(changed(later(list('l1', 'x'), 2, { name: 'Großeinkauf' })))
    await flushPromises()
    expect(names(storage.lists.g1 ?? []).sort()).toEqual(['Drogerie', 'Großeinkauf'])

    events.emit(deleted('l1'))
    await flushPromises()
    expect(names(storage.lists.g1 ?? [])).toEqual(['Drogerie'])
  })

  it('writes once for several changes in one go', async () => {
    const storage = fakeStorage()
    const service = fakeService([list('l1', 'A'), list('l2', 'B')])
    const { store, events } = setup(service, ANNA, storage)
    await store.load('g1')
    await flushPromises()
    storage.writeLists.mockClear()

    events.emit(deleted('l1'))
    events.emit(deleted('l2'))
    await flushPromises()

    expect(storage.updateLists).toHaveBeenCalledOnce()
    expect(storage.writeLists).not.toHaveBeenCalled()
    expect(storage.lists.g1).toEqual([])
  })

  // The answer no longer lists l2, so the store calls forgetItems before it
  // schedules its write: the moment to send an event into the same write.
  it.each([
    ['before', (emit: () => void) => emit()],
    ['after', (emit: () => void) => queueMicrotask(emit)],
  ])('writes all lists when an event comes right %s a load answer', async (_, send) => {
    const storage = fakeStorage()
    const service = fakeService([list('l1', 'A'), list('l2', 'B')])
    const { store, events, forgetItems } = setup(service, ANNA, storage)
    await store.load('g1')
    await flushPromises()
    storage.writeLists.mockClear()
    service.list.mockResolvedValueOnce([list('l1', 'A')])
    forgetItems.mockImplementationOnce(() => send(() => events.emit(changed(list('l3', 'C')))))

    await store.load('g1')
    await flushPromises()

    expect(storage.writeLists).toHaveBeenCalledOnce()
    expect(storage.updateLists).not.toHaveBeenCalled()
    expect(names(storage.lists.g1 ?? [])).toContain('A')
    expect(names(storage.lists.g1 ?? [])).not.toContain('B')
  })

  it('stores what arrived before the stored lists were read', async () => {
    const service = fakeService()
    service.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const storage = fakeStorage()
    const read = deferred<List[] | null>()
    storage.readLists.mockReturnValueOnce(read.promise)
    storage.lists.g1 = [list('l1', 'Eins'), list('l2', 'Zwei')]
    const { store, events } = setup(service, ANNA, storage)

    const loading = store.load('g1')
    events.emit(changed(list('l3', 'Drei')))
    events.emit(deleted('l1'))
    read.resolve(storage.lists.g1)
    await loading
    await flushPromises()

    expect(names(storage.lists.g1)).toEqual(['Zwei', 'Drei'])
    expect(storage.writeLists).not.toHaveBeenCalled()
  })

  it('writes nothing for a group the user leaves right after a change', async () => {
    const storage = fakeStorage()
    const { store, events } = setup(fakeService([list('l1', 'A')]), ANNA, storage)
    await store.load('g1')
    await flushPromises()

    events.emit(changed(later(list('l1', 'x'), 2)))
    events.emit(removedFrom('g1'))
    await flushPromises()

    expect(storage.updateLists).not.toHaveBeenCalled()
    expect(storage.lists).toEqual({})
  })

  it('removes the stored lists of a group the user left', async () => {
    const storage = fakeStorage({ g2: [list('l2', 'Familie', 'g2')] })
    const { store, events } = setup(fakeService([list('l1', 'A')]), ANNA, storage)
    await store.load('g1')
    await flushPromises()

    events.emit(removedFrom('g1'))
    // Never loaded in this session, but stored from an earlier one.
    store.forgetGroup('g2')
    await flushPromises()

    expect(storage.removeLists).toHaveBeenCalledWith(ANNA, 'g1')
    expect(storage.removeLists).toHaveBeenCalledWith(ANNA, 'g2')
    expect(storage.lists).toEqual({})
  })

  it('writes nothing before the stored lists were read', async () => {
    const service = fakeService()
    service.list.mockReturnValueOnce(deferred<List[]>().promise)
    const storage = fakeStorage()
    storage.readLists.mockReturnValueOnce(deferred<List[] | null>().promise)
    const { store } = setup(service, ANNA, storage)

    void store.load('g1')
    await store.create('g1', 'Drogerie', 'drugstore')
    await flushPromises()

    expect(storage.writeLists).not.toHaveBeenCalled()
  })

  it('writes nothing from a load of the previous user', async () => {
    const service = fakeService()
    const request = deferred<List[]>()
    service.list.mockReturnValueOnce(request.promise)
    const storage = fakeStorage()
    const { store, user } = setup(service, ANNA, storage)

    void store.load('g1')
    await flushPromises()
    user.value = BEN
    await flushPromises()
    request.resolve([list('l1', 'A')])
    await flushPromises()

    expect(storage.writeLists).not.toHaveBeenCalled()
  })
})

// Whether listsOf() is all the household has, or only what arrived by an
// event or as the answer to an own write (#595).
describe('lists store: knows', () => {
  const offline = () => new ApiError('NETWORK')

  it('knows a group once the server answered, also without lists', async () => {
    const service = fakeService([list('l1', 'Eins')])
    const request = deferred<List[]>()
    service.list.mockReturnValueOnce(request.promise)
    const { store } = setup(service)
    expect(store.knows('g1')).toBe(false)

    const loading = store.load('g1')
    await flushPromises()
    expect(store.knows('g1')).toBe(false)
    request.resolve([])
    await loading

    expect(store.knows('g1')).toBe(true)
    expect(store.knows('g2')).toBe(false)
  })

  it.each([
    ['with lists', [list('l1', 'Eins')]],
    ['without lists', []],
  ])('knows a group stored %s when the server cannot be reached', async (_, stored) => {
    const service = fakeService()
    service.list.mockRejectedValue(offline())
    const { store } = setup(service, ANNA, fakeStorage({ g1: stored }))

    await store.load('g1')

    expect(store.statusOf('g1')).toBe('error')
    expect(store.knows('g1')).toBe(true)
  })

  it('does not know a group of which it has only new lists', async () => {
    const service = fakeService()
    service.list.mockRejectedValue(offline())
    const { store, events } = setup(service)
    await store.load('g1')

    events.emit(changed(list('l1', 'Neu')))
    await store.create('g1', 'Drogerie', 'drugstore')

    expect(names(store.listsOf('g1'))).toEqual(['Neu', 'Drogerie'])
    expect(store.knows('g1')).toBe(false)
  })

  it('still knows a group when loading it again fails', async () => {
    const service = fakeService([list('l1', 'Eins')])
    const { store } = setup(service)
    await store.load('g1')

    service.list.mockRejectedValueOnce(offline())
    await store.load('g1')

    expect(store.knows('g1')).toBe(true)
  })

  it('no longer knows a group the user left, also when an answer comes late', async () => {
    const service = fakeService([list('l1', 'Eins')])
    const { store, events } = setup(service)
    await store.load('g1')
    const late = deferred<List[]>()
    service.list.mockReturnValueOnce(late.promise)
    const loading = store.load('g1')

    events.emit(removedFrom('g1'))
    expect(store.knows('g1')).toBe(false)
    late.resolve([list('l1', 'Eins')])
    await loading

    expect(store.knows('g1')).toBe(false)
  })

  it('no longer knows a group after the user changed', async () => {
    const { store, user } = setup(fakeService([list('l1', 'Eins')]))
    await store.load('g1')

    user.value = BEN
    await flushPromises()

    expect(store.knows('g1')).toBe(false)
  })
})

// What the device holds counts as all lists of the household after the next
// start, so a part must never be stored (#595).
describe('lists store: a partly known group on the device', () => {
  const offline = () => new ApiError('NETWORK')

  // Loading failed and the device had nothing stored.
  async function setupUnknown() {
    const service = fakeService([list('l1', 'Eins'), list('l2', 'Zwei')])
    service.list.mockRejectedValueOnce(offline())
    const storage = fakeStorage()
    const context = setup(service, ANNA, storage)
    await context.store.load('g1')
    return { ...context, service, storage }
  }

  it('shows a list from an event but does not store it', async () => {
    const { store, events, storage } = await setupUnknown()

    events.emit(changed(list('l3', 'Neu')))
    await flushPromises()

    expect(names(store.listsOf('g1'))).toEqual(['Neu'])
    expect(storage.lists).toEqual({})
  })

  it('shows its own new list but does not store it', async () => {
    const { store, storage } = await setupUnknown()

    await store.create('g1', 'Drogerie', 'drugstore')
    await flushPromises()

    expect(names(store.listsOf('g1'))).toEqual(['Drogerie'])
    expect(storage.lists).toEqual({})
  })

  it('does not store the group as empty when its only known list is deleted', async () => {
    const { store, events, storage } = await setupUnknown()
    events.emit(changed(list('l3', 'Neu')))
    await flushPromises()

    events.emit(deleted('l3'))
    await flushPromises()

    expect(store.listsOf('g1')).toEqual([])
    expect(storage.lists).toEqual({})
  })

  it('leaves alone what another tab stored meanwhile', async () => {
    const { events, storage } = await setupUnknown()
    storage.lists.g1 = [list('l1', 'Eins'), list('l2', 'Zwei')]

    events.emit(changed(list('l3', 'Neu')))
    await flushPromises()

    expect(names(storage.lists.g1)).toEqual(['Eins', 'Zwei'])
  })

  it('stores all lists once loading works', async () => {
    const { store, events, storage } = await setupUnknown()
    events.emit(changed(list('l2', 'Zwei')))

    await store.load('g1')
    await flushPromises()

    expect(names(storage.lists.g1 ?? [])).toEqual(['Eins', 'Zwei'])
  })

  it('goes on storing a group that was stored without lists', async () => {
    const service = fakeService()
    service.list.mockRejectedValueOnce(offline())
    const storage = fakeStorage({ g1: [] })
    const { store, events } = setup(service, ANNA, storage)
    await store.load('g1')

    events.emit(changed(list('l1', 'Neu')))
    await flushPromises()

    expect(names(storage.lists.g1 ?? [])).toEqual(['Neu'])
  })

  it('does not take a late answer from before leaving for the state after a new invitation', async () => {
    const service = fakeService()
    const late = deferred<List[]>()
    service.list.mockReturnValueOnce(late.promise)
    const storage = fakeStorage()
    const { store, events } = setup(service, ANNA, storage)
    const loading = store.load('g1')
    events.emit(removedFrom('g1'))
    late.resolve([list('l1', 'Eins')])
    await loading

    // Invited again, but the lists cannot be loaded.
    service.list.mockRejectedValueOnce(offline())
    await store.load('g1')
    events.emit(changed(list('l3', 'Neu')))
    await flushPromises()

    expect(names(store.listsOf('g1'))).toEqual(['Neu'])
    expect(storage.lists).toEqual({})
  })

  // On the real localData: writeLists also deletes the items of the lists
  // that are missing, which the fake above does not do.
  describe('with a real database that another tab blocks', () => {
    let blockingTab: IDBDatabase

    beforeEach(async () => {
      indexedDB = new IDBFactory()
      const older = LOCAL_DATA_DB_VERSION - 1
      const old = createLocalData(LOCAL_DATA_DB_NAME, older)
      await old.claim(makeUser({ id: ANNA }))
      await old.writeLists(ANNA, 'g1', [list('l1', 'Eins'), list('l2', 'Zwei', 'g1', ARCHIVED_AT)])
      await old.writeItems(ANNA, 'l1', [makeItem({ id: 'i1', listId: 'l1' })])
      await old.writeItems(ANNA, 'l2', [makeItem({ id: 'i2', listId: 'l2' })])
      blockingTab = await new Promise((resolve, reject) => {
        const req = indexedDB.open(LOCAL_DATA_DB_NAME, older)
        req.onsuccess = () => resolve(req.result)
        req.onerror = () => reject(req.error as Error)
      })
      vi.spyOn(console, 'warn').mockImplementation(() => {})
    })
    afterEach(() => {
      blockingTab.close()
      vi.restoreAllMocks()
    })

    it('keeps the stored lists and items when an event comes before the answer', async () => {
      const data = createLocalData(LOCAL_DATA_DB_NAME, LOCAL_DATA_DB_VERSION, 10)
      const service = fakeService()
      const request = deferred<List[]>()
      service.list.mockReturnValueOnce(request.promise)
      const readLists = vi.spyOn(data, 'readLists')
      const { store, events } = setup(service, ANNA, data)
      const loading = store.load('g1')
      expect(await readLists.mock.results[0]?.value).toBeNull()

      const opened = new Promise<void>((resolve) => data.onOpenedLate(resolve))
      blockingTab.close()
      await opened
      events.emit(changed(list('l3', 'Neu')))
      await flushPromises()

      // The read waits for a write that is on its way.
      expect(names((await data.readLists(ANNA, 'g1')) ?? [])).toEqual(['Eins', 'Zwei'])

      request.resolve([
        list('l1', 'Eins'),
        list('l2', 'Zwei', 'g1', ARCHIVED_AT),
        list('l3', 'Neu'),
      ])
      await loading
      await flushPromises()

      expect(names((await data.readLists(ANNA, 'g1')) ?? [])).toEqual(['Eins', 'Zwei', 'Neu'])
      expect(await data.readItems(ANNA, 'l1')).toHaveLength(1)
      expect(await data.readItems(ANNA, 'l2')).toHaveLength(1)
    })
  })
})

// Tab A was offline while tab B went on, so A holds an older state of the
// household when an event reaches it before the answer of its next load
// (#605). Both on the real localData, whose writeLists also deletes items.
describe('lists store: two tabs on one database', () => {
  const one = list('l1', 'Eins')
  const two = list('l2', 'Zwei')
  const archived = list('l3', 'Archiviert', 'g1', ARCHIVED_AT)

  // A tab with its own store and connection that has loaded these lists.
  async function openTab(lists: List[]) {
    setActivePinia(createPinia())
    const data = createLocalData()
    const service = fakeService(lists)
    const context = setup(service, ANNA, data)
    await context.store.load('g1')
    await stored()
    return { ...context, service, data }
  }

  // What the device holds. The read waits for writes that are on their way.
  async function stored() {
    await flushPromises()
    return (await createLocalData().readLists(ANNA, 'g1')) ?? []
  }

  beforeEach(async () => {
    indexedDB = new IDBFactory()
    await createLocalData().claim(makeUser({ id: ANNA }))
  })

  it('keeps a list only the other tab knows, with its items', async () => {
    const a = await openTab([one])
    const b = await openTab([one, two, archived])
    await b.data.writeItems(ANNA, 'l3', [makeItem({ id: 'i3', listId: 'l3' })])

    a.events.emit(changed(later(one, 2, { name: 'Eins neu' })))
    expect(names(await stored())).toEqual(['Eins neu', 'Zwei', 'Archiviert'])

    await a.store.create('g1', 'Drogerie', 'drugstore')
    a.events.emit(deleted('l1'))

    expect(names(await stored())).toEqual(['Zwei', 'Archiviert', 'Drogerie'])
    expect(await b.data.readItems(ANNA, 'l3')).toHaveLength(1)
  })

  it('does not bring back a list the other tab knows to be deleted', async () => {
    const a = await openTab([one, two])
    const b = await openTab([one, two])
    b.events.emit(deleted('l2'))
    await stored()

    a.events.emit(changed(later(one, 2, { name: 'Eins neu' })))

    expect(names(await stored())).toEqual(['Eins neu'])
  })

  it('does not replace a newer state of the same list', async () => {
    const a = await openTab([one])
    const b = await openTab([one])
    b.events.emit(changed(later(one, 3, { name: 'Neuer' })))
    await stored()

    a.events.emit(changed(later(one, 2, { name: 'Älter' })))

    expect(names(await stored())).toEqual(['Neuer'])
  })

  it('removes a list it is told about but never held, with its items', async () => {
    const a = await openTab([one])
    const b = await openTab([one, two])
    await b.data.writeItems(ANNA, 'l2', [makeItem({ id: 'i2', listId: 'l2' })])

    a.events.emit(deleted('l2'))

    expect(names(await stored())).toEqual(['Eins'])
    expect(await b.data.readItems(ANNA, 'l2')).toBeNull()
  })

  it('still removes what a load answer no longer lists', async () => {
    const a = await openTab([one])
    const b = await openTab([one, two])
    await b.data.writeItems(ANNA, 'l2', [makeItem({ id: 'i2', listId: 'l2' })])

    await a.store.load('g1')

    expect(names(await stored())).toEqual(['Eins'])
    expect(await b.data.readItems(ANNA, 'l2')).toBeNull()
  })
})
