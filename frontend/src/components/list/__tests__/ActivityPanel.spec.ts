import { createPinia, setActivePinia } from 'pinia'
import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createAppI18n } from '@/i18n'
import type { ActivityService } from '@/services/api/activity'
import { ApiError } from '@/services/api/client'
import type { ListsService } from '@/services/api/lists'
import { useActivityStore } from '@/stores/activity'
import { useAuthStore } from '@/stores/auth'
import { useListsStore } from '@/stores/lists'
import type { ActivityEntry, ActivityList, List } from '@/types/api'

import ActivityPanel from '../ActivityPanel.vue'

const { activityService, listsService } = vi.hoisted(() => ({
  activityService: {
    list: vi.fn<ActivityService['list']>(),
  },
  listsService: {
    list: vi.fn<ListsService['list']>(),
    create: vi.fn<ListsService['create']>(),
    update: vi.fn<ListsService['update']>(),
    setArchived: vi.fn<ListsService['setArchived']>(),
    remove: vi.fn<ListsService['remove']>(),
  },
}))

const serverEvents = await vi.hoisted(async () =>
  (await import('@/services/sync/__tests__/fakeServerEvents')).createFakeServerEvents(),
)

vi.mock('@/stores/activity', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/activity')>()
  return {
    ...original,
    useActivityStore: original.defineActivityStore(activityService, () => 'u1', serverEvents),
  }
})
vi.mock('@/stores/lists', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/lists')>()
  return { ...original, useListsStore: original.defineListsStore(listsService, () => 'u1') }
})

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
    createdAt: '2026-12-09T14:26:00',
    ...overrides,
  }
}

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

