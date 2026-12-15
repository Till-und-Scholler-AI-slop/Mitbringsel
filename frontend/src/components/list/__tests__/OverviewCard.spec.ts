import { defineComponent, h, ref } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { provideContextOverview } from '@/composables/useContextOverview'
import { createAppI18n } from '@/i18n'
import { useActivityStore } from '@/stores/activity'
import { useAuthStore } from '@/stores/auth'
import { useItemsStore } from '@/stores/items'
import { useListsStore } from '@/stores/lists'
import { makeActivityEntry, makeItem, makeList, makeUser } from '@/test/fixtures'
import { createFakeStores, type FakeServices, type FakeStoresContext } from '@/test/stores'
import type { ActivityEntry, Item, List } from '@/types/api'

import OverviewCard from '../OverviewCard.vue'

let fakeStores: FakeStoresContext
let listsService: FakeServices['lists']
let itemsService: FakeServices['items']
let activityService: FakeServices['activity']

function list(id: string, name: string): List {
  return makeList({ id, name, icon: 'supermarket' })
}

function item(id: string, listId: string, name: string): Item {
  return makeItem({
    id,
    listId,
    name,
    createdAt: '2026-04-10T10:00:00Z',
    updatedAt: '2026-04-10T10:00:00Z',
  })
}

function entry(id: string, overrides: Partial<ActivityEntry> = {}): ActivityEntry {
  return makeActivityEntry({
    id,
    actorName: 'Ben',
    itemName: 'Milch',
    createdAt: new Date(2026, 11, 9, 14, 26).toISOString(),
    ...overrides,
  })
}

async function mountCard(
  collapsedInitial = false,
  allLists = [list('l1', 'Supermarkt'), list('l2', 'Drogerie')],
) {
  fakeStores.reset()
  const auth = useAuthStore()
  auth.user = makeUser({ displayName: 'Anna', email: 'anna@example.com' })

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
    global: { plugins: [fakeStores.pinia, createAppI18n(['de'], 'de')] },
  })
  await flushPromises()
  return { wrapper, collapsed, cardRef, activity: useActivityStore(), items: useItemsStore() }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 9, 14, 30))
  vi.clearAllMocks()
  fakeStores = createFakeStores({ autoOutbox: true })
  listsService = fakeStores.services.lists
  itemsService = fakeStores.services.items
  activityService = fakeStores.services.activity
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
  })

  it('names the newest open item as latest, wherever it stands in the order', async () => {
    itemsService.list.mockResolvedValue([
      { ...item('i1', 'l2', 'Seife'), sortKey: 'a0' },
      { ...item('i2', 'l2', 'Shampoo'), sortKey: 'a1', createdAt: '2026-04-10T11:00:00Z' },
      { ...item('i3', 'l2', 'Zahnpasta'), sortKey: 'a2' },
    ])
    itemsService.update.mockImplementation(async (id, change) => ({
      ...item(id, 'l2', 'Shampoo'),
      createdAt: '2026-04-10T11:00:00Z',
      sortKey: change.sortKey ?? 'a1',
      serverSeq: 2,
    }))
    const { wrapper, collapsed, items } = await mountCard(false)
    await wrapper.findAll('[role="tab"]')[1]!.trigger('click')
    await flushPromises()
    collapsed.value = true
    await flushPromises()
    expect(wrapper.get('.bar-summary').text()).toBe('3 offen · zuletzt Shampoo')

    // Shampoo moves to the top; it is still the one added last.
    await items.reorder('l2', 'i2', 0)
    await flushPromises()

    expect(items.openItems('l2').map((i) => i.name)).toEqual(['Shampoo', 'Seife', 'Zahnpasta'])
    expect(wrapper.get('.bar-summary').text()).toBe('3 offen · zuletzt Shampoo')
  })
})
