import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { h } from 'vue'
import { RouterView } from 'vue-router'

import { createAppI18n } from '@/i18n'
import AppToasts from '@/components/layout/AppToasts.vue'
import { provideAppFrameLayout } from '@/composables/useAppFrameLayout'
import { ApiError } from '@/services/api/client'
import { rememberTab } from '@/services/contextOverview'
import { rememberLastList } from '@/services/lastList'
import type { FakeServerEvents } from '@/services/sync/__tests__/fakeServerEvents'
import { useGroupsStore } from '@/stores/groups'
import { useItemsStore } from '@/stores/items'
import { useListsStore } from '@/stores/lists'
import { useSuggestionsStore } from '@/stores/suggestions'
import { makeGroup, makeItem, makeList, makeMember, makeSuggestion } from '@/test/fixtures'
import { createTestRouter, deferred } from '@/test/helpers'
import { createFakeStores, type FakeServices, type FakeStoresContext } from '@/test/stores'
import type { Item, List, ServerMessage } from '@/types/api'

import ListView from '../ListView.vue'

let fakeStores: FakeStoresContext
let groupsService: FakeServices['groups']
let listsService: FakeServices['lists']
let itemsService: FakeServices['items']
let activityService: FakeServices['activity']
let serverEvents: FakeServerEvents

const GROUP = makeGroup({
  role: 'member',
  members: [
    makeMember({ userId: 'user-1', displayName: 'Lena', role: 'owner' }),
    makeMember({ userId: 'user-2', displayName: 'Jonas', role: 'member' }),
  ],
})

function list(id: string, name: string, archivedAt: string | null = null): List {
  return makeList({ id, name, archivedAt })
}

function item(id: string, name: string, overrides: Partial<Item> = {}): Item {
  return makeItem({ id, name, createdBy: 'user-2', updatedBy: 'user-2', ...overrides })
}

beforeEach(() => {
  vi.clearAllMocks()
  fakeStores = createFakeStores({ userId: 'user-1', autoOutbox: true })
  groupsService = fakeStores.services.groups
  listsService = fakeStores.services.lists
  itemsService = fakeStores.services.items
  activityService = fakeStores.services.activity
  serverEvents = fakeStores.events
  localStorage.clear()
  groupsService.list.mockResolvedValue([GROUP])
  listsService.list.mockResolvedValue([list('l1', 'Supermarkt'), list('l2', 'Baumarkt')])
  itemsService.list.mockResolvedValue([])
  fakeStores.services.suggestions.list.mockResolvedValue([])
  fakeStores.services.suggestions.setCategory.mockImplementation((_groupId, request) =>
    Promise.resolve(
      makeSuggestion({
        name: request.name,
        categoryClock: request.clock,
        ...(request.category && { category: request.category }),
      }),
    ),
  )
})

// Mounted behind a real RouterView, so a new URL renders the view again
// with its props, as in the app.
async function mountAt(path: string) {
  const router = createTestRouter([
    { path: '/', name: 'home', component: { template: '<p />' } },
    { path: '/groups/:groupId', name: 'group', component: ListView, props: true },
    {
      path: '/groups/:groupId/settings',
      name: 'group-settings',
      component: { template: '<p />' },
    },
    { path: '/groups/:groupId/lists/:listId', name: 'list', component: ListView, props: true },
  ])
  await router.push(path)
  const wrapper = mount(
    {
      setup() {
        const { hasSidebar, hasBottomBar } = provideAppFrameLayout()
        return () =>
          h('div', [
            h(RouterView),
            h(AppToasts, { sidebar: hasSidebar.value, bottomBar: hasBottomBar.value }),
          ])
      },
    },
    {
      global: { plugins: [createAppI18n(['en'], null), router] },
      attachTo: document.body,
    },
  )
  await flushPromises()
  return { wrapper, router }
}

function mountView(listId = 'l1', groupId = 'g1') {
  return mountAt(`/groups/${groupId}/lists/${listId}`)
}

type Mounted = Awaited<ReturnType<typeof mountView>>['wrapper']
const openNames = (w: Mounted) => w.findAll('.open .name').map((e) => e.text())
const doneNames = (w: Mounted) => w.findAll('.done-items .name').map((e) => e.text())

describe('ListView: loading', () => {
  it('loads household, lists and items and shows the list', async () => {
    itemsService.list.mockResolvedValue([item('i1', 'Milch'), item('i2', 'Brot')])

    const { wrapper } = await mountView()

    expect(groupsService.list).toHaveBeenCalledTimes(1)
    expect(listsService.list).toHaveBeenCalledWith('g1', { includeArchived: true })
    expect(itemsService.list).toHaveBeenCalledWith('l1')
    expect(wrapper.get('h1').text()).toBe('Supermarkt')
    expect(wrapper.get('.household-menu .toggle').text()).toBe('WG Kaiserstraße')
    expect(openNames(wrapper)).toEqual(['Milch', 'Brot'])
  })

  it('shows a spinner while the list loads', async () => {
    listsService.list.mockReturnValue(new Promise(() => undefined))

    const { wrapper } = await mountView()

    expect(wrapper.get('[role="status"]').text()).toBe('Loading list …')
  })

  it('says so and offers a retry when the lists cannot be loaded', async () => {
    listsService.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const { wrapper } = await mountView()

    expect(wrapper.get('[role="alert"]').text()).toContain('The list could not be loaded.')
    expect(wrapper.get('[role="alert"]').text()).toContain('The server cannot be reached.')

    listsService.list.mockResolvedValueOnce([list('l1', 'Supermarkt')])
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Supermarkt')
  })

  it('says that the list is not found when it is not among the loaded ones', async () => {
    const { wrapper, router } = await mountView('other')

    expect(wrapper.text()).toContain('List not found')
    await wrapper.get('main button').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.params).toMatchObject({ groupId: 'g1', listId: 'l1' })
  })

  it('does not show a list of another household', async () => {
    listsService.list.mockResolvedValue([list('l1', 'Supermarkt')])
    const { wrapper } = await mountView('l1', 'g2')

    expect(wrapper.text()).toContain('List not found')
  })

  it('shows a spinner for the items and an error with retry', async () => {
    itemsService.list.mockReturnValueOnce(new Promise(() => undefined))
    const loading = await mountView()
    expect(loading.wrapper.get('[role="status"]').text()).toBe('Loading items …')
    loading.wrapper.unmount()

    fakeStores.reset()
    itemsService.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const { wrapper } = await mountView()
    expect(wrapper.get('[role="alert"]').text()).toContain('The items could not be loaded.')

    itemsService.list.mockResolvedValueOnce([item('i1', 'Milch')])
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(openNames(wrapper)).toEqual(['Milch'])
  })

  it('invites to fill an empty list', async () => {
    const { wrapper } = await mountView()

    expect(wrapper.get('.empty-state h2').text()).toBe('Nothing on the list yet')
  })

  it('restores cached suggestions from IndexedDB on an offline cold start', async () => {
    const cached = [makeSuggestion({ id: 's1', name: 'Hafermilch', quantity: 2, unit: 'l' })]
    fakeStores.storage.readSuggestions.mockResolvedValueOnce(cached)
    fakeStores.services.suggestions.list.mockRejectedValueOnce(new ApiError('NETWORK'))

    await mountView()

    expect(useSuggestionsStore().suggestionsOf('g1')).toEqual(cached)
  })
})

describe('ListView: opening the household', () => {
  it('opens the first active list', async () => {
    listsService.list.mockResolvedValue([
      list('l0', 'Alt', '2026-01-02T10:00:00Z'),
      list('l1', 'Supermarkt'),
      list('l2', 'Baumarkt'),
    ])

    const { wrapper, router } = await mountAt('/groups/g1')

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    expect(wrapper.get('h1').text()).toBe('Supermarkt')
  })

  it('opens the list that was open last, without a way back to the household', async () => {
    const { router } = await mountView('l2')
    await router.push('/')
    await router.push('/groups/g1')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l2')
    router.back()
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/')
  })

  it('skips the last list once it is archived', async () => {
    rememberLastList('g1', 'l2')
    listsService.list.mockResolvedValue([
      list('l1', 'Supermarkt'),
      list('l2', 'Baumarkt', '2026-01-02T10:00:00Z'),
    ])

    const { router } = await mountAt('/groups/g1')

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
  })

  it('offers to create the first list, and the archive', async () => {
    listsService.list.mockResolvedValue([list('l2', 'Baumarkt', '2026-01-02T10:00:00Z')])
    listsService.create.mockResolvedValue(list('l3', 'Drogerie'))

    const { wrapper, router } = await mountAt('/groups/g1')

    expect(router.currentRoute.value.fullPath).toBe('/groups/g1')
    expect(wrapper.get('h1').text()).toBe('WG Kaiserstraße')
    expect(wrapper.text()).toContain('No list yet')
    expect(wrapper.findAll('.chip--list')).toHaveLength(0)
    expect(wrapper.get('.chip--archive').text()).toBe('Archive (1)')

    await wrapper.get('main button').trigger('click')
    await wrapper.get('dialog[open] input').setValue('Drogerie')
    await wrapper.get('dialog[open] form').trigger('submit')
    await flushPromises()

    expect(listsService.create).toHaveBeenCalledWith('g1', 'Drogerie', 'drugstore')
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l3')
  })

  it('says so and offers a retry when the lists cannot be loaded', async () => {
    listsService.list.mockRejectedValue(new ApiError('NETWORK'))

    const { wrapper } = await mountAt('/groups/g1')

    expect(wrapper.get('[role="alert"]').text()).toContain('The list could not be loaded.')
  })
})

