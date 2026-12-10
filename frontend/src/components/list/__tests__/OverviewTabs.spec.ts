import { defineComponent, h, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { provideContextOverview } from '@/composables/useContextOverview'
import { createAppI18n } from '@/i18n'
import type { ActivityService } from '@/services/api/activity'
import type { ItemsService } from '@/services/api/items'
import type { ListsService } from '@/services/api/lists'
import { useListsStore } from '@/stores/lists'
import type { List } from '@/types/api'

import OverviewTabs from '../OverviewTabs.vue'

const { listsService, itemsService, activityService } = vi.hoisted(() => ({
  listsService: {
    list: vi.fn<ListsService['list']>(),
    create: vi.fn<ListsService['create']>(),
    update: vi.fn<ListsService['update']>(),
    setArchived: vi.fn<ListsService['setArchived']>(),
    remove: vi.fn<ListsService['remove']>(),
  },
  itemsService: {
    list: vi.fn<ItemsService['list']>(),
    listGroup: vi.fn<ItemsService['listGroup']>(),
    create: vi.fn<ItemsService['create']>(),
    update: vi.fn<ItemsService['update']>(),
    remove: vi.fn<ItemsService['remove']>(),
    removeChecked: vi.fn<ItemsService['removeChecked']>(),
  },
  activityService: {
    list: vi.fn<ActivityService['list']>(),
  },
}))

vi.mock('@/stores/lists', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/lists')>()
  return { ...original, useListsStore: original.defineListsStore(listsService, () => 'u1') }
})
vi.mock('@/stores/items', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/items')>()
  return { ...original, useItemsStore: original.defineItemsStore(itemsService, () => 'u1') }
})
vi.mock('@/stores/activity', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/activity')>()
  return {
    ...original,
    useActivityStore: original.defineActivityStore(activityService, () => 'u1'),
  }
})

function list(id: string): List {
  return {
    id,
    groupId: 'g1',
    name: id,
    icon: 'general',
    archivedAt: null,
    createdAt: '2026-01-01T10:00:00Z',
    updatedAt: '2026-01-01T10:00:00Z',
    serverSeq: 1,
  }
}

async function mountTabs(allLists: List[]) {
  const pinia = createPinia()
  setActivePinia(pinia)
  listsService.list.mockResolvedValue(allLists)
  itemsService.list.mockResolvedValue([])
  activityService.list.mockResolvedValue({ entries: [], nextCursor: null })
  await useListsStore().load('g1')

  const current = ref<List | undefined>(allLists[0])
  const Host = defineComponent({
    setup() {
      provideContextOverview(
        () => 'g1',
        () => current.value,
      )
      return () =>
        h(OverviewTabs, {
          tabIds: { activity: 'tab-act', second: 'tab-sec' },
          panelId: 'panel-1',
        })
    },
  })

  return mount(Host, {
    attachTo: document.body,
    global: { plugins: [pinia, createAppI18n(['de'], 'de')] },
  })
}

beforeEach(() => {
  vi.clearAllMocks()
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })),
  )
})

afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

describe('OverviewTabs', () => {
  it('renders ARIA tablist with aria-selected, aria-controls and roving tabindex', async () => {
    const wrapper = await mountTabs([list('l1'), list('l2')])
    const tablist = wrapper.get('[role="tablist"]')
    expect(tablist.attributes('aria-label')).toBe('Überblick')

    const [actTab, secTab] = wrapper.findAll('[role="tab"]')
    expect(actTab!.attributes('id')).toBe('tab-act')
    expect(actTab!.attributes('aria-selected')).toBe('true')
    expect(actTab!.attributes('aria-controls')).toBe('panel-1')
    expect(actTab!.attributes('tabindex')).toBe('0')

    expect(secTab!.attributes('id')).toBe('tab-sec')
    expect(secTab!.attributes('aria-selected')).toBe('false')
    expect(secTab!.attributes('aria-controls')).toBe('panel-1')
    expect(secTab!.attributes('tabindex')).toBe('-1')
    expect(secTab!.attributes('aria-disabled')).toBeUndefined()

    await secTab!.trigger('click')
    expect(actTab!.attributes('aria-selected')).toBe('false')
    expect(actTab!.attributes('tabindex')).toBe('-1')
    expect(secTab!.attributes('aria-selected')).toBe('true')
    expect(secTab!.attributes('tabindex')).toBe('0')

    wrapper.unmount()
  })

  it('activates tabs automatically with Arrow, Home and End keys', async () => {
    const wrapper = await mountTabs([list('l1'), list('l2')])
    const [actTab, secTab] = wrapper.findAll('[role="tab"]')

    await actTab!.trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(secTab!.element)
    expect(secTab!.attributes('aria-selected')).toBe('true')

    await secTab!.trigger('keydown', { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(actTab!.element)
    expect(actTab!.attributes('aria-selected')).toBe('true')

    await actTab!.trigger('keydown', { key: 'End' })
    expect(document.activeElement).toBe(secTab!.element)
    expect(secTab!.attributes('aria-selected')).toBe('true')

    await secTab!.trigger('keydown', { key: 'Home' })
    expect(document.activeElement).toBe(actTab!.element)
    expect(actTab!.attributes('aria-selected')).toBe('true')

    wrapper.unmount()
  })

  it('keeps disabled second tab focusable with aria-disabled and reason, without activating', async () => {
    const wrapper = await mountTabs([list('l1')])
    const [actTab, secTab] = wrapper.findAll('[role="tab"]')

    expect(secTab!.attributes('aria-disabled')).toBe('true')
    expect(secTab!.attributes('disabled')).toBeUndefined()
    const describedBy = secTab!.attributes('aria-describedby')
    expect(describedBy).toBeTruthy()
    const reason = wrapper.get(`#${describedBy}`)
    expect(reason.text()).toBe('Dafür braucht der Haushalt eine zweite Liste.')
    // Reason sits outside role="tablist" so tablist only owns tabs
    expect(wrapper.get('[role="tablist"]').element.contains(reason.element)).toBe(false)

    // Clicking does not activate
    await secTab!.trigger('click')
    expect(actTab!.attributes('aria-selected')).toBe('true')
    expect(secTab!.attributes('aria-selected')).toBe('false')

    // Arrow key focuses the disabled tab without activating it
    await actTab!.trigger('keydown', { key: 'ArrowRight' })
    expect(document.activeElement).toBe(secTab!.element)
    expect(actTab!.attributes('aria-selected')).toBe('true')
    expect(secTab!.attributes('aria-selected')).toBe('false')

    // Pressing ArrowLeft from the disabled tab returns to activity
    await secTab!.trigger('keydown', { key: 'ArrowLeft' })
    expect(document.activeElement).toBe(actTab!.element)

    wrapper.unmount()
  })
})
