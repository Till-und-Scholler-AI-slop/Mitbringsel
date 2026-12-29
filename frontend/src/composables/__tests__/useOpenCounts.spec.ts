import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'

import { ApiError } from '@/services/api/client'
import type { LocalData } from '@/services/storage/localData'
import { useItemsStore } from '@/stores/items'
import { useListsStore } from '@/stores/lists'
import { makeItem, makeList } from '@/test/fixtures'
import {
  createFakeStores,
  type FakeServices,
  type FakeStoresContext,
  type MockedService,
} from '@/test/stores'
import type { Item, List } from '@/types/api'

import { useOpenCounts } from '../useOpenCounts'

let listsService: FakeServices['lists']
let itemsService: FakeServices['items']
let itemsStorage: MockedService<LocalData>
let events: FakeStoresContext['events']

function list(id: string, groupId: string, archivedAt: string | null = null): List {
  return makeList({ id, groupId, name: id, archivedAt })
}

function item(id: string, listId: string, checked = false): Item {
  return makeItem({
    id,
    listId,
    name: id,
    checked,
    checkedBy: checked ? 'u1' : null,
    checkedAt: checked ? '2026-01-02T10:00:00Z' : null,
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  const fake = createFakeStores()
  listsService = fake.services.lists
  itemsService = fake.services.items
  itemsStorage = fake.storage
  events = fake.events
})

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useOpenCounts', () => {
  it('returns null while lists or items have not been loaded yet', async () => {
    const lists = useListsStore()
    const items = useItemsStore()
    const { openInList, openInGroup } = useOpenCounts()

    expect(openInList('l1')).toBeNull()
    expect(openInGroup('g1')).toBeNull()

    listsService.list.mockResolvedValue([list('l1', 'g1'), list('l2', 'g1')])
    await lists.load('g1')
    expect(openInGroup('g1')).toBeNull()

    // One active list loaded, the other still idle: household total stays unknown.
    itemsService.list.mockResolvedValue([item('i1', 'l1')])
    await items.load('l1')
    expect(openInList('l1')).toBe(1)
    expect(openInList('l2')).toBeNull()
    expect(openInGroup('g1')).toBeNull()
  })

  it('returns null while loading or after a failed first load without stored items', async () => {
    const items = useItemsStore()
    const { openInList } = useOpenCounts()

    let resolveLoad!: (loaded: Item[]) => void
    itemsService.list.mockImplementationOnce(
      () =>
        new Promise<Item[]>((resolve) => {
          resolveLoad = resolve
        }),
    )
    const pending = items.load('l1')
    expect(openInList('l1')).toBeNull()

    resolveLoad([])
    await pending
    expect(openInList('l1')).toBe(0)

    itemsService.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    await items.load('l2')
    expect(openInList('l2')).toBeNull()
  })

  it('uses items restored from local storage when a load fails offline', async () => {
    const items = useItemsStore()
    const { openInList } = useOpenCounts()

    itemsStorage.readItems.mockResolvedValueOnce([item('i1', 'l1', false), item('i2', 'l1', true)])
    itemsService.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    await items.load('l1')

    expect(items.statusOf('l1')).toBe('error')
    expect(openInList('l1')).toBe(1)
  })

  // Only a part of such a list is there, so its number would be wrong (#509).
  it('gives no number for a list that could not be loaded but has some items', async () => {
    const lists = useListsStore()
    const items = useItemsStore()
    const { openInList, openInGroup } = useOpenCounts()
    listsService.list.mockResolvedValue([list('l1', 'g1'), list('l2', 'g1')])
    itemsService.list.mockImplementation(async (listId) => {
      if (listId === 'l1') throw new ApiError('NETWORK')
      return [item('i2', 'l2')]
    })
    await Promise.all([lists.load('g1'), items.load('l1'), items.load('l2')])

    events.emit({
      type: 'itemChanged',
      payload: { groupId: 'g1', actorId: 'u2', item: item('i1', 'l1') },
    })
    await items.create('l1', { name: 'Milch' })
    expect(items.openItems('l1')).toHaveLength(2)

    expect(openInList('l1')).toBeNull()
    expect(openInList('l2')).toBe(1)
    expect(openInGroup('g1')).toBeNull()

    // The next load brings the rest.
    itemsService.list.mockResolvedValue([item('i1', 'l1'), item('i3', 'l1')])
    await items.load('l1')
    expect(openInList('l1')).toBe(3)
    expect(openInGroup('g1')).toBe(4)
  })

  // The same for the lists of a household (#595).
  it('gives no sum for a household that could not be loaded but has a list', async () => {
    const lists = useListsStore()
    const items = useItemsStore()
    const { openInList, openInGroup } = useOpenCounts()
    const sum = computed(() => openInGroup('g1'))
    listsService.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    await lists.load('g1')

    events.emit({
      type: 'listChanged',
      payload: { actorId: 'u2', list: list('l2', 'g1') },
    })
    itemsService.list.mockImplementation(async (listId) => [item(`i-${listId}`, listId)])
    await items.load('l2')
    expect(openInList('l2')).toBe(1)
    expect(sum.value).toBeNull()

    // The next load brings the rest.
    await items.load('l1')
    listsService.list.mockResolvedValue([list('l1', 'g1'), list('l2', 'g1')])
    await lists.load('g1')
    expect(sum.value).toBe(2)
  })

  // An outdated "0" could show for a moment before the answer, so not while loading.
  it('counts a list stored as empty as 0 once loading it failed (#596)', async () => {
    const items = useItemsStore()
    const { openInList } = useOpenCounts()
    const count = computed(() => openInList('l1'))
    itemsStorage.readItems.mockResolvedValueOnce([])
    let fail!: (err: Error) => void
    itemsService.list.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    const loading = items.load('l1')
    await vi.waitFor(() => expect(items.knows('l1')).toBe(true))
    expect(count.value).toBeNull()

    fail(new ApiError('NETWORK'))
    await loading
    expect(items.statusOf('l1')).toBe('error')
    expect(count.value).toBe(0)

    // Back online: somebody added an item meanwhile.
    itemsService.list.mockResolvedValueOnce([item('i1', 'l1')])
    await items.load('l1')
    expect(count.value).toBe(1)
  })

  it('counts 0 when the last item of a stored list is deleted offline (#596)', async () => {
    const items = useItemsStore()
    const { openInList } = useOpenCounts()
    itemsStorage.readItems.mockResolvedValueOnce([item('i1', 'l1')])
    itemsService.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    await items.load('l1')
    expect(openInList('l1')).toBe(1)

    items.startRemovingItem('i1')
    expect(openInList('l1')).toBe(0)
  })

  it('sums a household with a list stored as empty once loading failed (#596)', async () => {
    const lists = useListsStore()
    const items = useItemsStore()
    const { openInGroup } = useOpenCounts()
    itemsStorage.readLists.mockResolvedValueOnce([list('l1', 'g1'), list('l2', 'g1')])
    itemsStorage.readItems.mockImplementation(async (_, listId) =>
      listId === 'l1' ? [] : [item('i2', 'l2')],
    )
    listsService.list.mockRejectedValue(new ApiError('NETWORK'))
    itemsService.list.mockRejectedValue(new ApiError('NETWORK'))
    await Promise.all([lists.load('g1'), items.load('l1'), items.load('l2')])

    expect(openInGroup('g1')).toBe(1)
  })

  it('counts a household stored without lists as 0 once loading it failed (#596)', async () => {
    const lists = useListsStore()
    const { openInGroup } = useOpenCounts()
    const sum = computed(() => openInGroup('g1'))
    itemsStorage.readLists.mockResolvedValueOnce([])
    let fail!: (err: Error) => void
    listsService.list.mockReturnValueOnce(new Promise((_, reject) => (fail = reject)))
    const loading = lists.load('g1')
    await vi.waitFor(() => expect(lists.knows('g1')).toBe(true))
    expect(sum.value).toBeNull()

    fail(new ApiError('NETWORK'))
    await loading
    expect(sum.value).toBe(0)

    // Back online: somebody created a list meanwhile.
    listsService.list.mockResolvedValueOnce([list('l1', 'g1')])
    itemsService.list.mockResolvedValueOnce([item('i1', 'l1')])
    await Promise.all([lists.load('g1'), useItemsStore().load('l1')])
    expect(sum.value).toBe(1)
  })

  it('gives no number for an empty list or household that is gone', async () => {
    const lists = useListsStore()
    const items = useItemsStore()
    const { openInList, openInGroup } = useOpenCounts()
    itemsStorage.readLists.mockResolvedValueOnce([])
    itemsStorage.readItems.mockResolvedValueOnce([])
    listsService.list.mockRejectedValueOnce(new ApiError('GROUP_NOT_FOUND', 404))
    itemsService.list.mockRejectedValueOnce(new ApiError('LIST_NOT_FOUND', 404))
    await Promise.all([lists.load('g1'), items.load('l1')])

    expect(items.knows('l1')).toBe(true)
    expect(openInList('l1')).toBeNull()
    expect(lists.knows('g1')).toBe(true)
    expect(openInGroup('g1')).toBeNull()
  })

  it('counts open items per list and sums active lists per household', async () => {
    const lists = useListsStore()
    const items = useItemsStore()
    const { openInList, openInGroup } = useOpenCounts()

    listsService.list.mockResolvedValue([list('l1', 'g1'), list('l2', 'g1')])
    itemsService.listGroup.mockResolvedValue({
      listIds: ['l1', 'l2'],
      items: [item('i1', 'l1', false), item('i2', 'l1', false), item('i3', 'l1', true)],
    })
    await Promise.all([lists.load('g1'), items.loadGroup('g1')])

    expect(openInList('l1')).toBe(2)
    expect(openInList('l2')).toBe(0)
    expect(openInGroup('g1')).toBe(2)
  })

  it('leaves out archived lists even if they hold open items or were never loaded', async () => {
    const lists = useListsStore()
    const items = useItemsStore()
    const { openInGroup } = useOpenCounts()

    listsService.list.mockResolvedValue([
      list('l1', 'g1'),
      list('l-arch-loaded', 'g1', '2026-01-05T10:00:00Z'),
      list('l-arch-idle', 'g1', '2026-01-06T10:00:00Z'),
    ])
    itemsService.listGroup.mockResolvedValue({
      listIds: ['l1'],
      items: [item('i1', 'l1', false)],
    })
    itemsService.list.mockResolvedValue([item('i2', 'l-arch-loaded', false)])

    await Promise.all([lists.load('g1'), items.loadGroup('g1'), items.load('l-arch-loaded')])

    expect(openInGroup('g1')).toBe(1)
  })

  it('returns 0 for a loaded household without active lists', async () => {
    const lists = useListsStore()
    const { openInGroup } = useOpenCounts()

    listsService.list.mockResolvedValue([list('l-arch', 'g1', '2026-01-05T10:00:00Z')])
    await lists.load('g1')

    expect(openInGroup('g1')).toBe(0)
  })

  it('leaves out items hidden while being removed and brings them back on undo', async () => {
    const lists = useListsStore()
    const items = useItemsStore()
    const { openInList, openInGroup } = useOpenCounts()

    listsService.list.mockResolvedValue([list('l1', 'g1')])
    itemsService.listGroup.mockResolvedValue({
      listIds: ['l1'],
      items: [item('i1', 'l1', false), item('i2', 'l1', false)],
    })
    await Promise.all([lists.load('g1'), items.loadGroup('g1')])

    const removal = items.startRemovingItem('i1')
    expect(removal).not.toBeNull()
    expect(openInList('l1')).toBe(1)
    expect(openInGroup('g1')).toBe(1)

    removal!.undo()
    expect(openInList('l1')).toBe(2)
    expect(openInGroup('g1')).toBe(2)
  })

  it('updates reactively when an item is checked and unchecked', async () => {
    const lists = useListsStore()
    const items = useItemsStore()
    const { openInList, openInGroup } = useOpenCounts()

    listsService.list.mockResolvedValue([list('l1', 'g1')])
    itemsService.listGroup.mockResolvedValue({
      listIds: ['l1'],
      items: [item('i1', 'l1', false), item('i2', 'l1', false)],
    })
    await Promise.all([lists.load('g1'), items.loadGroup('g1')])

    const listCount = computed(() => openInList('l1'))
    const groupCount = computed(() => openInGroup('g1'))
    expect(listCount.value).toBe(2)
    expect(groupCount.value).toBe(2)

    await items.setChecked('i1', true)
    expect(listCount.value).toBe(1)
    expect(groupCount.value).toBe(1)

    await items.setChecked('i1', false)
    expect(listCount.value).toBe(2)
    expect(groupCount.value).toBe(2)
  })
})
