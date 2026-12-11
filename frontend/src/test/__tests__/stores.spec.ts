import { computed, ref } from 'vue'
import { getActivePinia } from 'pinia'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { ApiError } from '@/services/api/client'
import { useAuthStore } from '@/stores/auth'
import { useItemsStore } from '@/stores/items'
import { useRecentChangesStore } from '@/stores/recentChanges'
import { makeItem, makeUser } from '@/test/fixtures'
import { createFakeStores } from '@/test/stores'

afterEach(() => {
  vi.useRealTimers()
})

describe('createFakeStores', () => {
  it('activates a fresh Pinia, disposes old stores, and clears the signed-in marker on reset()', async () => {
    vi.useFakeTimers()
    const fake = createFakeStores()
    const initialPinia = fake.pinia
    const initialRecentChanges = useRecentChangesStore()

    fake.services.auth.getMe.mockResolvedValueOnce(makeUser())
    await useAuthStore().load()
    expect(fake.marker.isSet()).toBe(true)

    fake.events.emit({
      type: 'itemChanged',
      payload: { groupId: 'g1', item: makeItem({ id: 'i1' }), actorId: 'u2' },
    })
    expect(initialRecentChanges.changedBy('i1')).toBe('u2')
    expect(vi.getTimerCount()).toBe(1)

    fake.reset()

    expect(fake.pinia).not.toBe(initialPinia)
    expect(getActivePinia()).toBe(fake.pinia)
    expect(vi.getTimerCount()).toBe(0)
    expect(useRecentChangesStore()).not.toBe(initialRecentChanges)
    expect(useRecentChangesStore().changedBy('i1')).toBeUndefined()
    expect(fake.marker.isSet()).toBe(false)

    fake.services.auth.getMe.mockRejectedValueOnce(new ApiError('UNAUTHENTICATED', 401))
    await useAuthStore().load()
    expect(useAuthStore().sessionExpired).toBe(false)
  })

  it('supports readonly ComputedRef values in StoreStub overrides', () => {
    const count = ref(1)
    const pendingCount = computed(() => count.value * 2)
    createFakeStores({
      overrides: { items: { pendingCount } },
    })

    expect(useItemsStore().pendingCount).toBe(2)

    count.value = 3
    expect(useItemsStore().pendingCount).toBe(6)
  })
})
