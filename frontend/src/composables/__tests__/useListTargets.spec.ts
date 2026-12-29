import { beforeEach, describe, expect, it } from 'vitest'
import { effectScope, nextTick } from 'vue'
import { flushPromises } from '@vue/test-utils'

import { ApiError } from '@/services/api/client'
import { rememberLastList } from '@/services/lastList'
import { rememberTarget } from '@/services/recentTargets'
import { makeGroup, makeItem, makeList } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Group, List } from '@/types/api'

import { searchTargets, useListTargets, type ListTarget } from '../useListTargets'

let fake: FakeStoresContext

const home = makeGroup({ id: 'g1', name: 'WG Kaiserstraße' })
const family = makeGroup({ id: 'g2', name: 'Familie Müller' })

function list(id: string, groupId: string, overrides: Partial<List> = {}): List {
  return makeList({
    id,
    groupId,
    name: id,
    createdAt: `2026-01-01T10:00:0${id.at(-1)}Z`,
    ...overrides,
  })
}

/** What the server answers; a household without an entry fails to load. */
function serve(groups: Group[], lists: Record<string, List[]>) {
  fake.services.groups.list.mockResolvedValue(groups)
  fake.services.lists.list.mockImplementation((groupId) =>
    lists[groupId] ? Promise.resolve(lists[groupId]) : Promise.reject(new ApiError('NETWORK')),
  )
}

const ids = (targets: readonly ListTarget[]) => targets.map((target) => target.list.id)

beforeEach(() => {
  localStorage.clear()
  fake = createFakeStores()
})

