import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { computed, defineComponent, h } from 'vue'
import { RouterView } from 'vue-router'

import { createAppI18n } from '@/i18n'
import type { FakeServerEvents } from '@/services/sync/__tests__/fakeServerEvents'
import { useGroupsStore } from '@/stores/groups'
import { useListsStore } from '@/stores/lists'
import { useToastsStore } from '@/stores/toasts'
import { makeGroup, makeList } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeServices } from '@/test/stores'
import type { Group, List, ServerMessage } from '@/types/api'

import { useLeaveDeletedList } from '../useLeaveDeletedList'

const ME = 'user-1'
const OTHER = 'user-2'

let groupsService: FakeServices['groups']
let listsService: FakeServices['lists']
let serverEvents: FakeServerEvents

const group: Group = makeGroup({ name: 'WG', members: [] })

const list = (id: string, name: string): List => makeList({ id, name })

const deleted = (listId: string, actorId = OTHER): ServerMessage => ({
  type: 'listDeleted',
  payload: { groupId: 'g1', listId, actorId },
})

async function openList(locale: 'de' | 'en' = 'de') {
  const ListPage = defineComponent({
    props: { groupId: { type: String, required: true }, listId: String },
    setup(props) {
      const groupsStore = useGroupsStore()
      const listsStore = useListsStore()
      const currentGroup = computed(() => groupsStore.byId(props.groupId))
      const currentList = computed(() => (props.listId ? listsStore.byId(props.listId) : undefined))
      useLeaveDeletedList(
        () => props.groupId,
        () => props.listId,
        currentList,
        currentGroup,
      )
      return () => h('p', 'list')
    },
  })

  const router = createTestRouter([
    { path: '/groups/:groupId', name: 'group', component: ListPage, props: true },
    { path: '/groups/:groupId/lists/:listId', name: 'list', component: ListPage, props: true },
  ])
  await router.push('/groups/g1/lists/l1')
  mount(
    { render: () => h(RouterView) },
    { global: { plugins: [createAppI18n([locale], null), router] } },
  )
  await useGroupsStore().load()
  await useListsStore().load('g1')
  await flushPromises()
  return { router, lists: useListsStore(), toasts: useToastsStore() }
}

beforeEach(() => {
  vi.clearAllMocks()
  const fake = createFakeStores({ userId: ME })
  groupsService = fake.services.groups
  listsService = fake.services.lists
  serverEvents = fake.events
  groupsService.list.mockResolvedValue([group])
  listsService.list.mockResolvedValue([list('l1', 'Supermarkt')])
  listsService.remove.mockResolvedValue(undefined)
})

describe('useLeaveDeletedList', () => {
  it('moves to the group route and shows a toast when another member deletes the list', async () => {
    const { router, toasts } = await openList()

    serverEvents.emit(deleted('l1'))
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('group')
    expect(toasts.toasts).toMatchObject([{ kind: 'info', text: '„Supermarkt“ wurde gelöscht' }])
  })

  it('says so in English', async () => {
    const { toasts } = await openList('en')

    serverEvents.emit(deleted('l1'))
    await flushPromises()

    expect(toasts.toasts[0]?.text).toBe('“Supermarkt” was deleted')
  })

  it('shows no toast when the user deletes the list themselves', async () => {
    const { router, lists, toasts } = await openList()

    await lists.remove('l1')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('group')
    expect(toasts.toasts).toEqual([])
  })

  it('does not redirect to group when the household itself went away', async () => {
    const { router, toasts } = await openList()
    const replace = vi.spyOn(router, 'replace')

    serverEvents.emit({
      type: 'groupRemoved',
      payload: { groupId: 'g1', reason: 'deleted', actorId: OTHER },
    })
    await flushPromises()

    expect(replace).not.toHaveBeenCalled()
    expect(toasts.toasts).toEqual([])
  })
})
