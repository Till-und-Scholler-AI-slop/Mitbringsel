import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, type Ref } from 'vue'
import { RouterView } from 'vue-router'

import { createAppI18n } from '@/i18n'
import type { FakeServerEvents } from '@/services/sync/__tests__/fakeServerEvents'
import { useGroupsStore } from '@/stores/groups'
import { useToastsStore } from '@/stores/toasts'
import { makeGroup } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeServices } from '@/test/stores'
import type { Group, ServerMessage } from '@/types/api'

import { useLeaveRemovedGroup } from '../useLeaveRemovedGroup'

const ME = 'user-1'
const OTHER = 'user-2'

let groupsService: FakeServices['groups']
let serverEvents: FakeServerEvents

function group(id: string, name: string): Group {
  return makeGroup({ id, name, role: 'member', members: [] })
}

const removal = (reason: 'removed' | 'deleted', actorId: string): ServerMessage => ({
  type: 'groupRemoved',
  payload: { groupId: 'g1', reason, actorId },
})

// A screen of household g1 behind a real router, as in the app. `screens`:
// how many screens of it are open at once (the list behind the manage window).
// `leaving` holds the flag of the last screen that was set up.
let leaving: Readonly<Ref<boolean>> | undefined

async function openHousehold(locale: 'de' | 'en' = 'de', screens = 1) {
  const Screen = defineComponent({
    setup() {
      leaving = useLeaveRemovedGroup(() => 'g1').leaving
      return () => h('p', 'household')
    },
  })
  const Household = defineComponent({
    setup() {
      return () =>
        h(
          'div',
          Array.from({ length: screens }, () => h(Screen)),
        )
    },
  })
  const router = createTestRouter([
    { path: '/', name: 'home', component: { render: () => h('p', 'home') } },
    { path: '/groups/:groupId', name: 'group', component: Household },
  ])
  await router.push('/groups/g1')
  mount(
    { render: () => h(RouterView) },
    { global: { plugins: [createAppI18n([locale], null), router] } },
  )
  await useGroupsStore().load()
  await flushPromises()
  return { router, toasts: useToastsStore() }
}

beforeEach(() => {
  vi.clearAllMocks()
  const fake = createFakeStores({ userId: ME })
  groupsService = fake.services.groups
  serverEvents = fake.events
  groupsService.list.mockResolvedValue([group('g1', 'WG Kaiserstraße 12')])
  groupsService.remove.mockResolvedValue()
})

describe('useLeaveRemovedGroup', () => {
  it.each([
    ['removed', 'Du wurdest aus ‚WG Kaiserstraße 12‘ entfernt'],
    ['deleted', '‚WG Kaiserstraße 12‘ wurde gelöscht'],
  ] as const)('goes to the start page and says the household was %s', async (reason, text) => {
    const { router, toasts } = await openHousehold()

    serverEvents.emit(removal(reason, OTHER))
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
    expect(toasts.toasts).toMatchObject([{ kind: 'info', text }])
  })

  it('says so in English', async () => {
    const { toasts } = await openHousehold('en')

    serverEvents.emit(removal('removed', OTHER))
    await flushPromises()

    expect(toasts.toasts[0]?.text).toBe('You were removed from ‘WG Kaiserstraße 12’')
  })

  it('says the user is no longer in it when a reload drops it', async () => {
    const { router, toasts } = await openHousehold()

    groupsService.list.mockResolvedValue([])
    await useGroupsStore().load()
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
    expect(toasts.toasts[0]?.text).toBe('Du bist nicht mehr in ‚WG Kaiserstraße 12‘')
  })

  it('stays quiet when the user deleted it in this tab', async () => {
    const { router, toasts } = await openHousehold()

    await useGroupsStore().remove('g1')
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
    expect(toasts.toasts).toEqual([])
  })

  it('stays quiet when the user left it in another tab', async () => {
    const { router, toasts } = await openHousehold()

    serverEvents.emit(removal('removed', ME))
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
    expect(toasts.toasts).toEqual([])
  })

  it('says it once when two screens of the household are open', async () => {
    const { router, toasts } = await openHousehold('en', 2)

    serverEvents.emit(removal('deleted', OTHER))
    await flushPromises()

    expect(router.currentRoute.value.name).toBe('home')
    expect(toasts.toasts.map((toast) => toast.text)).toEqual(['‘WG Kaiserstraße 12’ was deleted'])
  })

  it('says that the screen is leaving from the moment it moves on', async () => {
    await openHousehold()
    expect(leaving?.value).toBe(false)

    serverEvents.emit(removal('removed', OTHER))
    await flushPromises()

    expect(leaving?.value).toBe(true)
  })
})