// What the device stored is the best there is once the server cannot be asked.
describe('ListView: a household stored without lists (#610)', () => {
  const alert = (w: Mounted) => w.get('main [role="alert"]').text()

  afterEach(() => {
    vi.restoreAllMocks()
  })

  it('looks empty once loading failed, and opens a list that is there after all', async () => {
    const onLine = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    fakeStores.storage.readLists.mockResolvedValue([])
    const answer = deferred<List[]>()
    listsService.list.mockReturnValueOnce(answer.promise)
    const { wrapper, router } = await mountAt('/groups/g1')
    expect(useListsStore().knows('g1')).toBe(true)
    expect(wrapper.get('main [role="status"]').text()).toBe('Loading list …')

    answer.reject(new ApiError('NETWORK'))
    await flushPromises()
    expect(wrapper.find('main [role="alert"]').exists()).toBe(false)
    expect(wrapper.get('.empty-state h2').text()).toBe('No list yet')

    // Creating a list needs the server: both ways are locked and say why.
    const create = wrapper.get('.empty-state button')
    expect(create.attributes('disabled')).toBeDefined()
    expect(wrapper.get('button[aria-label="New list"]').attributes('disabled')).toBeDefined()
    expect(wrapper.get('.empty-state [role="status"]').text()).toBe(
      'Lists can only be created or changed online.',
    )
    await create.trigger('click')
    expect(wrapper.find('dialog[open]').exists()).toBe(false)

    // Back online: somebody created a list meanwhile.
    onLine.mockReturnValue(true)
    window.dispatchEvent(new Event('online'))
    listsService.list.mockResolvedValue([list('l1', 'Supermarkt')])
    await useListsStore().load('g1')
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1/lists/l1')
    expect(wrapper.get('h1').text()).toBe('Supermarkt')
  })

  it('offers the archive when all stored lists are archived', async () => {
    fakeStores.storage.readLists.mockResolvedValue([list('l2', 'Baumarkt', '2026-01-02T10:00:00Z')])
    listsService.list.mockRejectedValue(new ApiError('NETWORK'))
    const { wrapper } = await mountAt('/groups/g1')

    expect(wrapper.get('.empty-state h2').text()).toBe('No list yet')
    expect(wrapper.get('.chip--archive').text()).toBe('Archive (1)')
  })

  it('keeps the error when the household is gone', async () => {
    fakeStores.storage.readLists.mockResolvedValue([])
    listsService.list.mockRejectedValue(new ApiError('GROUP_NOT_FOUND', 404))
    const { wrapper } = await mountAt('/groups/g1')

    expect(useListsStore().knows('g1')).toBe(true)
    expect(alert(wrapper)).toContain('The list could not be loaded.')
    expect(wrapper.find('.empty-state').exists()).toBe(false)
  })

  it('keeps the error for a list in the URL, which may be newer than the stored state', async () => {
    fakeStores.storage.readLists.mockResolvedValue([])
    listsService.list.mockRejectedValue(new ApiError('NETWORK'))
    const { wrapper } = await mountView('l1')

    expect(alert(wrapper)).toContain('The list could not be loaded.')
  })

  it('keeps the error when only a part of the household was known and that is gone', async () => {
    listsService.list.mockRejectedValue(new ApiError('NETWORK'))
    const { wrapper, router } = await mountAt('/groups/g1')
    serverEvents.emit({
      type: 'listChanged',
      payload: { actorId: 'user-2', list: list('l1', 'Supermarkt') },
    })
    await flushPromises()
    expect(router.currentRoute.value.params).toMatchObject({ listId: 'l1' })

    serverEvents.emit({
      type: 'listDeleted',
      payload: { groupId: 'g1', listId: 'l1', actorId: 'user-2' },
    })
    await flushPromises()
    expect(router.currentRoute.value.fullPath).toBe('/groups/g1')
    expect(alert(wrapper)).toContain('The list could not be loaded.')
  })
})

describe('ListView: header', () => {
  it('stands in the frame with the sidebar, which shows the lists of the household', async () => {
    const { wrapper } = await mountView('l2')

    const sidebarLists = wrapper.findAll('.side .lists a')
    expect(sidebarLists.map((a) => a.get('.list-name').text())).toEqual(['Supermarkt', 'Baumarkt'])
    expect(sidebarLists.map((a) => a.attributes('aria-current'))).toEqual([undefined, 'page'])
  })

  it('leads back to the start page', async () => {
    const { wrapper } = await mountView()

    const home = wrapper.get('a.back')
    expect(home.attributes('href')).toBe('/')
    expect(home.attributes('aria-label')).toBe('To the start page')
  })

  it('opens the menu of this household at its name', async () => {
    const { wrapper } = await mountView()

    await wrapper.get('.household-menu .toggle').trigger('click')

    const sheet = wrapper.get('dialog[open]')
    expect(sheet.get('h2').text()).toBe('WG Kaiserstraße')
    expect(sheet.text()).toContain('2 members · you are Member')
    expect(sheet.get('a.action').attributes('href')).toBe('/groups/g1/settings')
  })

  it('shows the other household when the URL switches to it', async () => {
    groupsService.list.mockResolvedValue([GROUP, { ...GROUP, id: 'g2', name: 'Familie' }])
    listsService.list.mockImplementation(async (groupId) =>
      groupId === 'g2'
        ? [{ ...list('l5', 'Drogerie'), groupId: 'g2' }]
        : [list('l1', 'Supermarkt'), list('l2', 'Baumarkt')],
    )
    const { wrapper, router } = await mountView()

    await router.push('/groups/g2')
    await flushPromises()

    expect(router.currentRoute.value.fullPath).toBe('/groups/g2/lists/l5')
    expect(wrapper.get('.household-menu .toggle').text()).toBe('Familie')
  })

  it('shows the active lists as chips and the open count only on the current one below 80rem', async () => {
    listsService.list.mockResolvedValue([
      list('l1', 'Supermarkt'),
      list('l2', 'Baumarkt'),
      list('l3', 'Alt', '2026-02-01T10:00:00Z'),
    ])
    itemsService.list.mockImplementation(async (listId) =>
      listId === 'l1'
        ? [
            item('i1', 'Milch'),
            item('i2', 'Brot'),
            item('i3', 'Eier', { checked: true, checkedBy: 'user-1' }),
          ]
        : [item('i4', 'Dübel', { listId: 'l2' })],
    )
    itemsService.listGroup.mockResolvedValue({
      listIds: ['l1', 'l2'],
      items: [
        item('i1', 'Milch'),
        item('i2', 'Brot'),
        item('i3', 'Eier', { checked: true, checkedBy: 'user-1' }),
        item('i4', 'Dübel', { listId: 'l2' }),
      ],
    })
    const { wrapper } = await mountView()
    await useItemsStore().loadGroup('g1')
    await flushPromises()

    const chips = wrapper.findAll('.chip--list')
    expect(chips.map((c) => c.get('.chip-name').text())).toEqual(['Supermarkt', 'Baumarkt'])
    expect(chips[0]!.get('.count').text()).toBe('2')
    expect(chips[1]!.find('.count').exists()).toBe(false)
  })

  it('keeps the chips in the header below the context column width', async () => {
    const { wrapper } = await mountView()

    expect(wrapper.find('header nav.chips').exists()).toBe(true)
    expect(wrapper.find('main nav.chips').exists()).toBe(false)
    expect(wrapper.get('.add-bar .details').attributes('aria-pressed')).toBeUndefined()
  })

  it('marks an archived list', async () => {
    listsService.list.mockResolvedValue([list('l1', 'Supermarkt', '2026-02-01T10:00:00Z')])
    const { wrapper } = await mountView()

    expect(wrapper.get('.archived').text()).toBe('Archived')
  })

  it('creates a list from the plus chip and opens it', async () => {
    listsService.create.mockResolvedValue(list('l9', 'Drogerie'))
    const { wrapper, router } = await mountView()

    await wrapper.get('button[aria-label="New list"]').trigger('click')
    await wrapper.get('dialog[open] input').setValue('Drogerie')
    await wrapper.get('dialog[open] form').trigger('submit')
    await flushPromises()

    expect(listsService.create).toHaveBeenCalledWith('g1', 'Drogerie', 'drugstore')
    expect(router.currentRoute.value.params).toMatchObject({ groupId: 'g1', listId: 'l9' })
  })
})

