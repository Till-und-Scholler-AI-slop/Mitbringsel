import { ref, type Ref } from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { createFakeStores, type FakeSyncStore } from '@/test/stores'

import SyncStatus from '../SyncStatus.vue'

let sync: FakeSyncStore
let pendingCount: Ref<number>

beforeEach(() => {
  pendingCount = ref(0)
  const fake = createFakeStores({
    overrides: { items: { pendingCount } },
  })
  sync = fake.stores.sync
})

function mountStatus(extra: { householdName?: string } = {}) {
  return mount(SyncStatus, {
    props: { size: 'lg', hint: true, ...extra },
    global: { plugins: [createAppI18n(['en'], null)] },
  })
}

describe('SyncStatus', () => {
  it('shows nothing while nobody is signed in', () => {
    sync.indicator = 'hidden'
    pendingCount.value = 0

    expect(mountStatus().find('[role="status"]').exists()).toBe(false)
  })

  it('shows the state of the store and passes size and hint on', () => {
    sync.indicator = 'offline'
    pendingCount.value = 0

    const wrapper = mountStatus()

    expect(wrapper.get('.chip').text()).toBe('Offline')
    expect(wrapper.find('.hint').exists()).toBe(true)
  })

  it('forwards pendingCount and householdName to the indicator', () => {
    sync.indicator = 'synced'
    pendingCount.value = 2

    const wrapper = mountStatus({ householdName: 'WG Kaiserstraße' })

    expect(wrapper.get('.chip').text()).toBe('2 pending')
    expect(wrapper.get('.hint').text()).toBe('Sending to WG Kaiserstraße …')
  })

  it('combines offline state with pending changes', () => {
    sync.indicator = 'offline'
    pendingCount.value = 3

    const wrapper = mountStatus()

    expect(wrapper.get('.chip').text()).toBe('Offline · 3 pending')
    expect(wrapper.find('.chip--pending').exists()).toBe(true)
  })
})
