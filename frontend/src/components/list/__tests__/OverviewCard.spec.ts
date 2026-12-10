import { defineComponent, h, ref } from 'vue'
import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { provideContextOverview } from '@/composables/useContextOverview'
import { createAppI18n } from '@/i18n'
import type { ActivityService } from '@/services/api/activity'
import type { ItemsService } from '@/services/api/items'
import type { ListsService } from '@/services/api/lists'
import { useActivityStore } from '@/stores/activity'
import { useAuthStore } from '@/stores/auth'
import { useItemsStore } from '@/stores/items'
import { useListsStore } from '@/stores/lists'
import type { ActivityEntry, Item, List } from '@/types/api'

import OverviewCard from '../OverviewCard.vue'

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

const outbox = await vi.hoisted(async () =>
  (await import('@/services/sync/__tests__/fakeOutbox')).createFakeOutbox(),
)

vi.mock('@/stores/lists', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/lists')>()
  return { ...original, useListsStore: original.defineListsStore(listsService, () => 'u1') }
})
vi.mock('@/stores/items', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/items')>()
  return {
    ...original,
    useItemsStore: original.defineItemsStore(itemsService, () => 'u1', undefined, undefined, {
      openOutbox: outbox.open,
    }),
  }
})
vi.mock('@/stores/activity', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/activity')>()
  return {
    ...original,
    useActivityStore: original.defineActivityStore(activityService, () => 'u1'),
  }
})

function list(id: string, name: string): List {
  return {
    id,
    groupId: 'g1',
    name,
    icon: 'supermarket',
    archivedAt: null,
    createdAt: '2026-01-01T10:00:00Z',
    updatedAt: '2026-01-01T10:00:00Z',
    serverSeq: 1,
  }
}

function item(id: string, listId: string, name: string): Item {
  return {
    id,
    listId,
    name,
    quantity: null,
    unit: null,
    note: null,
    checked: false,
    createdBy: 'u1',
    createdAt: '2026-04-10T10:00:00Z',
    updatedBy: 'u1',
    updatedAt: '2026-04-10T10:00:00Z',
    checkedBy: null,
    checkedAt: null,
    serverSeq: 1,
    clocks: { name: 'c', quantity: 'c', unit: 'c', note: 'c', checked: 'c' },
  }
}

function entry(id: string, overrides: Partial<ActivityEntry> = {}): ActivityEntry {
  return {
    id,
    groupId: 'g1',
    listId: 'l1',
    actorId: 'u2',
    actorName: 'Ben',
    actorAvatarUrl: null,
    kind: 'added',
    itemName: 'Milch',
    listName: null,
    detail: null,
    createdAt: new Date(2026, 11, 9, 14, 26).toISOString(),
    ...overrides,
  }
}

async function mountCard(
  collapsedInitial = false,
  allLists = [list('l1', 'Supermarkt'), list('l2', 'Drogerie')],
) {
  const pinia = createPinia()
  setActivePinia(pinia)
  const auth = useAuthStore()
  auth.user = {
    id: 'u1',
    displayName: 'Anna',
    email: 'anna@example.com',
    avatarUrl: null,
    locale: 'de',
    theme: 'system',
  }

  listsService.list.mockResolvedValue(allLists)
  await useListsStore().load('g1')

  const collapsed = ref(collapsedInitial)
  const current = ref<List | undefined>(allLists[0])
  const cardRef = ref<InstanceType<typeof OverviewCard> | null>(null)

  const Host = defineComponent({
    setup() {
      provideContextOverview(
        () => 'g1',
        () => current.value,
      )
      return () => h(OverviewCard, { ref: cardRef, collapsed: collapsed.value })
    },
  })

  const wrapper = mount(Host, {
    attachTo: document.body,
    global: { plugins: [pinia, createAppI18n(['de'], 'de')] },
  })
  await flushPromises()
  return { wrapper, collapsed, cardRef, activity: useActivityStore(), items: useItemsStore() }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 9, 14, 30))
  vi.clearAllMocks()
  outbox.clear()
  outbox.auto(itemsService)
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })),
  )
  itemsService.list.mockResolvedValue([])
  activityService.list.mockResolvedValue({ entries: [], nextCursor: null })
})

afterEach(() => {
  vi.useRealTimers()
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('OverviewCard', () => {
  it('switches panels on tab click and sets focusStart per tab', async () => {
    activityService.list.mockResolvedValue({ entries: [entry('a1')], nextCursor: null })
    const { wrapper, cardRef } = await mountCard(false)

    // Default tab is Activity; tabpanel is focusable for keyboard scrolling
    expect(wrapper.get('section').attributes('aria-label')).toBe('Überblick: Aktivität')
    expect(wrapper.get('[role="tabpanel"]').attributes('tabindex')).toBe('0')
    expect(wrapper.get('[role="tabpanel"]').text()).toContain('Zuletzt im Haushalt')

    cardRef.value?.focusStart()
    expect(document.activeElement).toBe(wrapper.findAll('[role="tab"]')[0]!.element)

    // Switch to Second list
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click')
    await flushPromises()
    expect(wrapper.get('section').attributes('aria-label')).toBe('Überblick: Drogerie')
    expect(wrapper.get('[role="tabpanel"] h2').text()).toBe('Drogerie')

    cardRef.value?.focusStart()
    expect(document.activeElement).toBe(wrapper.get('[role="tabpanel"] input').element)

    wrapper.unmount()
  })

  it('shows collapsed bar summary for Activity states and for Second list', async () => {
    // Loading state
    activityService.list.mockReturnValueOnce(new Promise(() => {}))
    const loadingMount = await mountCard(true)
    expect(loadingMount.wrapper.get('.bar-title').text()).toBe('Aktivität')
    expect(loadingMount.wrapper.get('.bar-summary').text()).toBe('Wird geladen …')
    loadingMount.wrapper.unmount()

    // With newest entry
    activityService.list.mockResolvedValueOnce({ entries: [entry('a1')], nextCursor: null })
    const withEntry = await mountCard(true)
    expect(withEntry.wrapper.get('.bar-summary').text()).toBe(
      'Ben hat Milch eingetragen · vor 4 Min.',
    )
    withEntry.wrapper.unmount()

    // Empty state
    activityService.list.mockResolvedValueOnce({ entries: [], nextCursor: null })
    const emptyMount = await mountCard(true)
    expect(emptyMount.wrapper.get('.bar-summary').text()).toBe('Noch nichts passiert')
    emptyMount.wrapper.unmount()

    // Error online & offline
    activityService.list.mockRejectedValueOnce(new Error('fail'))
    const errMount = await mountCard(true)
    expect(errMount.wrapper.get('.bar-summary').text()).toBe('Konnte nicht geladen werden')
    errMount.wrapper.unmount()

    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    activityService.list.mockRejectedValueOnce(new Error('offline'))
    const offlineMount = await mountCard(true)
    expect(offlineMount.wrapper.get('.bar-summary').text()).toBe('Gerade offline')
    offlineMount.wrapper.unmount()

    // Second list tab bar
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    itemsService.list.mockResolvedValue([item('i1', 'l2', 'Shampoo')])
    const secondMount = await mountCard(false)
    await secondMount.wrapper.findAll('[role="tab"]')[1]!.trigger('click')
    await flushPromises()
    secondMount.collapsed.value = true
    await flushPromises()
    expect(secondMount.wrapper.get('.bar-title').text()).toBe('Drogerie')
    expect(secondMount.wrapper.get('.bar-summary').text()).toBe('1 offen · zuletzt Shampoo')
    secondMount.wrapper.unmount()
  })
})