describe('ListView: list actions', () => {
  const actionButton = (w: Mounted, title: string) =>
    w.findAll('button.action').find((b) => b.find('.action-title').text() === title)!

  it('opens the actions when the current chip is chosen again and renames from there', async () => {
    listsService.update.mockResolvedValue(list('l1', 'Wocheneinkauf'))
    const { wrapper } = await mountView()

    await wrapper.get('.chip--list[aria-current="page"]').trigger('click')
    expect(wrapper.get('dialog[open] h2').text()).toBe('Manage list')
    await actionButton(wrapper, 'Edit').trigger('click')
    await wrapper.get('dialog[open] input').setValue('Wocheneinkauf')
    await wrapper.get('dialog[open] form').trigger('submit')
    await flushPromises()

    expect(listsService.update).toHaveBeenCalledWith('l1', 'Wocheneinkauf', 'general')
    expect(wrapper.findAll('.chip-name').map((e) => e.text())).toEqual([
      'Wocheneinkauf',
      'Baumarkt',
    ])
  })

  it('opens the actions of another list on a right click', async () => {
    const { wrapper } = await mountView()

    await wrapper.findAll('.chip--list')[1]!.trigger('contextmenu')

    expect(wrapper.get('dialog[open] .question').text()).toBe('What should happen to “Baumarkt”?')
  })

  it('goes on with the first active list when the open one is deleted', async () => {
    groupsService.list.mockResolvedValue([{ ...GROUP, role: 'owner' }])
    listsService.remove.mockResolvedValue(undefined)
    const { wrapper, router } = await mountView()

    await wrapper.get('.chip--list[aria-current="page"]').trigger('click')
    await actionButton(wrapper, 'Delete').trigger('click')
    await wrapper.get('dialog[open] button.delete').trigger('click')
    await flushPromises()

    expect(listsService.remove).toHaveBeenCalledWith('l1')
    expect(router.currentRoute.value.params).toMatchObject({ groupId: 'g1', listId: 'l2' })
    expect(wrapper.find('.toast').exists()).toBe(false)
  })

  it('shows a toast and moves to the next active list when another member deletes the open list', async () => {
    const { wrapper, router } = await mountView()

    serverEvents.emit({
      type: 'listDeleted',
      payload: { groupId: 'g1', listId: 'l1', actorId: 'user-2' },
    })
    await flushPromises()

    expect(router.currentRoute.value.params).toMatchObject({ groupId: 'g1', listId: 'l2' })
    expect(wrapper.get('.toast .text').text()).toBe('“Supermarkt” was deleted')
  })

  it('shows a toast when the open list is gone after a reload', async () => {
    const { wrapper, router } = await mountView()
    listsService.list.mockResolvedValue([list('l2', 'Baumarkt')])

    await useListsStore().load('g1')
    await flushPromises()

    expect(router.currentRoute.value.params).toMatchObject({ groupId: 'g1', listId: 'l2' })
    expect(wrapper.get('.toast .text').text()).toBe('“Supermarkt” was deleted')
  })

  it('closes an open item form and shows only the list toast when someone deletes the list', async () => {
    itemsService.list.mockResolvedValue([item('i1', 'Milch')])
    const { wrapper } = await mountView()

    await wrapper.get('.open .edit').trigger('click')
    expect(wrapper.find('dialog[open]').exists()).toBe(true)

    serverEvents.emit({
      type: 'listDeleted',
      payload: { groupId: 'g1', listId: 'l1', actorId: 'user-2' },
    })
    await flushPromises()

    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(wrapper.findAll('.toast .text').map((t) => t.text())).toEqual([
      '“Supermarkt” was deleted',
    ])
  })

  it('offers a new list when the last one is deleted', async () => {
    groupsService.list.mockResolvedValue([{ ...GROUP, role: 'owner' }])
    listsService.list.mockResolvedValue([list('l1', 'Supermarkt')])
    listsService.remove.mockResolvedValue(undefined)
    const { wrapper, router } = await mountView()

    await wrapper.get('.chip--list[aria-current="page"]').trigger('click')
    await actionButton(wrapper, 'Delete').trigger('click')
    await wrapper.get('dialog[open] button.delete').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('group')
    expect(wrapper.text()).toContain('No list yet')
  })

  it('shows the archived lists behind the archive chip', async () => {
    listsService.list.mockResolvedValue([
      list('l1', 'Supermarkt'),
      list('l3', 'Grillparty', '2026-02-01T10:00:00Z'),
    ])
    const { wrapper } = await mountView()

    await wrapper.get('.chip--archive').trigger('click')

    expect(wrapper.get('dialog[open] h2').text()).toBe('Archived lists')
    expect(wrapper.findAll('dialog[open] a').map((a) => a.text())).toEqual(['Grillparty'])
  })

  it('opens list actions from the sidebar on right click and renames the list', async () => {
    listsService.update.mockResolvedValue(list('l2', 'Gartencenter'))
    const { wrapper } = await mountView()

    await wrapper.findAll('.side .lists a')[1]!.trigger('contextmenu')
    expect(wrapper.get('dialog[open] .question').text()).toBe('What should happen to “Baumarkt”?')
    // Member role: delete is hidden just as from the chips.
    expect(actionButton(wrapper, 'Delete')).toBeUndefined()

    await actionButton(wrapper, 'Edit').trigger('click')
    await wrapper.get('dialog[open] input').setValue('Gartencenter')
    await wrapper.get('dialog[open] form').trigger('submit')
    await flushPromises()

    expect(listsService.update).toHaveBeenCalledWith('l2', 'Gartencenter', 'general')
    expect(wrapper.findAll('.side .lists a').map((a) => a.get('.list-name').text())).toEqual([
      'Supermarkt',
      'Gartencenter',
    ])
    expect(wrapper.findAll('.chip-name').map((e) => e.text())).toEqual([
      'Supermarkt',
      'Gartencenter',
    ])
  })

  it('opens list actions from the sidebar via context menu key and archives the list', async () => {
    listsService.setArchived.mockResolvedValue(list('l2', 'Baumarkt', '2026-02-01T10:00:00Z'))
    const { wrapper } = await mountView()

    await wrapper.findAll('.side .lists a')[1]!.trigger('keydown', { key: 'ContextMenu' })
    expect(wrapper.get('dialog[open] .question').text()).toBe('What should happen to “Baumarkt”?')

    await actionButton(wrapper, 'Archive').trigger('click')
    await flushPromises()

    expect(listsService.setArchived).toHaveBeenCalledWith('l2', true)
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(wrapper.findAll('.side .lists a').map((a) => a.get('.list-name').text())).toEqual([
      'Supermarkt',
    ])
    expect(wrapper.get('.chip--archive').text()).toBe('Archive (1)')
  })

  it('deletes the open list from the sidebar via Shift+F10 and moves to the next active list', async () => {
    groupsService.list.mockResolvedValue([{ ...GROUP, role: 'owner' }])
    listsService.remove.mockResolvedValue(undefined)
    const { wrapper, router } = await mountView()

    await wrapper.findAll('.side .lists a')[0]!.trigger('keydown', { key: 'F10', shiftKey: true })
    await actionButton(wrapper, 'Delete').trigger('click')
    await wrapper.get('dialog[open] button.delete').trigger('click')
    await flushPromises()

    expect(listsService.remove).toHaveBeenCalledWith('l1')
    expect(router.currentRoute.value.params).toMatchObject({ groupId: 'g1', listId: 'l2' })
    expect(wrapper.find('.toast').exists()).toBe(false)
  })

  it('navigates on a normal click on a sidebar list entry without opening actions', async () => {
    const { wrapper, router } = await mountView()

    await wrapper.findAll('.side .lists a')[1]!.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.params).toMatchObject({ groupId: 'g1', listId: 'l2' })
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
  })
})

