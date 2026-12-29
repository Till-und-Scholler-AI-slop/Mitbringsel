import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h } from 'vue'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { rememberTab } from '@/services/contextOverview'
import { useItemsStore } from '@/stores/items'
import { useListsStore } from '@/stores/lists'
import { useRecipesStore } from '@/stores/recipes'
import { provideContextOverview } from '@/composables/useContextOverview'
import { makeItem, makeList, makeRecipe } from '@/test/fixtures'
import { createFakeStores, type FakeServices, type FakeStoresContext } from '@/test/stores'
import type { Item, List } from '@/types/api'

import SecondListPanel from '../SecondListPanel.vue'

let listsService: FakeServices['lists']
let itemsService: FakeServices['items']
let storage: FakeStoresContext['storage']

function list(id: string, name: string): List {
  return makeList({ id, name, icon: 'bakery' })
}

function item(id: string, name: string, overrides: Partial<Item> = {}): Item {
  return makeItem({ id, listId: 'l2', name, ...overrides })
}

// The panel needs the overview of a list view above it; l1 is the open list,
// so l2 is pinned.
async function mountPanel() {
  const Host = defineComponent({
    setup() {
      provideContextOverview(
        () => 'g1',
        () => list('l1', 'Supermarkt'),
      )
      return () => h(SecondListPanel)
    },
  })
  const wrapper = mount(Host, {
    global: { plugins: [createAppI18n(['de'], null)] },
    attachTo: document.body,
  })
  await flushPromises()
  return wrapper
}

beforeEach(async () => {
  vi.clearAllMocks()
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: true, addEventListener() {}, removeEventListener() {} })),
  )
  const { services, storage: fakeStorage } = createFakeStores({ autoOutbox: true })
  storage = fakeStorage
  listsService = services.lists
  itemsService = services.items
  localStorage.clear()
  rememberTab('g1', 'second')
  listsService.list.mockResolvedValue([list('l1', 'Supermarkt'), list('l2', 'Bäcker')])
  itemsService.list.mockResolvedValue([])
  await useListsStore().load('g1')
})

