import 'fake-indexeddb/auto'
import { IDBFactory } from 'fake-indexeddb'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import type { GroupsService } from '@/services/api/groups'
import type { ItemsService } from '@/services/api/items'
import type { ListsService } from '@/services/api/lists'
import {
  createLocalData,
  LOCAL_DATA_DB_NAME,
  LOCAL_DATA_DB_VERSION,
  type LocalData,
} from '@/services/storage/localData'
import { defineGroupsStore } from '@/stores/groups'
import { defineItemsStore } from '@/stores/items'
import { defineListsStore } from '@/stores/lists'
import { makeGroup, makeItem, makeList, makeUser } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import type { ServerMessage } from '@/types/api'

import { installPreload, type PreloadTarget } from '../preload'
import { createFakeOutbox } from './fakeOutbox'
import { createFakeServerEvents } from './fakeServerEvents'

const READY: ServerMessage = { type: 'ready' }

/**
 * Stores with two households: g1 has the active lists l1 and l2, g2 has l3.
 * Every load works; tests override single functions.
 */
function fakeTarget() {
  const user = { id: 'anna' as string | null }
  const features = { recipes: true }
  const socket = { connected: true }
  const covered: Record<string, string[]> = { g1: ['l1', 'l2'], g2: ['l3'] }
  return {
    user,
    features,
    socket,
    connected: () => socket.connected,
    userId: vi.fn<PreloadTarget['userId']>(() => user.id),
    loadGroups: vi.fn<PreloadTarget['loadGroups']>(() => Promise.resolve()),
    groupIds: vi.fn<PreloadTarget['groupIds']>(() => ['g1', 'g2']),
    loadLists: vi.fn<PreloadTarget['loadLists']>(() => Promise.resolve()),
    loadGroupItems: vi.fn<PreloadTarget['loadGroupItems']>((groupId) =>
      Promise.resolve(covered[groupId] ?? []),
    ),
    loadSuggestions: vi.fn<PreloadTarget['loadSuggestions']>(() => Promise.resolve()),
    reloadItems: vi.fn<PreloadTarget['reloadItems']>(),
    recipesEnabled: vi.fn<PreloadTarget['recipesEnabled']>(() => features.recipes),
    syncRecipes: vi.fn<PreloadTarget['syncRecipes']>(() => Promise.resolve()),
  }
}

function setup(target = fakeTarget()) {
  const events = createFakeServerEvents()
  const lateListeners = new Set<() => void>()
  const stop = installPreload(events, target, {
    onOpenedLate(listener) {
      lateListeners.add(listener)
      return () => lateListeners.delete(listener)
    },
  })
  const openLate = () => lateListeners.forEach((listener) => listener())
  return { target, events, stop, openLate }
}

