import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { useListsStore } from '@/stores/lists'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeServices } from '@/test/stores'

import ListStateNotice, { type ListNoticeState } from '../ListStateNotice.vue'

let listsService: FakeServices['lists']

beforeEach(() => {
  vi.clearAllMocks()
  listsService = createFakeStores({ userId: 'user-1' }).services.lists
})

async function mountNotice(state: ListNoticeState) {
  const router = createTestRouter()
  await router.push('/groups/g1/lists/l9')
  const wrapper = mount(ListStateNotice, {
    props: { state, groupId: 'g1' },
    global: { plugins: [createAppI18n(['en'], null), router] },
  })
  return { wrapper, router }
}

describe('ListStateNotice', () => {
  it('says that the list is loading', async () => {
    const { wrapper } = await mountNotice('loading')

    expect(wrapper.get('[role="status"]').text()).toBe('Loading list …')
  })

  it('offers to load the lists again after an error', async () => {
    listsService.list.mockRejectedValueOnce(new ApiError('INTERNAL', 500))
    await useListsStore().load('g1')
    listsService.list.mockResolvedValue([])
    const { wrapper } = await mountNotice('failed')

    expect(wrapper.get('[role="alert"] .failed-title').text()).toBe('The list could not be loaded.')
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(listsService.list).toHaveBeenCalledTimes(2)
  })

  it('leads back to the household when the list is missing', async () => {
    const { wrapper, router } = await mountNotice('missing')

    expect(wrapper.text()).toContain('List not found')
    await wrapper.get('button').trigger('click')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('group')
  })

  it('asks to create the first list', async () => {
    const { wrapper } = await mountNotice('noLists')

    expect(wrapper.text()).toContain('No list yet')
    await wrapper.get('button').trigger('click')

    expect(wrapper.emitted('create')).toHaveLength(1)
  })

  it('disables creating the first list and shows a hint while offline', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { wrapper } = await mountNotice('noLists')

    expect(wrapper.get('button').attributes('disabled')).toBeDefined()
    expect(wrapper.get('[role="status"]').text()).toBe(
      'Lists can only be created or changed online.',
    )
    await wrapper.get('button').trigger('click')
    expect(wrapper.emitted('create')).toBeUndefined()
  })
})

afterEach(() => {
  vi.restoreAllMocks()
})