describe('useListTargets', () => {
  it('offers the active lists of all households, household by household', async () => {
    serve([home, family], {
      g1: [list('a1', 'g1'), list('a2', 'g1', { archivedAt: '2026-02-01T10:00:00Z' })],
      g2: [list('b1', 'g2'), list('b2', 'g2')],
    })
    const { state, targets, load } = useListTargets()
    expect(state.value).toBe('loading')

    load()
    await flushPromises()

    expect(state.value).toBe('ready')
    expect(targets.value.map(({ list, group }) => [group.name, list.id])).toEqual([
      ['WG Kaiserstraße', 'a1'],
      ['Familie Müller', 'b1'],
      ['Familie Müller', 'b2'],
    ])
  })

  it('knows the number of open items only once the store knows the list', async () => {
    serve([home], { g1: [list('a1', 'g1'), list('a2', 'g1')] })
    fake.services.items.list.mockImplementation((listId) =>
      Promise.resolve(
        listId === 'a1'
          ? [makeItem({ id: 'i1', listId }), makeItem({ id: 'i2', listId, checked: true })]
          : [],
      ),
    )
    const { targets, load } = useListTargets()
    load()
    await flushPromises()
    expect(targets.value.map(({ open }) => open)).toEqual([null, null])

    await Promise.all([fake.stores.items.load('a1'), fake.stores.items.load('a2')])
    expect(targets.value.map(({ open }) => open)).toEqual([1, 0])
  })

  it('reads households and lists from the device when started offline', async () => {
    fake.services.groups.list.mockRejectedValue(new ApiError('NETWORK'))
    fake.services.lists.list.mockRejectedValue(new ApiError('NETWORK'))
    fake.storage.readGroups.mockResolvedValue([home, family])
    fake.storage.readLists.mockImplementation((_, groupId) =>
      Promise.resolve(groupId === 'g1' ? [list('a1', 'g1')] : [list('b1', 'g2')]),
    )
    const { state, targets, missing, load } = useListTargets()
    load()
    await flushPromises()

    expect(state.value).toBe('ready')
    expect(ids(targets.value)).toEqual(['a1', 'b1'])
    expect(missing.value).toEqual([])
  })

  describe('a household stored without lists (#610)', () => {
    function stored(lists: Record<string, List[]>) {
      fake.storage.readGroups.mockResolvedValue([home, family])
      fake.storage.readLists.mockImplementation((_, groupId) =>
        Promise.resolve(lists[groupId] ?? null),
      )
      fake.services.groups.list.mockRejectedValue(new ApiError('NETWORK'))
      fake.services.lists.list.mockRejectedValue(new ApiError('NETWORK'))
    }

    it('has no list once loading failed, until the server knows better', async () => {
      stored({ g1: [], g2: [] })
      const answer = deferred<List[]>()
      fake.services.lists.list.mockReturnValue(answer.promise)
      const { state, targets, missing, load } = useListTargets()
      load()
      await flushPromises()
      expect(fake.stores.lists.knows('g1')).toBe(true)
      expect(state.value).toBe('loading')
      expect(missing.value.map(({ failed }) => failed)).toEqual([false, false])

      answer.reject(new ApiError('NETWORK'))
      await flushPromises()
      expect(state.value).toBe('no-list')
      expect(missing.value).toEqual([])

      serve([home, family], { g1: [list('a1', 'g1')], g2: [] })
      load()
      await flushPromises()
      expect(state.value).toBe('ready')
      expect(ids(targets.value)).toEqual(['a1'])
    })

    it('is not missing next to a household with lists', async () => {
      stored({ g1: [], g2: [list('b1', 'g2')] })
      const { state, targets, missing, preselect, load } = useListTargets()
      load()
      await flushPromises()
      expect(state.value).toBe('ready')
      expect(ids(targets.value)).toEqual(['b1'])
      expect(missing.value).toEqual([])
      expect(preselect()).toBe('b1')
    })

    it('does not hide that another household is not known', async () => {
      stored({ g1: [] })
      const { state, missing, load } = useListTargets()
      load()
      await flushPromises()
      expect(state.value).toBe('error')
      expect(missing.value).toEqual([{ group: family, failed: true }])
    })

    it('stays an error when the household is gone', async () => {
      stored({ g1: [], g2: [] })
      fake.services.lists.list.mockRejectedValue(new ApiError('GROUP_NOT_FOUND', 404))
      const { state, missing, load } = useListTargets()
      load()
      await flushPromises()
      expect(state.value).toBe('error')
      expect(missing.value).toHaveLength(2)
    })
  })

  it('loads only what is missing, and tries again what failed', async () => {
    serve([home, family], { g1: [list('a1', 'g1')] })
    const { state, missing, load } = useListTargets()
    load()
    await flushPromises()
    expect(state.value).toBe('ready')
    expect(missing.value).toEqual([{ group: family, failed: true }])
    expect(fake.services.lists.list).toHaveBeenCalledTimes(2)

    serve([home, family], { g2: [list('b1', 'g2')] })
    load()
    expect(missing.value).toEqual([{ group: family, failed: false }])
    await flushPromises()

    expect(missing.value).toEqual([])
    expect(fake.services.groups.list).toHaveBeenCalledOnce()
    expect(fake.services.lists.list).toHaveBeenCalledTimes(3)
  })

  it('stays ready while the lists of a new household load', async () => {
    serve([home], { g1: [list('a1', 'g1')] })
    const { state, targets, missing, load } = useListTargets()
    load()
    await flushPromises()
    expect(state.value).toBe('ready')

    const answer = deferred<List[]>()
    fake.services.groups.list.mockResolvedValue([home, family])
    fake.services.lists.list.mockReturnValue(answer.promise)
    await fake.stores.groups.load()
    await nextTick()
    expect(state.value).toBe('ready')
    expect(missing.value).toEqual([{ group: family, failed: false }])

    answer.resolve([list('b1', 'g2')])
    await flushPromises()
    expect(ids(targets.value)).toEqual(['a1', 'b1'])
  })

  it('loads nothing before it is asked to', async () => {
    serve([home], { g1: [list('a1', 'g1')] })
    useListTargets()
    await fake.stores.groups.load()
    await flushPromises()
    expect(fake.services.lists.list).not.toHaveBeenCalled()
  })

  it.each<[string, Group[] | null, Record<string, List[]>, string]>([
    ['the households fail', null, {}, 'error'],
    ['there is no household', [], {}, 'no-group'],
    ['no household has a list', [home, family], { g1: [], g2: [] }, 'no-list'],
    [
      'all lists are archived',
      [home],
      { g1: [list('a1', 'g1', { archivedAt: '2026-02-01T10:00:00Z' })] },
      'no-list',
    ],
    ['the only lists there might be fail', [home, family], { g1: [] }, 'error'],
  ])('says why there is no list: %s', async (_, groups, lists, expected) => {
    serve(groups ?? [], lists)
    if (!groups) fake.services.groups.list.mockRejectedValue(new ApiError('NETWORK'))
    const { state, preselect, load } = useListTargets()
    load()
    await flushPromises()
    expect(state.value).toBe(expected)
    expect(preselect()).toBeNull()
  })

  it('follows a list that is deleted, up to the last one', async () => {
    serve([home], { g1: [list('a1', 'g1'), list('a2', 'g1')] })
    fake.services.lists.remove.mockResolvedValue(undefined)
    const { state, targets, load } = useListTargets()
    load()
    await flushPromises()

    await fake.stores.lists.remove('a1')
    expect(ids(targets.value)).toEqual(['a2'])
    await fake.stores.lists.remove('a2')
    expect(state.value).toBe('no-list')
  })

  describe('preselect', () => {
    const lists = {
      g1: [list('a1', 'g1'), list('a2', 'g1')],
      g2: [list('b1', 'g2'), list('b2', 'g2')],
    }

    async function loaded(groups = [home, family], served: Record<string, List[]> = lists) {
      serve(groups, served)
      const result = useListTargets()
      result.load()
      await flushPromises()
      return result
    }

    it('takes the list the last recipe went to, not the one opened last', async () => {
      rememberTarget('b2')
      rememberLastList('g1', 'a2')
      expect((await loaded()).preselect()).toBe('b2')
    })

    it('takes the list opened last in the first household the very first time', async () => {
      rememberLastList('g1', 'a2')
      rememberLastList('g2', 'b2')
      expect((await loaded()).preselect()).toBe('a2')
    })

    it('takes the first list when none was opened', async () => {
      expect((await loaded()).preselect()).toBe('a1')
    })

    it('skips a household without lists', async () => {
      rememberLastList('g2', 'b2')
      expect((await loaded([home, family], { g1: [], g2: lists.g2 })).preselect()).toBe('b2')
    })

    it('skips remembered lists that are gone or archived', async () => {
      rememberTarget('a2')
      rememberTarget('b1')
      rememberTarget('gone')
      const { preselect, recent } = await loaded([home, family], {
        g1: lists.g1,
        g2: [list('b1', 'g2', { archivedAt: '2026-02-01T10:00:00Z' })],
      })
      expect(ids(recent.value)).toEqual(['a2'])
      expect(preselect()).toBe('a2')
    })

    it('waits for the household of the remembered list', async () => {
      rememberTarget('b1')
      const answer = deferred<List[]>()
      fake.services.groups.list.mockResolvedValue([home, family])
      fake.services.lists.list.mockImplementation((groupId) =>
        groupId === 'g1' ? Promise.resolve(lists.g1) : answer.promise,
      )
      const { state, preselect, load } = useListTargets()
      load()
      await flushPromises()
      expect(state.value).toBe('loading')
      expect(preselect()).toBeNull()

      answer.resolve(lists.g2)
      await flushPromises()
      expect(state.value).toBe('ready')
      expect(preselect()).toBe('b1')
    })

    it('does not wait for other households once the remembered list is there', async () => {
      rememberTarget('a2')
      fake.services.groups.list.mockResolvedValue([home, family])
      fake.services.lists.list.mockImplementation((groupId) =>
        groupId === 'g1' ? Promise.resolve(lists.g1) : new Promise(() => {}),
      )
      const { state, preselect, load } = useListTargets()
      load()
      await flushPromises()
      expect(state.value).toBe('ready')
      expect(preselect()).toBe('a2')
    })

    it('reads the remembered lists again with every load', async () => {
      const { recent, preselect, load } = await loaded()
      rememberTarget('b2')
      load()
      expect(ids(recent.value)).toEqual(['b2'])
      expect(preselect()).toBe('b2')
    })
  })

  it('stops with the component that uses it', async () => {
    serve([home], { g1: [] })
    const scope = effectScope()
    scope.run(() => useListTargets().load())
    scope.stop()
    await flushPromises()
    expect(fake.services.lists.list).not.toHaveBeenCalled()
  })
})

describe('searchTargets', () => {
  const target = (id: string, name: string, group: Group): ListTarget => ({
    list: makeList({ id, name, groupId: group.id }),
    group,
    open: 0,
  })
  const targets = [
    target('a1', 'Supermarkt', home),
    target('a2', 'Getränke', home),
    target('b1', 'Supermarkt', family),
    target('b2', 'Bio  Markt', family),
  ]

  it.each([
    ['', ['a1', 'a2', 'b1', 'b2']],
    ['   ', ['a1', 'a2', 'b1', 'b2']],
    ['SUPER', ['a1', 'b1']],
    ['markt', ['a1', 'b1', 'b2']],
    ['getranke', ['a2']],
    ['kaiserstrasse', ['a1', 'a2']],
    ['müller', ['b1', 'b2']],
    ['super müll', ['b1']],
    ['familie  bio', ['b2']],
    ['bio markt', ['b2']],
    ['drogerie', []],
    ['super drogerie', []],
  ])('"%s"', (query, expected) => {
    expect(ids(searchTargets(targets, query))).toEqual(expected)
  })
})
