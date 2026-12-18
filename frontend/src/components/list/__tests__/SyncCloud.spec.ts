import { ref, type Ref } from 'vue'
import { beforeEach, describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import BaseSyncButton from '@/components/base/BaseSyncButton.vue'
import { createAppI18n } from '@/i18n'
import { createFakeStores, type FakeSyncStore } from '@/test/stores'

import SyncCloud from '../SyncCloud.vue'

let sync: FakeSyncStore
let pendingCount: Ref<number>
let heldCount: Ref<number>

beforeEach(() => {
  pendingCount = ref(0)
  heldCount = ref(0)
  const fake = createFakeStores({ overrides: { items: { pendingCount, heldCount } } })
  sync = fake.stores.sync
})

function mountCloud() {
  return mount(SyncCloud, { global: { plugins: [createAppI18n(['en'], null)] } })
}

describe('SyncCloud', () => {
  it('renders nothing while nobody is signed in', () => {
    sync.indicator = 'hidden'

    const wrapper = mountCloud()

    expect(wrapper.findComponent(BaseSyncButton).exists()).toBe(false)
    expect(wrapper.find('[role="status"]').exists()).toBe(false)
  })

  it('passes the indicator, the pending and the held count of the stores on', async () => {
    sync.indicator = 'offline'
    pendingCount.value = 3
    heldCount.value = 1

    const wrapper = mountCloud()
    const button = wrapper.getComponent(BaseSyncButton)
    expect(button.props()).toMatchObject({ state: 'offline', pendingCount: 3, heldCount: 1 })

    sync.indicator = 'synced'
    pendingCount.value = 0
    heldCount.value = 0
    await wrapper.vm.$nextTick()
    expect(button.props()).toMatchObject({ state: 'synced', pendingCount: 0, heldCount: 0 })
  })

  it('passes the open pop-up through v-model:open', async () => {
    sync.indicator = 'synced'
    const wrapper = mount(SyncCloud, {
      props: {
        open: false,
        'onUpdate:open': (value: boolean) => wrapper.setProps({ open: value }),
      },
      global: { plugins: [createAppI18n(['en'], null)] },
    })

    await wrapper.get('button.cloud').trigger('click')
    expect(wrapper.emitted('update:open')).toEqual([[true]])
    expect(wrapper.find('[role="dialog"]').exists()).toBe(true)

    await wrapper.setProps({ open: false })
    expect(wrapper.find('[role="dialog"]').exists()).toBe(false)
  })
})