describe('ListView: items', () => {
  // A function: the store changes the items it is given, so tests must not share them.
  const makeItems = () => [
    item('i1', 'Milch', { quantity: 2, unit: 'l', createdBy: 'user-2' }),
    item('i2', 'Eier', { quantity: 10, unit: 'piece', checked: true, checkedBy: 'user-1' }),
    item('i3', 'Brot', { note: 'Vollkorn' }),
  ]

  it('keeps open and checked items apart', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    expect(openNames(wrapper)).toEqual(['Milch', 'Brot'])
    expect(doneNames(wrapper)).toEqual(['Eier'])
    expect(wrapper.get('.done-toggle').text()).toBe('Done (1)')
  })

  it('has no done section without checked items', async () => {
    itemsService.list.mockResolvedValue([item('i1', 'Milch')])
    const { wrapper } = await mountView()

    expect(wrapper.find('.done').exists()).toBe(false)
  })

  it('says who added an item and who checked one', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    const labels = wrapper.findAll('li .toggle').map((b) => b.attributes('aria-label'))
    expect(labels).toEqual([
      'Milch, 2 l, by Jonas – check off',
      'Brot, Vollkorn, by Jonas – check off',
      'Eier, 10 pieces, checked by Lena – bring back',
    ])
  })

  it('folds the done section away and back', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()
    const toggle = wrapper.get('.done-toggle')

    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(wrapper.get('#done-items').isVisible()).toBe(true)

    await toggle.trigger('click')

    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(wrapper.get('#done-items').isVisible()).toBe(false)
  })

  it('checks an item at once and moves it to the done section', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    itemsService.update.mockReturnValue(new Promise(() => undefined))
    const { wrapper } = await mountView()

    await wrapper.findAll('.open li .toggle')[0]!.trigger('click')

    expect(itemsService.update).toHaveBeenCalledWith('i1', {
      checked: true,
      clock: expect.any(String),
    })
    expect(openNames(wrapper)).toEqual(['Brot'])
    expect(doneNames(wrapper)).toEqual(['Milch', 'Eier'])
  })

  it('brings a checked item back', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    itemsService.update.mockReturnValue(new Promise(() => undefined))
    const { wrapper } = await mountView()

    await wrapper.get('.done-items li button').trigger('click')

    expect(itemsService.update).toHaveBeenCalledWith('i2', {
      checked: false,
      clock: expect.any(String),
    })
    expect(openNames(wrapper)).toEqual(['Milch', 'Eier', 'Brot'])
  })

  it('puts the item back when the server refuses the check', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    itemsService.update.mockRejectedValueOnce(new ApiError('FORBIDDEN', 403))
    const { wrapper } = await mountView()

    await wrapper.findAll('.open li .toggle')[0]!.trigger('click')
    await flushPromises()

    expect(openNames(wrapper)).toEqual(['Milch', 'Brot'])
  })
})

describe('ListView: live changes', () => {
  const changed = (changedItem: Item): ServerMessage => ({
    type: 'itemChanged',
    payload: { groupId: 'g1', actorId: 'user-2', item: changedItem },
  })

  it('shows an item another member checks at once', async () => {
    itemsService.list.mockResolvedValue([item('i1', 'Milch'), item('i2', 'Brot')])
    const { wrapper } = await mountView()

    serverEvents.emit(
      changed(item('i1', 'Milch', { checked: true, checkedBy: 'user-2', serverSeq: 2 })),
    )
    await flushPromises()

    expect(openNames(wrapper)).toEqual(['Brot'])
    expect(doneNames(wrapper)).toEqual(['Milch'])
  })

  it('shows an item another member adds', async () => {
    itemsService.list.mockResolvedValue([item('i1', 'Milch')])
    const { wrapper } = await mountView()

    serverEvents.emit(
      changed(item('i2', 'Käse', { createdAt: '2026-01-01T11:00:00Z', serverSeq: 2 })),
    )
    await flushPromises()

    expect(openNames(wrapper)).toEqual(['Milch', 'Käse'])
  })

  it('highlights an item another member just changed, with the name', async () => {
    itemsService.list.mockResolvedValue([item('i1', 'Milch'), item('i2', 'Brot')])
    const { wrapper } = await mountView()

    serverEvents.emit(changed(item('i2', 'Vollkornbrot', { serverSeq: 2 })))
    await flushPromises()

    const recent = wrapper.findAll('.open .row--recent')
    expect(recent.map((row) => row.get('.name').text())).toEqual(['Vollkornbrot'])
    expect(recent[0]!.get('.recent').text()).toBe('Jonas · just changed')
  })

  it('goes to the start page when the user is removed from the household', async () => {
    const { router } = await mountView()
    const replace = vi.spyOn(router, 'replace')

    serverEvents.emit({
      type: 'groupRemoved',
      payload: { groupId: 'g1', reason: 'removed', actorId: 'user-2' },
    })
    await flushPromises()

    // Straight to the start page, not first to the household its list was in.
    expect(replace.mock.calls).toEqual([[{ name: 'home' }]])
    expect(router.currentRoute.value.name).toBe('home')
    // replace, not push: the back button must not lead to the household again.
    router.back()
    await flushPromises()
    expect(router.currentRoute.value.name).toBe('home')
  })

  it('goes to the start page when a reload no longer lists the household', async () => {
    const { router } = await mountView()
    groupsService.list.mockResolvedValue([])

    await useGroupsStore().load()
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
  })
})

describe('ListView: removing done items', () => {
  const makeItems = () => [
    item('i1', 'Milch'),
    item('i2', 'Eier', { checked: true, checkedBy: 'user-1' }),
    item('i3', 'Brot', { checked: true, checkedBy: 'user-1' }),
  ]

  it('hides the done items at once and offers undo', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    await wrapper.get('.done .remove').trigger('click')

    expect(wrapper.find('.done').exists()).toBe(false)
    expect(openNames(wrapper)).toEqual(['Milch'])
    expect(wrapper.get('.toast .text').text()).toBe('2 items removed')
    expect(itemsService.removeChecked).not.toHaveBeenCalled()

    await wrapper.get('.toast .action').trigger('click')

    expect(doneNames(wrapper)).toEqual(['Eier', 'Brot'])
    expect(itemsService.removeChecked).not.toHaveBeenCalled()
  })

  it('sends the removal when the toast goes away', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    itemsService.removeChecked.mockImplementation((_listId, ids) =>
      Promise.resolve(ids.map((itemId) => ({ itemId, serverSeq: 5 }))),
    )
    const { wrapper } = await mountView()

    await wrapper.get('.done .remove').trigger('click')
    await wrapper.get('.toast .close').trigger('click')
    await flushPromises()

    expect(itemsService.removeChecked).toHaveBeenCalledWith('l1', ['i2', 'i3'])
    expect(wrapper.find('.done').exists()).toBe(false)
    expect(wrapper.find('.toast').exists()).toBe(false)
  })
})