function mountPanel() {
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

  const wrapper = mount(ActivityPanel, {
    props: { groupId: 'g1' },
    global: { plugins: [pinia, createAppI18n(['de'], 'de')] },
  })
  return { wrapper, activity: useActivityStore(), lists: useListsStore() }
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date(2026, 11, 9, 14, 30))
  vi.clearAllMocks()
  serverEvents.clear()
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('ActivityPanel', () => {
  it('shows loading, error with retry, offline and empty states', async () => {
    const { wrapper, activity } = mountPanel()

    expect(wrapper.get('h2').text()).toBe('Zuletzt im Haushalt')
    // idle -> loading indicator
    expect(wrapper.get('[role="status"]').text()).toContain('Aktivität wird geladen')

    // Online error -> alert with retry button
    activityService.list.mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', 500))
    await activity.ensureLoaded('g1')
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Die Aktivität konnte nicht geladen werden.',
    )

    // Clicking retry recovers to empty state
    activityService.list.mockResolvedValueOnce({ entries: [], nextCursor: null })
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()
    expect(wrapper.text()).toContain('Noch nichts passiert.')

    wrapper.unmount()
  })

  it('shows inline offline notice when offline and error without entries', async () => {
    vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(false)
    const { wrapper, activity } = mountPanel()

    activityService.list.mockRejectedValueOnce(new TypeError('offline'))
    await activity.ensureLoaded('g1')
    await flushPromises()

    expect(wrapper.text()).toContain('Die Aktivität gibt es nur mit Verbindung.')
    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    wrapper.unmount()
  })

  it('renders day groups, self/deleted actor, list chips and end-of-feed message', async () => {
    const { wrapper, activity, lists } = mountPanel()
    listsService.list.mockResolvedValueOnce([list('l1', 'Supermarkt')])
    await lists.load('g1')

    const todaySelf = entry('a3', {
      actorId: 'u1',
      actorName: 'Anna',
      listId: 'l1',
      itemName: 'Hafermilch',
      createdAt: new Date(2026, 11, 9, 14, 26).toISOString(),
    })
    const yesterdayDeleted = entry('a2', {
      actorId: null,
      actorName: null,
      listId: 'l-unknown',
      itemName: 'Brot',
      kind: 'deleted',
      createdAt: new Date(2026, 11, 8, 9, 5).toISOString(),
    })

    activityService.list.mockResolvedValueOnce({
      entries: [todaySelf, yesterdayDeleted],
      nextCursor: null,
    })
    await activity.ensureLoaded('g1')
    await flushPromises()

    const headings = wrapper.findAll('h3').map((h) => h.text())
    expect(headings).toEqual(['heute', 'gestern'])

    const rows = wrapper.findAll('li')
    expect(rows).toHaveLength(2)

    // First row: self ("Du" bold), known list chip, relative time
    expect(rows[0]!.text()).toContain('Du hast Hafermilch eingetragen')
    expect(rows[0]!.findAll('strong').map((s) => s.text())).toEqual(['Du', 'Hafermilch'])
    expect(rows[0]!.find('.list-chip').text()).toBe('Supermarkt')
    expect(rows[0]!.get('time').text()).toBe('vor 4 Min.')

    // Second row: deleted account ("?" avatar, "Gelöschtes Konto"), no chip, HH:MM
    expect(rows[1]!.text()).toContain('Gelöschtes Konto hat Brot gelöscht')
    expect(rows[1]!.find('.avatar--initial').text()).toBe('?')
    expect(rows[1]!.find('.list-chip').exists()).toBe(false)
    expect(rows[1]!.get('time').text()).toBe('09:05')

    expect(wrapper.text()).toContain('Das war alles aus den letzten 30 Tagen.')
    wrapper.unmount()
  })

  it('loads more when sentinel intersects and allows retrying a failed loadMore', async () => {
    let triggerIntersect!: (isIntersecting: boolean) => void
    class FakeIntersectionObserver {
      callback: IntersectionObserverCallback
      constructor(cb: IntersectionObserverCallback) {
        this.callback = cb
        triggerIntersect = (isIntersecting) =>
          cb(
            [{ isIntersecting } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          )
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)

    const { wrapper, activity } = mountPanel()
    activityService.list.mockResolvedValueOnce({
      entries: [entry('a2', { createdAt: new Date(2026, 11, 9, 14, 0).toISOString() })],
      nextCursor: 'cur-1',
    })
    await activity.ensureLoaded('g1')
    await flushPromises()

    // First loadMore fails -> shows retry
    activityService.list.mockRejectedValueOnce(new Error('network'))
    triggerIntersect(true)
    await flushPromises()
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Ältere Einträge konnten nicht geladen werden.',
    )

    // Clicking retry loads older page
    const page2: ActivityList = {
      entries: [
        entry('a1', { itemName: 'Butter', createdAt: new Date(2026, 11, 9, 12, 0).toISOString() }),
      ],
      nextCursor: null,
    }
    activityService.list.mockResolvedValueOnce(page2)
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('li')).toHaveLength(2)
    expect(wrapper.text()).toContain('Butter')
    expect(wrapper.text()).toContain('Das war alles aus den letzten 30 Tagen.')
    wrapper.unmount()
  })

  it('keeps loading more when the sentinel stays intersecting after a page resolves', async () => {
    let triggerIntersect!: (isIntersecting: boolean) => void
    class FakeIntersectionObserver {
      constructor(cb: IntersectionObserverCallback) {
        triggerIntersect = (isIntersecting) =>
          cb(
            [{ isIntersecting } as IntersectionObserverEntry],
            this as unknown as IntersectionObserver,
          )
      }
      observe() {}
      disconnect() {}
      unobserve() {}
    }
    vi.stubGlobal('IntersectionObserver', FakeIntersectionObserver)

    const { wrapper, activity } = mountPanel()
    activityService.list
      .mockResolvedValueOnce({
        entries: [entry('a3', { createdAt: new Date(2026, 11, 9, 14, 0).toISOString() })],
        nextCursor: 'cur-1',
      })
      .mockResolvedValueOnce({
        entries: [entry('a2', { createdAt: new Date(2026, 11, 9, 13, 0).toISOString() })],
        nextCursor: 'cur-2',
      })
      .mockResolvedValueOnce({
        entries: [entry('a1', { createdAt: new Date(2026, 11, 9, 12, 0).toISOString() })],
        nextCursor: null,
      })

    await activity.ensureLoaded('g1')
    await flushPromises()

    // Sentinel becomes visible once and stays intersecting: both older pages load
    triggerIntersect(true)
    await flushPromises()
    await flushPromises()

    expect(activityService.list).toHaveBeenCalledTimes(3)
    expect(wrapper.findAll('li')).toHaveLength(3)
    expect(wrapper.text()).toContain('Das war alles aus den letzten 30 Tagen.')
    wrapper.unmount()
  })

  it('shows a retry row instead of end-of-feed when first load failed and a live event arrived', async () => {
    const { wrapper, activity } = mountPanel()
    activityService.list.mockRejectedValueOnce(new ApiError('INTERNAL_ERROR', 500))
    await activity.ensureLoaded('g1')
    await flushPromises()

    serverEvents.emit({
      type: 'activityCreated',
      payload: { entry: entry('a1', { createdAt: new Date(2026, 11, 9, 14, 26).toISOString() }) },
    })
    await flushPromises()

    expect(wrapper.findAll('li')).toHaveLength(1)
    expect(wrapper.text()).not.toContain('Das war alles aus den letzten 30 Tagen.')
    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Die Aktivität konnte nicht geladen werden.',
    )

    activityService.list.mockResolvedValueOnce({
      entries: [entry('a1', { createdAt: new Date(2026, 11, 9, 14, 26).toISOString() })],
      nextCursor: null,
    })
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.text()).toContain('Das war alles aus den letzten 30 Tagen.')
    wrapper.unmount()
  })

  it('renders listRenamed with plain from slot and listDeleted without list chip', async () => {
    const { wrapper, activity, lists } = mountPanel()
    listsService.list.mockResolvedValueOnce([list('l1', 'Getränke')])
    await lists.load('g1')

    activityService.list.mockResolvedValueOnce({
      entries: [
        entry('a2', {
          listId: 'l-deleted',
          kind: 'listDeleted',
          itemName: null,
          listName: 'Urlaub',
          createdAt: new Date(2026, 11, 9, 14, 28).toISOString(),
        }),
        entry('a1', {
          listId: 'l1',
          kind: 'listRenamed',
          itemName: null,
          listName: 'Getränke',
          detail: { fromName: 'Supermarkt' },
          createdAt: new Date(2026, 11, 9, 14, 26).toISOString(),
        }),
      ],
      nextCursor: null,
    })
    await activity.ensureLoaded('g1')
    await flushPromises()

    const rows = wrapper.findAll('li')
    expect(rows).toHaveLength(2)

    expect(rows[0]!.text()).toContain('Ben hat die Liste Urlaub gelöscht')
    expect(rows[0]!.findAll('strong').map((s) => s.text())).toEqual(['Ben', 'Urlaub'])
    expect(rows[0]!.find('.list-chip').exists()).toBe(false)

    expect(rows[1]!.text()).toContain('Ben hat die Liste Supermarkt in Getränke umbenannt')
    expect(rows[1]!.findAll('strong').map((s) => s.text())).toEqual(['Ben', 'Getränke'])
    expect(rows[1]!.find('.list-chip').text()).toBe('Getränke')

    wrapper.unmount()
  })
})
