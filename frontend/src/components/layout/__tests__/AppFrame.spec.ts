import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { useGroupsStore } from '@/stores/groups'
import { useListsStore } from '@/stores/lists'
import { makeGroup, makeList } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeServices } from '@/test/stores'

import AppFrame from '../AppFrame.vue'

let groupsService: FakeServices['groups']
let listsService: FakeServices['lists']

beforeEach(() => {
  vi.clearAllMocks()
  const { services } = createFakeStores()
  groupsService = services.groups
  listsService = services.lists
})

async function mountFrame(
  props: { groupId?: string; listId?: string; pinnedListId?: string } = {},
) {
  const router = createTestRouter()
  await router.push('/')
  const wrapper = mount(AppFrame, {
    props,
    slots: { default: '<p class="content">Page</p>' },
    global: { plugins: [createAppI18n(['en'], null), router] },
    attachTo: document.body,
  })
  return { wrapper, router }
}

describe('AppFrame', () => {
  it('puts the page next to the sidebar', async () => {
    const { wrapper } = await mountFrame()

    expect(wrapper.find('.side nav').exists()).toBe(true)
    expect(wrapper.get('.page .content').text()).toBe('Page')
  })

  it('founds a household from the sidebar and opens it', async () => {
    groupsService.create.mockResolvedValue(makeGroup({ id: 'g9', name: 'Familie', members: [] }))
    const { wrapper, router } = await mountFrame()

    await wrapper.get('.side button.create').trigger('click')
    await wrapper.get('dialog[open] input').setValue('Familie')
    await wrapper.get('dialog[open] form').trigger('submit')
    await flushPromises()

    expect(groupsService.create).toHaveBeenCalledWith('Familie')
    expect(router.currentRoute.value.fullPath).toBe('/groups/g9')
  })

  it('forwards listActions from the sidebar', async () => {
    groupsService.list.mockResolvedValue([makeGroup({ name: 'WG', members: [] })])
    listsService.list.mockResolvedValue([makeList({ name: 'Supermarkt', icon: 'supermarket' })])
    await useGroupsStore().load()
    await useListsStore().load('g1')
    const { wrapper } = await mountFrame({ groupId: 'g1', listId: 'l1' })

    await wrapper.get('.side .lists a').trigger('contextmenu')

    expect(wrapper.emitted('listActions')).toEqual([[expect.objectContaining({ id: 'l1' })]])
  })

  it('passes the pinned list on to the sidebar', async () => {
    groupsService.list.mockResolvedValue([makeGroup({ name: 'WG', members: [] })])
    listsService.list.mockResolvedValue([makeList({ name: 'Supermarkt', icon: 'supermarket' })])
    await useGroupsStore().load()
    await useListsStore().load('g1')
    const { wrapper } = await mountFrame({ groupId: 'g1', listId: 'l2', pinnedListId: 'l1' })

    expect(wrapper.get('.side .lists [role="img"]').attributes('aria-label')).toBe('pinned')
  })
})