describe('ListView: quick add', () => {
  it('adds an item to the open list', async () => {
    itemsService.create.mockImplementation((_l, r) => Promise.resolve(item(r.id!, r.name)))
    const { wrapper } = await mountView()

    await wrapper.get('.add-bar input').setValue('Hafermilch')
    await wrapper.get('form.add-bar').trigger('submit')
    await flushPromises()

    expect(itemsService.create).toHaveBeenCalledWith(
      'l1',
      expect.objectContaining({
        id: expect.any(String),
        name: 'Hafermilch',
        clock: expect.any(String),
      }),
    )
    expect(openNames(wrapper)).toEqual(['Hafermilch'])
    expect(wrapper.get('.toasts').classes()).toContain('toasts--bottom-bar')
  })

  it('has no quick add without a list', async () => {
    listsService.list.mockResolvedValue([])
    const { wrapper } = await mountAt('/groups/g1')

    expect(wrapper.find('.add-bar').exists()).toBe(false)
    expect(wrapper.get('.toasts').classes()).not.toContain('toasts--bottom-bar')
  })

  it('adds an item with details from the form', async () => {
    itemsService.create.mockImplementation((_l, r) =>
      Promise.resolve(item(r.id!, r.name, { quantity: r.quantity ?? null, unit: r.unit ?? null })),
    )
    const { wrapper } = await mountView()

    await wrapper.get('.add-bar input').setValue('Tomaten')
    await wrapper.get('.add-bar .details').trigger('click')
    const form = wrapper.get('dialog[open] form')
    expect((form.get('input').element as HTMLInputElement).value).toBe('Tomaten')
    await form.get('input[inputmode="decimal"]').setValue('6')
    await form.trigger('submit')
    await flushPromises()

    expect(itemsService.create).toHaveBeenCalledWith(
      'l1',
      expect.objectContaining({
        id: expect.any(String),
        name: 'Tomaten',
        quantity: 6,
        unit: 'piece',
        note: null,
        clock: expect.any(String),
      }),
    )
    expect(openNames(wrapper)).toEqual(['Tomaten'])
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
  })

  it('prefills recognized quantity and unit in the details form', async () => {
    itemsService.create.mockImplementation((_l, r) =>
      Promise.resolve(item(r.id!, r.name, { quantity: r.quantity ?? null, unit: r.unit ?? null })),
    )
    const { wrapper } = await mountView()

    await wrapper.get('.add-bar input').setValue('500 g Mehl')
    await wrapper.get('.add-bar .details').trigger('click')
    const form = wrapper.get('dialog[open] form')
    expect((form.get('input').element as HTMLInputElement).value).toBe('Mehl')
    expect((form.get('input[inputmode="decimal"]').element as HTMLInputElement).value).toBe('500')
    expect(form.get('.unit--on').text()).toBe('g')
    await form.trigger('submit')
    await flushPromises()

    expect(itemsService.create).toHaveBeenCalledWith(
      'l1',
      expect.objectContaining({
        name: 'Mehl',
        quantity: 500,
        unit: 'g',
      }),
    )
  })

  it('passes only the raw text to the details form after keeping as name', async () => {
    itemsService.create.mockImplementation((_l, r) =>
      Promise.resolve(item(r.id!, r.name, { quantity: r.quantity ?? null, unit: r.unit ?? null })),
    )
    const { wrapper } = await mountView()

    await wrapper.get('.add-bar input').setValue('7 Up')
    await wrapper.get('.add-bar .preview').trigger('click')
    await wrapper.get('.add-bar .details').trigger('click')
    const form = wrapper.get('dialog[open] form')
    expect((form.get('input').element as HTMLInputElement).value).toBe('7 Up')
    expect((form.get('input[inputmode="decimal"]').element as HTMLInputElement).value).toBe('')
    await form.trigger('submit')
    await flushPromises()

    expect(itemsService.create).toHaveBeenCalledWith(
      'l1',
      expect.objectContaining({
        name: '7 Up',
        quantity: null,
        unit: null,
      }),
    )
  })
})

describe('ListView: editing items', () => {
  const makeItems = () => [item('i1', 'Milch', { note: 'Hafer' }), item('i2', 'Brot')]

  it('edits an item in its form and saves only what changed', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    itemsService.update.mockResolvedValue(item('i1', 'Hafermilch', { note: 'Hafer', serverSeq: 2 }))
    const { wrapper } = await mountView()

    await wrapper.findAll('.open .edit')[0]!.trigger('click')
    const form = wrapper.get('dialog[open] form')
    expect(form.get('.meta').text()).toBe('By Jonas · Supermarkt')
    await form.get('input').setValue('Hafermilch')
    await form.trigger('submit')
    await flushPromises()

    expect(itemsService.update).toHaveBeenCalledWith('i1', {
      name: 'Hafermilch',
      clock: expect.any(String),
    })
    expect(openNames(wrapper)).toEqual(['Hafermilch', 'Brot'])
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
  })

  it('offers the category in the form only for a list grouped on this device', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    localStorage.setItem('mitbringsel.groupedLists', '["l2"]')
    const flat = await mountView()
    await flat.wrapper.findAll('.open .edit')[0]!.trigger('click')
    expect(flat.wrapper.get('dialog[open] form').text()).not.toContain('Category')
    flat.wrapper.unmount()

    localStorage.setItem('mitbringsel.groupedLists', '["l1"]')
    const { wrapper } = await mountView()
    await wrapper.get('[data-sort-id="i1"] .edit').trigger('click')
    const form = wrapper.get('dialog[open] form')
    await form.get('button[aria-expanded]').trigger('click')
    await form
      .findAll('[aria-pressed]')
      .find((b) => b.text() === 'Pantry')!
      .trigger('click')
    await form.trigger('submit')
    await flushPromises()

    expect(itemsService.update).not.toHaveBeenCalled()
    expect(fakeStores.services.suggestions.setCategory).toHaveBeenCalledWith(
      'g1',
      expect.objectContaining({ name: 'Milch', category: 'pantry' }),
    )
    expect(wrapper.text()).toContain('“Milch” is now in Pantry')
  })

  it('deletes an item from its form with undo', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    itemsService.remove.mockResolvedValue()
    const { wrapper } = await mountView()

    await wrapper.findAll('.open .edit')[0]!.trigger('click')
    await wrapper.get('dialog[open] .remove').trigger('click')

    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(openNames(wrapper)).toEqual(['Brot'])
    expect(wrapper.get('.toast .text').text()).toBe('“Milch” removed')
    expect(itemsService.remove).not.toHaveBeenCalled()

    await wrapper.get('.toast .action').trigger('click')

    expect(openNames(wrapper)).toEqual(['Milch', 'Brot'])
    expect(itemsService.remove).not.toHaveBeenCalled()
  })

  it('closes the form and says so when someone else deletes the item', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    await wrapper.findAll('.open .edit')[0]!.trigger('click')
    serverEvents.emit({
      type: 'itemDeleted',
      payload: { groupId: 'g1', listId: 'l1', itemId: 'i1', serverSeq: 5, actorId: 'user-2' },
    })
    await flushPromises()

    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(wrapper.get('.toast .text').text()).toBe('“Milch” was deleted')
  })

  it('shows only other active lists as move targets in the dialog', async () => {
    listsService.list.mockResolvedValue([
      list('l1', 'Supermarkt'),
      list('l2', 'Baumarkt'),
      list('l3', 'Gartenmarkt', '2026-01-02T10:00:00Z'),
      list('l4', 'Apotheke'),
    ])
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    await wrapper.findAll('.open .edit')[0]!.trigger('click')

    expect(
      wrapper.findAll('dialog[open] [role="group"] button').map((chip) => chip.text()),
    ).toEqual(['Baumarkt', 'Apotheke'])
  })

  it('hides move targets in the dialog when there is only one active list', async () => {
    listsService.list.mockResolvedValue([
      list('l1', 'Supermarkt'),
      list('l3', 'Gartenmarkt', '2026-01-02T10:00:00Z'),
    ])
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    await wrapper.findAll('.open .edit')[0]!.trigger('click')

    expect(wrapper.find('dialog[open] [role="group"]').exists()).toBe(false)
  })

  it('moves an edited item with changed fields from the dialog, closes and shows a toast without undo', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    itemsService.update.mockImplementation(async (id, change) =>
      item(id, 'Hafermilch', { ...change, listId: 'l2', serverSeq: 2 }),
    )
    const { wrapper } = await mountView()

    await wrapper.findAll('.open .edit')[0]!.trigger('click')
    const dialog = wrapper.get('dialog[open]')
    await dialog.get('input').setValue('Hafermilch')
    await dialog.get('[role="group"] button').trigger('click')
    await flushPromises()

    expect(itemsService.update).toHaveBeenCalledWith('i1', {
      name: 'Hafermilch',
      listId: 'l2',
      clock: expect.any(String),
    })
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(openNames(wrapper)).toEqual(['Brot'])
    expect(wrapper.get('.toast .text').text()).toBe('“Hafermilch” is now in Baumarkt.')
    expect(wrapper.find('.toast .action').exists()).toBe(false)
  })

  it('moves optimistically from the dialog while the update is still pending', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    itemsService.update.mockReturnValue(new Promise(() => undefined))
    const { wrapper } = await mountView()

    await wrapper.findAll('.open .edit')[0]!.trigger('click')
    await wrapper.get('dialog[open] [role="group"] button').trigger('click')
    await flushPromises()

    expect(itemsService.update).toHaveBeenCalledWith(
      'i1',
      expect.objectContaining({ listId: 'l2' }),
    )
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(openNames(wrapper)).toEqual(['Brot'])
    expect(wrapper.get('.toast .text').text()).toBe('“Milch” is now in Baumarkt.')
  })

  it('shows all active lists as move targets in the dialog when the current list is archived', async () => {
    listsService.list.mockResolvedValue([
      list('l1', 'Supermarkt', '2026-01-02T10:00:00Z'),
      list('l2', 'Baumarkt'),
      list('l4', 'Apotheke'),
    ])
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    await wrapper.findAll('.open .edit')[0]!.trigger('click')

    expect(
      wrapper.findAll('dialog[open] [role="group"] button').map((chip) => chip.text()),
    ).toEqual(['Baumarkt', 'Apotheke'])
  })
})