describe('installPreload', () => {
  it('loads nothing before ready', async () => {
    const { target } = setup()
    await flushPromises()

    expect(target.loadGroups).not.toHaveBeenCalled()
  })

  it('loads the lists, items and suggestions of every household after ready', async () => {
    const { target, events } = setup()

    events.emit(READY)
    await flushPromises()

    expect(target.loadGroups).toHaveBeenCalledTimes(1)
    expect(target.loadLists.mock.calls).toEqual([['g1'], ['g2']])
    expect(target.loadGroupItems.mock.calls).toEqual([['g1'], ['g2']])
    expect(target.loadSuggestions.mock.calls).toEqual([['g1'], ['g2']])
  })

  it('takes the households only once they are loaded', async () => {
    const target = fakeTarget()
    const groups = deferred<void>()
    target.loadGroups.mockReturnValueOnce(groups.promise)
    const { events } = setup(target)

    events.emit(READY)
    await flushPromises()
    expect(target.groupIds).not.toHaveBeenCalled()

    groups.resolve()
    await flushPromises()
    expect(target.loadLists).toHaveBeenCalledTimes(2)
  })

  it('reloads the other loaded items after the households answered', async () => {
    const target = fakeTarget()
    const g2 = deferred<string[] | null>()
    target.loadGroupItems.mockImplementation((groupId) =>
      groupId === 'g2' ? g2.promise : Promise.resolve(['l1', 'l2']),
    )
    const { events } = setup(target)

    events.emit(READY)
    await flushPromises()
    expect(target.reloadItems).not.toHaveBeenCalled()

    g2.resolve(['l3'])
    await flushPromises()
    expect(target.reloadItems).toHaveBeenCalledWith(new Set(['l1', 'l2', 'l3']))
  })

  it('calls reloadItems without waiting for loadSuggestions', async () => {
    const target = fakeTarget()
    const pendingSuggestions = deferred<void>()
    target.loadSuggestions.mockReturnValue(pendingSuggestions.promise)
    const { events } = setup(target)

    events.emit(READY)
    await flushPromises()

    expect(target.loadSuggestions.mock.calls).toEqual([['g1'], ['g2']])
    expect(target.reloadItems).toHaveBeenCalledWith(new Set(['l1', 'l2', 'l3']))
  })

  it('reloads the lists of a household whose request failed one by one', async () => {
    const target = fakeTarget()
    target.loadGroupItems.mockImplementation((groupId) =>
      Promise.resolve(groupId === 'g1' ? null : ['l3']),
    )
    const { events } = setup(target)

    events.emit(READY)
    await flushPromises()

    expect(target.reloadItems).toHaveBeenCalledWith(new Set(['l3']))
  })

  it('does nothing while nobody is signed in', async () => {
    const target = fakeTarget()
    target.user.id = null
    const { events } = setup(target)

    events.emit(READY)
    await flushPromises()

    expect(target.loadGroups).not.toHaveBeenCalled()
    expect(target.syncRecipes).not.toHaveBeenCalled()
  })

  describe('recipes', () => {
    it('syncs the own recipes once after every ready', async () => {
      const { target, events } = setup()

      events.emit(READY)
      await flushPromises()
      expect(target.syncRecipes).toHaveBeenCalledTimes(1)

      events.emit(READY)
      await flushPromises()
      expect(target.syncRecipes).toHaveBeenCalledTimes(2)
    })

    it('syncs nothing where the server does not serve recipes', async () => {
      const target = fakeTarget()
      target.features.recipes = false
      const { events } = setup(target)

      events.emit(READY)
      await flushPromises()

      expect(target.syncRecipes).not.toHaveBeenCalled()
      // The rest loads as before.
      expect(target.loadGroups).toHaveBeenCalledTimes(1)
    })

    it('does not wait for the households, nor they for the recipes', async () => {
      const target = fakeTarget()
      const groups = deferred<void>()
      const recipes = deferred<void>()
      target.loadGroups.mockReturnValueOnce(groups.promise)
      target.syncRecipes.mockReturnValueOnce(recipes.promise)
      const { events } = setup(target)

      events.emit(READY)
      await flushPromises()
      expect(target.syncRecipes).toHaveBeenCalledTimes(1)

      groups.resolve()
      await flushPromises()
      expect(target.reloadItems).toHaveBeenCalledTimes(1)
      recipes.resolve()
    })
  })

  it('stops when another user signed in while the households loaded', async () => {
    const target = fakeTarget()
    const groups = deferred<void>()
    target.loadGroups.mockReturnValueOnce(groups.promise)
    const { events } = setup(target)

    events.emit(READY)
    target.user.id = 'ben'
    groups.resolve()
    await flushPromises()

    expect(target.loadLists).not.toHaveBeenCalled()
    expect(target.loadGroupItems).not.toHaveBeenCalled()
    expect(target.loadSuggestions).not.toHaveBeenCalled()
  })

  it('does not reload items for another user who signed in meanwhile', async () => {
    const target = fakeTarget()
    const items = deferred<string[] | null>()
    target.loadGroupItems.mockReturnValue(items.promise)
    const { events } = setup(target)

    events.emit(READY)
    await flushPromises()
    target.user.id = 'ben'
    items.resolve(['l1'])
    await flushPromises()

    expect(target.reloadItems).not.toHaveBeenCalled()
  })

  it('loads everything again when the database opened late', async () => {
    const { target, events, openLate } = setup()
    events.emit(READY)
    await flushPromises()

    openLate()
    await flushPromises()

    expect(target.loadGroups).toHaveBeenCalledTimes(2)
    expect(target.loadLists.mock.calls).toEqual([['g1'], ['g2'], ['g1'], ['g2']])
    expect(target.reloadItems).toHaveBeenCalledTimes(2)
  })

  it('loads nothing when the database opened late without a connection', async () => {
    const target = fakeTarget()
    target.socket.connected = false
    const { openLate } = setup(target)

    openLate()
    await flushPromises()

    expect(target.loadGroups).not.toHaveBeenCalled()
  })

  it('stops listening when stopped', async () => {
    const { target, events, stop, openLate } = setup()

    stop()
    events.emit(READY)
    openLate()
    await flushPromises()

    expect(events.count('ready')).toBe(0)
    expect(target.loadGroups).not.toHaveBeenCalled()
  })
})