describe('SecondListPanel', () => {
  it('shows the name and the open count of the pinned list', async () => {
    itemsService.list.mockResolvedValue([item('i1', 'Brötchen'), item('i2', 'Kuchen')])

    const wrapper = await mountPanel()

    expect(wrapper.get('h2').text()).toBe('Bäcker')
    expect(wrapper.get('.count').text()).toBe('2 offen')
  })

  it('shows only open items, with note and quantity', async () => {
    itemsService.list.mockResolvedValue([
      item('i1', 'Brötchen', { note: 'Vollkorn' }),
      item('i2', 'Kuchen', { quantity: 2, unit: 'piece' }),
      item('i3', 'Altes Brot', { checked: true, checkedBy: 'u1' }),
    ])

    const wrapper = await mountPanel()

    const rows = wrapper.get('ul[aria-label="Bäcker"]').findAll('li')
    expect(rows.map((r) => r.get('.name').text())).toEqual(['Brötchen', 'Kuchen'])
    expect(rows[0]!.get('.note').text()).toBe('Vollkorn')
    expect(rows[1]!.get('.quantity').text()).toBe('2 Stück')
  })

  it('names the recipe an item comes from (#527)', async () => {
    useRecipesStore().recipes.r1 = makeRecipe({ id: 'r1', title: 'Lasagne' })
    itemsService.list.mockResolvedValue([
      item('i1', 'Hackfleisch', { recipeId: 'r1' }),
      item('i2', 'Kuchen'),
    ])

    const wrapper = await mountPanel()

    const rows = wrapper.get('ul[aria-label="Bäcker"]').findAll('li')
    expect(rows[0]!.get('.origin').text()).toBe('Lasagne')
    expect(rows[1]!.find('.origin').exists()).toBe(false)
  })

  it('adds to the pinned list with a bar named after it', async () => {
    itemsService.create.mockImplementation(async (listId, req) =>
      item(req.id ?? 'i9', req.name, { listId }),
    )
    const wrapper = await mountPanel()
    const input = wrapper.get('input[aria-label="Artikel zu Bäcker hinzufügen"]')

    await input.setValue('Croissant')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(itemsService.create).toHaveBeenCalledWith(
      'l2',
      expect.objectContaining({ name: 'Croissant' }),
    )
    expect(wrapper.find('.details').exists()).toBe(false)
  })

  it('checks an item off with its check button', async () => {
    itemsService.list.mockResolvedValue([item('i1', 'Brötchen')])
    itemsService.update.mockResolvedValue(
      item('i1', 'Brötchen', { checked: true, checkedBy: 'u1', serverSeq: 2 }),
    )
    const wrapper = await mountPanel()

    await wrapper.get('button[aria-label="Brötchen abhaken"]').trigger('click')
    await flushPromises()

    expect(itemsService.update).toHaveBeenCalledWith(
      'i1',
      expect.objectContaining({ checked: true }),
    )
    expect(wrapper.find('ul').exists()).toBe(false)
    expect(wrapper.get('.notice').text()).toBe('Hier ist nichts offen.')
  })

  it('says so when nothing is open', async () => {
    const wrapper = await mountPanel()

    expect(wrapper.get('.notice').text()).toBe('Hier ist nichts offen.')
    expect(wrapper.get('.count').text()).toBe('nichts offen')
  })

  it('shows the clock on an item that is not synced yet', async () => {
    itemsService.create.mockReturnValue(new Promise(() => undefined))
    const wrapper = await mountPanel()

    await wrapper.get('input').setValue('Croissant')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('li [role="img"]').attributes('aria-label')).toBe(
      'Noch nicht synchronisiert',
    )
  })

  it('shows a spinner while the items load, without a count', async () => {
    itemsService.list.mockReturnValue(new Promise(() => undefined))

    const wrapper = await mountPanel()

    expect(wrapper.get('[role="status"]').text()).toBe('Artikel werden geladen …')
    expect(wrapper.find('.count').exists()).toBe(false)
  })

  it('says so and offers a retry when the items cannot be loaded', async () => {
    itemsService.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const wrapper = await mountPanel()

    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Die Artikel konnten nicht geladen werden.',
    )

    itemsService.list.mockResolvedValue([item('i1', 'Brötchen')])
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(wrapper.findAll('li')).toHaveLength(1)
    expect(useItemsStore().statusOf('l2')).toBe('ready')
  })

  // Only a part of the list is there (#509).
  it('keeps the error above own new items and shows no count', async () => {
    itemsService.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    itemsService.create.mockImplementation(async (listId, req) =>
      item(req.id ?? 'i9', req.name, { listId }),
    )
    const wrapper = await mountPanel()

    await wrapper.get('input').setValue('Croissant')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Die Artikel konnten nicht geladen werden.',
    )
    expect(wrapper.findAll('ul.items li .name').map((n) => n.text())).toEqual(['Croissant'])
    expect(wrapper.find('.count').exists()).toBe(false)

    const own = useItemsStore().openItems('l2')
    itemsService.list.mockResolvedValue([item('i1', 'Brötchen'), ...own])
    await wrapper.get('[role="alert"] button').trigger('click')
    await flushPromises()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.findAll('ul.items li')).toHaveLength(2)
    expect(wrapper.get('.count').text()).toBe('2 offen')
  })

  it('says that nothing is open on a list stored as empty when loading fails (#596)', async () => {
    storage.readItems.mockResolvedValue([])
    itemsService.list.mockRejectedValueOnce(new ApiError('NETWORK'))
    const wrapper = await mountPanel()

    expect(wrapper.find('[role="alert"]').exists()).toBe(false)
    expect(wrapper.get('.notice').text()).toBe('Hier ist nichts offen.')
    expect(wrapper.get('.count').text()).toBe('nichts offen')

    // Back online: somebody added an item meanwhile.
    itemsService.list.mockResolvedValue([item('i1', 'Brötchen')])
    useItemsStore().reloadLoaded()
    await flushPromises()
    expect(wrapper.get('.count').text()).toBe('1 offen')
  })

  it('keeps the error for an empty list that is gone', async () => {
    storage.readItems.mockResolvedValue([])
    itemsService.list.mockRejectedValueOnce(new ApiError('LIST_NOT_FOUND', 404))
    const wrapper = await mountPanel()

    expect(wrapper.get('[role="alert"]').text()).toContain(
      'Die Artikel konnten nicht geladen werden.',
    )
    expect(wrapper.find('.count').exists()).toBe(false)
  })
})