describe('ListView: context column on a wide screen', () => {
  const makeItems = () => [item('i1', 'Milch', { note: 'Hafer' }), item('i2', 'Brot')]
  const changed = (changedItem: Item): ServerMessage => ({
    type: 'itemChanged',
    payload: { groupId: 'g1', actorId: 'user-2', item: changedItem },
  })

  beforeEach(() => {
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })),
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  // The form card is the last card of the column; the overview card is above it.
  const cardOf = (w: Mounted) => w.get('.context-column > section:last-child')
  const titleOf = (w: Mounted) => cardOf(w).get('h2').text()
  // The form card is a bar while the overview card is open.
  const formBarOf = (w: Mounted) => cardOf(w).find('.bar')
  const nameField = (w: Mounted) => cardOf(w).get('input').element as HTMLInputElement
  const rows = (w: Mounted) => w.findAll('.open li')

  async function openEdit(w: Mounted, index: number) {
    const button = rows(w)[index]!.get('.open')
    ;(button.element as HTMLElement).focus()
    await button.trigger('click')
    await flushPromises()
    return button.element
  }

  async function typeName(w: Mounted, value: string) {
    nameField(w).value = value
    await cardOf(w).get('input').trigger('input')
  }

  it('offers the category in the card only for a list grouped on this device', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const flat = await mountView()
    expect(cardOf(flat.wrapper).text()).not.toContain('Category')
    flat.wrapper.unmount()

    localStorage.setItem('mitbringsel.groupedLists', '["l1"]')
    const { wrapper } = await mountView()
    expect(cardOf(wrapper).text()).toContain('Category')
    await wrapper.get('[data-sort-id="i1"] .open').trigger('click')
    expect(titleOf(wrapper)).toBe('Milch')
    expect(cardOf(wrapper).text()).toContain('Category')
  })

  it('puts the chips at the top of the list column, not in the header', async () => {
    const { wrapper, router } = await mountView()

    expect(wrapper.find('header nav.chips').exists()).toBe(false)
    expect(wrapper.findAll('main nav.chips')).toHaveLength(1)

    await wrapper.findAll('main nav.chips .chip--list')[1]!.trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.params).toMatchObject({ listId: 'l2' })
  })

  it('shows the open count on every loaded list chip from 80rem on, including 0', async () => {
    listsService.list.mockResolvedValue([
      list('l1', 'Supermarkt'),
      list('l2', 'Baumarkt'),
      list('l3', 'Drogerie'),
    ])
    itemsService.list.mockImplementation(async (listId) =>
      listId === 'l1' ? [item('i1', 'Milch'), item('i2', 'Brot')] : [],
    )
    const { wrapper } = await mountView()

    // Before l2/l3 are loaded, only the loaded current list shows its count.
    const before = wrapper.findAll('main nav.chips .chip--list')
    expect(before.map((c) => c.find('.count').exists())).toEqual([true, false, false])
    expect(before[0]!.get('.count').text()).toBe('2')

    itemsService.listGroup.mockResolvedValue({
      listIds: ['l1', 'l2', 'l3'],
      items: [item('i1', 'Milch'), item('i2', 'Brot'), item('i3', 'Shampoo', { listId: 'l3' })],
    })
    await useItemsStore().loadGroup('g1')
    await flushPromises()

    const loaded = wrapper.findAll('main nav.chips .chip--list')
    expect(loaded.map((c) => c.get('.count').text())).toEqual(['2', '0', '1'])

    // Live changes on another list update its chip count.
    serverEvents.emit(changed(item('i4', 'Schrauben', { listId: 'l2', serverSeq: 2 })))
    await flushPromises()
    expect(loaded.map((c) => c.get('.count').text())).toEqual(['2', '1', '1'])
  })

  it('shows the member avatars larger in the header', async () => {
    const { wrapper } = await mountView()

    expect(wrapper.get('header .member').attributes('style')).toContain('width: 34px')
  })

  it('checks off with the checkbox without opening the card', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    itemsService.update.mockResolvedValue(
      item('i1', 'Milch', { checked: true, checkedBy: 'user-1', serverSeq: 2 }),
    )
    const { wrapper } = await mountView()

    await rows(wrapper)[0]!.get('.check').trigger('click')
    await flushPromises()

    expect(itemsService.update).toHaveBeenCalledWith(
      'i1',
      expect.objectContaining({ checked: true }),
    )
    expect(formBarOf(wrapper).exists()).toBe(true)
    expect(wrapper.find('.row--editing').exists()).toBe(false)
  })

  it('shows the round button pressed while the card offers a new item', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()
    const details = () => wrapper.get('.add-bar .details')

    // The overview card is open after loading, the form card is a bar.
    expect(details().attributes('aria-pressed')).toBe('false')
    expect(details().attributes('aria-label')).toBe('Add item with quantity and note')

    await details().trigger('click')
    await flushPromises()
    expect(details().attributes('aria-pressed')).toBe('true')

    await openEdit(wrapper, 0)
    expect(details().attributes('aria-pressed')).toBe('false')

    await cardOf(wrapper).get('input').trigger('keydown', { key: 'Escape' })
    await flushPromises()
    expect(details().attributes('aria-pressed')).toBe('false')
  })

  it('keeps what was typed in the card when the pressed round button is pressed again', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    await wrapper.get('.add-bar .details').trigger('click')
    await typeName(wrapper, 'Tomaten')
    await wrapper.get('.add-bar .details').trigger('click')
    await flushPromises()

    expect(nameField(wrapper).value).toBe('Tomaten')
    expect(document.activeElement).toBe(nameField(wrapper))
  })

  it('offers an empty form for a new item next to the list, opened by its bar', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    expect(formBarOf(wrapper).text()).toContain('New item')
    expect(formBarOf(wrapper).text()).toContain('In Supermarkt · with quantity, unit and note')
    expect(nameField(wrapper).value).toBe('')
    expect(wrapper.find('dialog[open]').exists()).toBe(false)

    await formBarOf(wrapper).trigger('click')
    await flushPromises()

    expect(titleOf(wrapper)).toBe('New item')
    expect(cardOf(wrapper).get('.tag').text()).toBe('New in Supermarkt')
    expect(document.activeElement).toBe(nameField(wrapper))
  })

  it('edits an item in the card, not in a dialog, and offers a new item again after saving', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    itemsService.update.mockResolvedValue(item('i1', 'Hafermilch', { note: 'Hafer', serverSeq: 2 }))
    const { wrapper } = await mountView()

    const button = await openEdit(wrapper, 0)

    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(titleOf(wrapper)).toBe('Milch')
    expect(document.activeElement).toBe(nameField(wrapper))
    expect(rows(wrapper)[0]!.classes()).toContain('row--editing')
    expect(button.getAttribute('aria-haspopup')).toBeNull()

    await typeName(wrapper, 'Hafermilch')
    await cardOf(wrapper).get('form').trigger('submit')
    await flushPromises()

    expect(itemsService.update).toHaveBeenCalledWith('i1', {
      name: 'Hafermilch',
      clock: expect.any(String),
    })
    // The overview is open again, the form card is a bar for a new item.
    expect(formBarOf(wrapper).text()).toContain('New item')
    expect(nameField(wrapper).value).toBe('')
    expect(wrapper.find('.row--editing').exists()).toBe(false)
    // Back where the user was.
    expect(document.activeElement).toBe(button)
  })

  it('switches to another item while it stays open', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    await openEdit(wrapper, 0)
    await typeName(wrapper, 'Hafermilch')
    await openEdit(wrapper, 1)

    expect(nameField(wrapper).value).toBe('Brot')
    expect(document.activeElement).toBe(nameField(wrapper))
    expect(rows(wrapper).map((r) => r.classes().includes('row--editing'))).toEqual([false, true])
  })

  it('keeps what was typed when someone else changes the same item', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    await openEdit(wrapper, 0)
    await typeName(wrapper, 'Hafermilch')
    serverEvents.emit(changed(item('i1', 'Milch', { note: 'Soja', serverSeq: 2 })))
    await flushPromises()

    expect(nameField(wrapper).value).toBe('Hafermilch')
  })

  it('opens a new item with details in place of the edited one', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    await openEdit(wrapper, 0)
    await wrapper.get('.add-bar input').setValue('Tomaten')
    await wrapper.get('.add-bar .details').trigger('click')
    await flushPromises()

    expect(titleOf(wrapper)).toBe('New item')
    expect(nameField(wrapper).value).toBe('Tomaten')
    expect(document.activeElement).toBe(nameField(wrapper))
    expect(wrapper.find('.row--editing').exists()).toBe(false)
    expect(wrapper.get('.add-bar .details').attributes('aria-haspopup')).toBeUndefined()
  })

  it('prefills recognized quantity and unit in the new item card on large screens', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    await wrapper.get('.add-bar input').setValue('500 g Mehl')
    await wrapper.get('.add-bar .details').trigger('click')
    await flushPromises()

    expect(titleOf(wrapper)).toBe('New item')
    expect(nameField(wrapper).value).toBe('Mehl')
    expect(
      (cardOf(wrapper).get('input[inputmode="decimal"]').element as HTMLInputElement).value,
    ).toBe('500')
    expect(cardOf(wrapper).get('.unit--on').text()).toBe('g')
  })

  it('stays open and empty after adding, for the next item', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    itemsService.create.mockImplementation(async (_listId, req) =>
      item(req.id ?? 'i3', req.name, { serverSeq: 3 }),
    )
    const { wrapper } = await mountView()

    await formBarOf(wrapper).trigger('click')
    await flushPromises()
    await typeName(wrapper, 'Tomaten')
    await cardOf(wrapper).get('form').trigger('submit')
    await flushPromises()

    expect(openNames(wrapper)).toHaveLength(3)
    expect(openNames(wrapper)).toContain('Tomaten')
    expect(titleOf(wrapper)).toBe('New item')
    expect(nameField(wrapper).value).toBe('')
    expect(document.activeElement).toBe(nameField(wrapper))
  })

  it('empties the new item form on cancel', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    await typeName(wrapper, 'Tomaten')
    await cardOf(wrapper).get('.cancel').trigger('click')
    await flushPromises()

    expect(nameField(wrapper).value).toBe('')
  })

  it('closes the edit form with Escape and gives the focus back', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    const button = await openEdit(wrapper, 0)
    await cardOf(wrapper).get('input').trigger('keydown', { key: 'Escape' })
    await flushPromises()

    expect(formBarOf(wrapper).text()).toContain('New item')
    expect(document.activeElement).toBe(button)
  })

  it('offers a new item again when the item is deleted from it, with undo', async () => {
    itemsService.list.mockResolvedValue(makeItems())
    const { wrapper } = await mountView()

    await openEdit(wrapper, 0)
    await cardOf(wrapper).get('.remove').trigger('click')
    await flushPromises()

    expect(formBarOf(wrapper).text()).toContain('New item')
    expect(openNames(wrapper)).toEqual(['Brot'])
    expect(wrapper.get('.toast .text').text()).toBe('“Milch” removed')
  })
})

