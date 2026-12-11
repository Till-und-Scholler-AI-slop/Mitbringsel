import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

import { createAppI18n } from '@/i18n'
import { readOverview } from '@/services/contextOverview'
import { useListsStore } from '@/stores/lists'
import { provideContextOverview } from '@/composables/useContextOverview'
import { makeList } from '@/test/fixtures'
import { createFakeStores, type FakeServices } from '@/test/stores'
import type { List } from '@/types/api'

import SecondListChips from '../SecondListChips.vue'

let listsService: FakeServices['lists']
let itemsService: FakeServices['items']

function list(id: string, name: string): List {
  return makeList({ id, name })
}

async function mountChips() {
  const Host = defineComponent({
    setup() {
      provideContextOverview(
        () => 'g1',
        () => list('l1', 'Supermarkt'),
      )
      return () => h(SecondListChips)
    },
  })
  const wrapper = mount(Host, { global: { plugins: [createAppI18n(['de'], null)] } })
  await flushPromises()
  return wrapper
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })),
  )
  const { services } = createFakeStores({ autoOutbox: true })
  listsService = services.lists
  itemsService = services.items
  localStorage.clear()
  listsService.list.mockResolvedValue([
    list('l1', 'Supermarkt'),
    list('l2', 'Bäcker'),
    list('l3', 'Apotheke'),
  ])
  itemsService.list.mockResolvedValue([])
  await useListsStore().load('g1')
})

describe('SecondListChips', () => {
  it('offers the other active lists as toggle buttons, the pinned one pressed', async () => {
    const wrapper = await mountChips()

    expect(wrapper.get('[role="group"]').attributes('aria-label')).toBe('Welche Liste daneben')
    const chips = wrapper.findAll('button')
    expect(chips.map((c) => [c.text(), c.attributes('aria-pressed')])).toEqual([
      ['Bäcker', 'true'],
      ['Apotheke', 'false'],
    ])
  })

  it('pins the list of the chip that is pressed', async () => {
    const wrapper = await mountChips()

    await wrapper.findAll('button')[1]!.trigger('click')

    expect(wrapper.findAll('button').map((c) => c.attributes('aria-pressed'))).toEqual([
      'false',
      'true',
    ])
    expect(readOverview('g1')).toEqual({ pinnedListId: 'l3' })
  })
})