// The real stores on the real localData: a tab of an older app version blocks
// the database while they load, so nothing of it is stored (#568).
describe('installPreload: a database that opens late', () => {
  const ANNA = '0190a8c4-0000-7000-8000-00000000000a'
  const BEN = '0190a8c4-0000-7000-8000-00000000000b'
  const HOUSEHOLD = makeGroup({ id: 'g1', name: 'WG' })
  const LIST = makeList({ id: 'l1', groupId: 'g1', name: 'Supermarkt' })
  const MILK = makeItem({ id: 'i1', listId: 'l1', name: 'Milch' })

  let blockingTab: IDBDatabase
  let data: LocalData

  beforeEach(() => {
    setActivePinia(createPinia())
    indexedDB = new IDBFactory()
    vi.spyOn(console, 'warn').mockImplementation(() => {})
  })
  afterEach(() => {
    blockingTab.close()
    vi.restoreAllMocks()
  })

  // The database belongs to `owner`, who has stored an older state.
  async function blockedDatabase(owner: string) {
    const older = LOCAL_DATA_DB_VERSION - 1
    const old = createLocalData(LOCAL_DATA_DB_NAME, older)
    await old.claim(makeUser({ id: owner }))
    await old.writeGroups(owner, [makeGroup({ id: 'g1', name: 'Alt' })])
    await old.writeLists(owner, 'g1', [makeList({ id: 'l0', groupId: 'g1', name: 'Alt' })])
    blockingTab = await new Promise((resolve, reject) => {
      const req = indexedDB.open(LOCAL_DATA_DB_NAME, older)
      req.onsuccess = () => resolve(req.result)
      req.onerror = () => reject(req.error as Error)
    })
    data = createLocalData(LOCAL_DATA_DB_NAME, LOCAL_DATA_DB_VERSION, 10)
  }

  // Anna's stores, preloaded once while the database is blocked.
  async function preloaded() {
    const events = createFakeServerEvents()
    const user = () => ANNA
    const items = defineItemsStore(
      {
        list: vi.fn(() => Promise.resolve([MILK])),
        listGroup: vi.fn(() => Promise.resolve({ listIds: ['l1'], items: [MILK] })),
      } as Partial<ItemsService> as ItemsService,
      user,
      events,
      data,
      { openOutbox: createFakeOutbox().open },
    )()
    const lists = defineListsStore(
      { list: vi.fn(() => Promise.resolve([LIST])) } as Partial<ListsService> as ListsService,
      user,
      events,
      items.forgetList,
      data,
    )()
    const groups = defineGroupsStore(
      {
        list: vi.fn(() => Promise.resolve([HOUSEHOLD])),
      } as Partial<GroupsService> as GroupsService,
      user,
      events,
      lists.forgetGroup,
      data,
    )()
    const reloadItems = vi.fn((skip: ReadonlySet<string>) => items.reloadLoaded(skip))
    installPreload(
      events,
      {
        userId: user,
        connected: () => true,
        loadGroups: groups.load,
        groupIds: () => groups.groups.map((group) => group.id),
        loadLists: lists.load,
        loadGroupItems: items.loadGroup,
        loadSuggestions: () => Promise.resolve(),
        reloadItems,
        recipesEnabled: () => false,
        syncRecipes: () => Promise.resolve(),
      },
      data,
    )
    events.emit(READY)
    await vi.waitFor(() => expect(reloadItems).toHaveBeenCalledTimes(1))
    // Until the stores have given up on the database.
    expect(await data.readMe()).toBeNull()
  }

  async function openLate() {
    const opened = new Promise<void>((resolve) => data.onOpenedLate(resolve))
    blockingTab.close()
    await opened
  }

  const stored = async () => ({
    groups: await data.readGroups(ANNA),
    lists: await data.readLists(ANNA, 'g1'),
    items: await data.readItems(ANNA, 'l1'),
  })
  const LOADED = { groups: [HOUSEHOLD], lists: [LIST], items: [MILK] }

  it('stores what was loaded while it was blocked', async () => {
    await blockedDatabase(ANNA)
    await preloaded()

    await openLate()

    await vi.waitFor(async () => expect(await stored()).toEqual(LOADED))
  })

  it('stores it after the claim if the database belonged to someone else', async () => {
    await blockedDatabase(BEN)
    await preloaded()

    await openLate()
    await flushPromises()
    // As the auth store does once it asked the server.
    await data.claim(makeUser({ id: ANNA }))

    await vi.waitFor(async () => expect(await stored()).toEqual(LOADED))
  })
})