describe('ListView: second list in the context column', () => {
  const l2Items = () => [
    item('i5', 'Brötchen', { listId: 'l2', note: 'Vollkorn' }),
    item('i6', 'Kuchen', { listId: 'l2', quantity: 2, unit: 'piece', serverSeq: 2 }),
    item('i7', 'Altes Brot', { listId: 'l2', checked: true, checkedBy: 'user-1' }),
  ]

  beforeEach(() => {
    rememberTab('g1', 'second')
    activityService.list.mockResolvedValue({ entries: [], nextCursor: null })
    itemsService.list.mockImplementation(async (listId) =>
      listId === 'l1' ? [item('i1', 'Milch'), item('i2', 'Brot')] : l2Items(),
    )
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })),
    )
  })

  afterEach(() => {
    vi.unstubAllGlobals()
  })

  const overviewOf = (w: Mounted) => w.get('.context-column > section:first-child')
  const formOf = (w: Mounted) => w.get('.context-column > section:last-child')
  const pinnedAdd = (w: Mounted) => overviewOf(w).get('input[aria-label="Add item to Baumarkt"]')
  const sidebarPin = (w: Mounted) =>
    w.findAll('.side .lists a').flatMap((a) => (a.find('[role="img"]').exists() ? [a.text()] : []))

  it('shows the first other list in the overview card and the form card as a bar', async () => {
    const { wrapper } = await mountView()

    const overview = overviewOf(wrapper)
    expect(overview.attributes('aria-label')).toBe('Overview: Baumarkt')
    expect(overview.find('.bar').exists()).toBe(false)
    expect(overview.get('h2').text()).toBe('Baumarkt')
    expect(overview.get('.count').text()).toBe('2 open')
    expect(overview.findAll('.items .name').map((e) => e.text())).toEqual(['Brötchen', 'Kuchen'])
    expect(formOf(wrapper).find('.bar').exists()).toBe(true)
    expect(wrapper.get('.add-bar .details').attributes('aria-pressed')).toBe('false')
  })

  it('marks the pinned list in the sidebar', async () => {
    const { wrapper } = await mountView()

    expect(sidebarPin(wrapper)).toHaveLength(1)
    expect(sidebarPin(wrapper)[0]).toContain('Baumarkt')
  })

  it('opens the form card by its bar with the focus in the name, and the overview by its bar', async () => {
    const { wrapper } = await mountView()

    await formOf(wrapper).get('.bar').trigger('click')
    await flushPromises()

    expect(formOf(wrapper).find('.bar').exists()).toBe(false)
    expect(overviewOf(wrapper).get('.bar').attributes('aria-expanded')).toBe('false')
    expect(overviewOf(wrapper).get('.bar-title').text()).toBe('Baumarkt')
    expect(overviewOf(wrapper).get('.bar-summary').text()).toBe('2 open · latest Kuchen')
    expect(document.activeElement).toBe(formOf(wrapper).get('input').element)
    expect(wrapper.get('.add-bar .details').attributes('aria-pressed')).toBe('true')

    await overviewOf(wrapper).get('.bar').trigger('click')
    await flushPromises()

    expect(formOf(wrapper).get('.bar').attributes('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(pinnedAdd(wrapper).element)
  })

  it('collapses a card with its button and opens the other', async () => {
    const { wrapper } = await mountView()

    await overviewOf(wrapper).get('.collapse').trigger('click')
    await flushPromises()
    expect(formOf(wrapper).find('.bar').exists()).toBe(false)

    await formOf(wrapper).get('.collapse').trigger('click')
    await flushPromises()
    expect(formOf(wrapper).find('.bar').exists()).toBe(true)
    expect(overviewOf(wrapper).find('.bar').exists()).toBe(false)
  })

  it('opens the overview again after saving or closing the form', async () => {
    const { wrapper } = await mountView()

    await formOf(wrapper).get('.bar').trigger('click')
    await flushPromises()
    await formOf(wrapper).get('input').trigger('keydown', { key: 'Escape' })
    await flushPromises()

    expect(overviewOf(wrapper).find('.bar').exists()).toBe(false)
    expect(formOf(wrapper).find('.bar').exists()).toBe(true)
  })

  it('moves an edited item to another active list from the card', async () => {
    listsService.list.mockResolvedValue([
      list('l1', 'Supermarkt'),
      list('l2', 'Baumarkt'),
      list('l3', 'Gartenmarkt', '2026-01-02T10:00:00Z'),
      list('l4', 'Apotheke'),
    ])
    itemsService.update.mockImplementation(async (id, change) =>
      item(id, 'Milch', { ...change, listId: 'l2', serverSeq: 3 }),
    )
    const { wrapper } = await mountView()

    await wrapper.findAll('.open li')[0]!.get('.open').trigger('click')
    await flushPromises()
    const chips = formOf(wrapper).findAll('[role="group"] button')
    expect(chips.map((chip) => chip.text())).toEqual(['Baumarkt', 'Apotheke'])

    await chips[0]!.trigger('click')
    await flushPromises()

    expect(itemsService.update).toHaveBeenCalledWith('i1', {
      listId: 'l2',
      sortKey: expect.any(String),
      clock: expect.any(String),
    })
    expect(openNames(wrapper)).toEqual(['Brot'])
    expect(overviewOf(wrapper).find('.bar').exists()).toBe(false)
    // A moved item lands at the end of the target list.
    expect(
      overviewOf(wrapper)
        .findAll('.items .name')
        .map((e) => e.text()),
    ).toEqual(['Brötchen', 'Kuchen', 'Milch'])
    expect(wrapper.get('.toast .text').text()).toBe('“Milch” is now in Baumarkt.')
  })

  it('adds an item to the pinned list with its own quick-add bar', async () => {
    itemsService.create.mockImplementation(async (listId, req) =>
      item(req.id ?? 'i9', req.name, { listId, serverSeq: 3 }),
    )
    const { wrapper } = await mountView()

    await pinnedAdd(wrapper).setValue('Croissant')
    await overviewOf(wrapper).get('form').trigger('submit')
    await flushPromises()

    expect(itemsService.create).toHaveBeenCalledWith(
      'l2',
      expect.objectContaining({ name: 'Croissant' }),
    )
    expect(
      overviewOf(wrapper)
        .findAll('.items .name')
        .map((e) => e.text()),
    ).toContain('Croissant')
    expect(openNames(wrapper)).toEqual(['Milch', 'Brot'])
  })

  it('checks off an item of the pinned list, which then leaves the overview', async () => {
    itemsService.update.mockResolvedValue(
      item('i5', 'Brötchen', { listId: 'l2', checked: true, checkedBy: 'user-1', serverSeq: 4 }),
    )
    const { wrapper } = await mountView()

    await overviewOf(wrapper).get('.items .check').trigger('click')
    await flushPromises()

    expect(itemsService.update).toHaveBeenCalledWith(
      'i5',
      expect.objectContaining({ checked: true }),
    )
    expect(
      overviewOf(wrapper)
        .findAll('.items .name')
        .map((e) => e.text()),
    ).toEqual(['Kuchen'])
  })

  it('shows what happens on the pinned list live', async () => {
    const { wrapper } = await mountView()

    serverEvents.emit({
      type: 'itemChanged',
      payload: {
        groupId: 'g1',
        actorId: 'user-2',
        item: item('i8', 'Laugenstange', { listId: 'l2', serverSeq: 5 }),
      },
    })
    await flushPromises()

    expect(overviewOf(wrapper).get('.count').text()).toBe('3 open')
  })

  it('pins another list with its chip and remembers it', async () => {
    listsService.list.mockResolvedValue([
      list('l1', 'Supermarkt'),
      list('l2', 'Baumarkt'),
      list('l3', 'Apotheke'),
    ])
    itemsService.list.mockResolvedValue([])
    const { wrapper } = await mountView()
    const chips = () => overviewOf(wrapper).findAll('.chips .chip')

    expect(chips().map((c) => [c.text(), c.attributes('aria-pressed')])).toEqual([
      ['Baumarkt', 'true'],
      ['Apotheke', 'false'],
    ])

    await chips()[1]!.trigger('click')
    await flushPromises()

    expect(overviewOf(wrapper).get('h2').text()).toBe('Apotheke')
    expect(sidebarPin(wrapper)[0]).toContain('Apotheke')
    expect(JSON.parse(localStorage.getItem('mitbringsel.overview')!)).toEqual({
      g1: { pinnedListId: 'l3', tab: 'second' },
    })
  })

  it('pins the list that was open when the pinned list becomes the open one', async () => {
    const { wrapper } = await mountView()

    await wrapper.findAll('main nav.chips .chip--list')[1]!.trigger('click')
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Baumarkt')
    expect(overviewOf(wrapper).get('h2').text()).toBe('Supermarkt')
    expect(sidebarPin(wrapper)[0]).toContain('Supermarkt')
  })

  it('shows the overview card in Activity with disabled Second list and no sidebar pin with one active list', async () => {
    listsService.list.mockResolvedValue([list('l1', 'Supermarkt')])
    const { wrapper } = await mountView()

    expect(wrapper.findAll('.context-column > section')).toHaveLength(2)
    expect(overviewOf(wrapper).attributes('aria-label')).toBe('Overview: Activity')
    expect(overviewOf(wrapper).findAll('[role="tab"]')[1]!.attributes('aria-disabled')).toBe('true')
    expect(formOf(wrapper).find('.bar').exists()).toBe(true)
    expect(sidebarPin(wrapper)).toEqual([])
  })

  it('defaults to the Activity tab without a sidebar pin when no tab is remembered', async () => {
    localStorage.clear()
    const { wrapper } = await mountView()

    expect(overviewOf(wrapper).attributes('aria-label')).toBe('Overview: Activity')
    expect(sidebarPin(wrapper)).toEqual([])
  })

  it('has no overview card, pin or stored setting below the context column width', async () => {
    localStorage.clear()
    vi.unstubAllGlobals()
    const { wrapper } = await mountView()

    expect(wrapper.find('.context-column').exists()).toBe(false)
    expect(sidebarPin(wrapper)).toEqual([])
    expect(wrapper.find('.add-bar .details').exists()).toBe(true)
    expect(wrapper.get('.add-bar input').attributes('aria-label')).toBe('Add item')
    expect(localStorage.getItem('mitbringsel.overview')).toBeNull()
  })
})

