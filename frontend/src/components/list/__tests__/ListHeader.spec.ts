import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { makeGroup } from '@/test/fixtures'
import { createTestRouter, stubMatchMedia } from '@/test/helpers'
import { createFakeStores } from '@/test/stores'

import ListHeader from '../ListHeader.vue'

beforeEach(() => {
  const fake = createFakeStores()
  fake.stores.sync.indicator = 'synced'
})

afterEach(() => {
  vi.unstubAllGlobals()
})

async function mountHeader(desktop: boolean, withGroup = true) {
  stubMatchMedia(desktop)
  const router = createTestRouter()
  await router.push('/groups/g1/lists/l1')
  return mount(ListHeader, {
    props: withGroup ? { group: makeGroup({ id: 'g1', name: 'WG Kaiserstraße' }) } : {},
    global: { plugins: [createAppI18n(['en'], null), router] },
  })
}

describe('ListHeader', () => {
  it('shows the sync cloud once, in the top row, on the phone', async () => {
    const wrapper = await mountHeader(false)

    expect(wrapper.findAll('button.cloud')).toHaveLength(1)
    expect(wrapper.find('.top button.cloud').exists()).toBe(true)
    expect(wrapper.findAll('[role="status"]')).toHaveLength(1)
  })

  it('shows the sync cloud once, at the end of the household row, on the desktop', async () => {
    const wrapper = await mountHeader(true)

    expect(wrapper.findAll('button.cloud')).toHaveLength(1)
    const row = wrapper.get('.household').element
    expect(row.lastElementChild?.querySelector('button.cloud')).not.toBeNull()
    expect(wrapper.find('.household .spacer').exists()).toBe(true)
  })

  it('keeps the cloud on the phone while the household is still loading', async () => {
    const wrapper = await mountHeader(false, false)

    expect(wrapper.find('.household').exists()).toBe(false)
    expect(wrapper.find('button.cloud').exists()).toBe(true)
  })
})