describe('ListView: switching lists', () => {
  it('closes the edit form on switch without a deleted-meanwhile toast', async () => {
    itemsService.list.mockImplementation(async (listId) =>
      listId === 'l1' ? [item('i1', 'Milch')] : [item('i2', 'Schrauben', { listId: 'l2' })],
    )
    const { wrapper } = await mountView()

    await wrapper.get('.open .edit').trigger('click')
    expect(wrapper.find('dialog[open]').exists()).toBe(true)

    await wrapper.findAll('.chip--list')[1]!.trigger('click')
    await flushPromises()

    expect(openNames(wrapper)).toEqual(['Schrauben'])
    expect(wrapper.find('dialog[open]').exists()).toBe(false)
    expect(wrapper.find('.toast').exists()).toBe(false)
  })

  it('keeps text typed into the quick-add bar on switch', async () => {
    const { wrapper } = await mountView()

    await wrapper.get('.add-bar input').setValue('Hafermilch')
    await wrapper.findAll('.chip--list')[1]!.trigger('click')
    await flushPromises()

    expect(wrapper.get('h1').text()).toBe('Baumarkt')
    expect((wrapper.get('.add-bar input').element as HTMLInputElement).value).toBe('Hafermilch')
  })

  it('keeps the done section folded when switching back to a loaded list', async () => {
    itemsService.list.mockImplementation(async (listId) =>
      listId === 'l1'
        ? [item('i1', 'Eier', { checked: true, checkedBy: 'user-1' })]
        : [item('i2', 'Nägel', { listId: 'l2', checked: true, checkedBy: 'user-1' })],
    )
    const { wrapper } = await mountView()

    // Visit l2 first so both lists are loaded and switching back does not
    // pass through the loading state that unmounts DoneSection.
    await wrapper.findAll('.chip--list')[1]!.trigger('click')
    await flushPromises()
    await wrapper.get('.done-toggle').trigger('click')
    expect(wrapper.get('.done-toggle').attributes('aria-expanded')).toBe('false')

    await wrapper.findAll('.chip--list')[0]!.trigger('click')
    await flushPromises()

    expect(doneNames(wrapper)).toEqual(['Eier'])
    expect(wrapper.get('.done-toggle').attributes('aria-expanded')).toBe('false')
    expect(wrapper.get('#done-items').isVisible()).toBe(false)
  })
})

describe('ListView: pending indicator', () => {
  it('shows a clock icon only on items with unsynced changes and removes it once synced', async () => {
    itemsService.list.mockResolvedValue([item('i1', 'Milch')])
    let createdId = ''
    let finishCreate: (created: Item) => void = () => undefined
    itemsService.create.mockImplementation((_listId, req) => {
      createdId = req.id ?? 'i2'
      return new Promise((resolve) => {
        finishCreate = resolve
      })
    })
    const { wrapper } = await mountView()

    await wrapper.get('.add-bar input').setValue('Olivenöl')
    await wrapper.get('form.add-bar').trigger('submit')
    await flushPromises()

    const rows = wrapper.findAll('.open li')
    expect(rows).toHaveLength(2)
    expect(rows[0]!.find('.pending').exists()).toBe(false)
    expect(rows[1]!.get('.name').text()).toBe('Olivenöl')
    expect(rows[1]!.get('.pending').attributes('aria-label')).toBe('Not synced yet')

    finishCreate(item(createdId, 'Olivenöl', { createdAt: '2026-01-02T10:00:00Z', serverSeq: 2 }))
    await flushPromises()

    expect(wrapper.find('.open .pending').exists()).toBe(false)
  })
})
