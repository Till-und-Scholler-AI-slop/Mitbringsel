import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

import { provideItemFormControl } from '@/composables/useItemFormControl'
import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { useItemsStore } from '@/stores/items'
import { makeItem, makeList } from '@/test/fixtures'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Item } from '@/types/api'

import ListItems from '../ListItems.vue'

// A list of which the store has only some items (issue #509): loading it failed
// or is on its way and nothing was stored, but an event or an own new item is
// there. It must not look like the whole list.

const LIST = makeList({ id: 'l1' })
const OFFLINE = new ApiError('NETWORK')
const GONE = new ApiError('LIST_NOT_FOUND', 404)
const LOAD_FAILED = 'Die Artikel konnten nicht geladen werden.'
const LOADING = 'Artikel werden geladen …'
const EMPTY = 'Noch nichts auf der Liste'

let fake: FakeStoresContext

function item(id: string, name: string, overrides: Partial<Item> = {}): Item {
  return makeItem({ id, listId: 'l1', name, ...overrides })
}

function mountList() {
  const grouped = ref(false)
  const View = defineComponent({
    setup() {
      provideItemFormControl(
        () => LIST,
        () => false,
      )
      return () =>
        h(ListItems, {
          list: LIST,
          members: [],
          grouped: grouped.value,
          'onUpdate:grouped': (value: boolean) => (grouped.value = value),
        })
    },
  })
  return mount(View, {
    attachTo: document.body,
    global: { plugins: [createAppI18n(['de'], null)], stubs: { QuickAddBar: true } },
  })
}
type Wrapper = ReturnType<typeof mountList>

/** Someone else adds an item. */
async function addedElsewhere(added: Item) {
  fake.events.emit({
    type: 'itemChanged',
    payload: { groupId: 'g1', actorId: 'u2', item: added },
  })
  await flushPromises()
}

const names = (wrapper: Wrapper) => wrapper.findAll('li .name').map((n) => n.text())
const alertOf = (wrapper: Wrapper) => wrapper.find('[role="alert"]')

beforeEach(() => {
  document.body.innerHTML = ''
  fake = createFakeStores()
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  )
})

describe('ListItems: a list that is known only in part', () => {
  it('keeps the error above an own new item', async () => {
    fake.services.items.list.mockRejectedValue(OFFLINE)
    const store = useItemsStore()
    await store.load('l1')
    const wrapper = mountList()
    const box = alertOf(wrapper).element

    await store.create('l1', { name: 'Milch' })
    await flushPromises()

    expect(names(wrapper)).toEqual(['Milch'])
    // The very same box: a screen reader does not read it out again.
    expect(alertOf(wrapper).element).toBe(box)
    expect(box.textContent).toContain(LOAD_FAILED)
    const row = wrapper.get('li').element
    expect(box.compareDocumentPosition(row)).toBe(Node.DOCUMENT_POSITION_FOLLOWING)
  })

  it('keeps the error above an item that arrived by an event, open or done', async () => {
    fake.services.items.list.mockRejectedValue(OFFLINE)
    await useItemsStore().load('l1')
    const wrapper = mountList()

    await addedElsewhere(item('i1', 'Salz', { checked: true, checkedBy: 'u2' }))
    expect(alertOf(wrapper).text()).toContain(LOAD_FAILED)
    expect(wrapper.text()).toContain('Erledigt')

    await addedElsewhere(item('i2', 'Mehl'))
    expect(alertOf(wrapper).text()).toContain(LOAD_FAILED)
    expect(names(wrapper)).toContain('Mehl')
  })

  it('checks off an own new item under the error', async () => {
    fake.services.items.list.mockRejectedValue(OFFLINE)
    const store = useItemsStore()
    await store.load('l1')
    await store.create('l1', { name: 'Milch' })
    const wrapper = mountList()

    await wrapper.get('li button.toggle').trigger('click')
    await flushPromises()

    expect(store.checkedItems('l1').map((i) => i.name)).toEqual(['Milch'])
    expect(alertOf(wrapper).exists()).toBe(true)
  })

  it('loads again with the button; the error goes and the own item stays', async () => {
    fake.services.items.list.mockRejectedValueOnce(OFFLINE)
    const store = useItemsStore()
    await store.load('l1')
    await store.create('l1', { name: 'Milch' })
    const wrapper = mountList()

    let answer!: (items: Item[]) => void
    fake.services.items.list.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)))
    await alertOf(wrapper).get('button').trigger('click')
    expect(alertOf(wrapper).exists()).toBe(false)
    expect(wrapper.text()).toContain(LOADING)
    expect(names(wrapper)).toEqual(['Milch'])

    answer([item('i1', 'Mehl', { sortKey: 'a0' })])
    await flushPromises()
    expect(wrapper.text()).not.toContain(LOADING)
    expect(alertOf(wrapper).exists()).toBe(false)
    expect(names(wrapper).sort()).toEqual(['Mehl', 'Milch'])
  })

  it('says it is loading above the items that are there already', async () => {
    fake.services.items.list.mockReturnValue(new Promise(() => undefined))
    void useItemsStore().load('l1')
    const wrapper = mountList()

    await addedElsewhere(item('i1', 'Mehl'))

    expect(wrapper.text()).toContain(LOADING)
    expect(names(wrapper)).toEqual(['Mehl'])
  })
})

describe('ListItems: a list the store knows', () => {
  it.each([
    { name: 'while it loads again', answer: () => new Promise<Item[]>(() => undefined) },
    { name: 'when loading fails', answer: () => Promise.reject(OFFLINE) },
  ])('shows the stored items without any notice $name', async ({ answer }) => {
    fake.storage.readItems.mockResolvedValue([item('i1', 'Mehl')])
    fake.services.items.list.mockImplementation(answer)
    void useItemsStore().load('l1')
    await flushPromises()
    const wrapper = mountList()

    expect(names(wrapper)).toEqual(['Mehl'])
    expect(alertOf(wrapper).exists()).toBe(false)
    expect(wrapper.text()).not.toContain(LOADING)
  })

  it('shows no notice when a loaded list cannot be loaded again', async () => {
    fake.services.items.list.mockResolvedValueOnce([item('i1', 'Mehl')])
    const store = useItemsStore()
    await store.load('l1')
    fake.services.items.list.mockRejectedValueOnce(OFFLINE)
    await store.load('l1')
    const wrapper = mountList()

    expect(names(wrapper)).toEqual(['Mehl'])
    expect(alertOf(wrapper).exists()).toBe(false)
  })

  it('says that a loaded list is empty', async () => {
    fake.services.items.list.mockResolvedValue([])
    await useItemsStore().load('l1')
    const wrapper = mountList()

    expect(wrapper.text()).toContain(EMPTY)
    expect(alertOf(wrapper).exists()).toBe(false)
  })

  it('says it is loading while a list stored as empty loads', async () => {
    fake.storage.readItems.mockResolvedValue([])
    fake.services.items.list.mockReturnValue(new Promise(() => undefined))
    const store = useItemsStore()
    void store.load('l1')
    await flushPromises()
    const wrapper = mountList()

    expect(store.knows('l1')).toBe(true)
    expect(wrapper.text()).toContain(LOADING)
    expect(wrapper.text()).not.toContain(EMPTY)
  })

  it('says that a list stored as empty is empty when loading fails (#596)', async () => {
    fake.storage.readItems.mockResolvedValue([])
    fake.services.items.list.mockRejectedValueOnce(OFFLINE)
    const store = useItemsStore()
    await store.load('l1')
    const wrapper = mountList()

    expect(wrapper.text()).toContain(EMPTY)
    expect(alertOf(wrapper).exists()).toBe(false)

    // Back online: somebody added an item meanwhile.
    fake.services.items.list.mockResolvedValueOnce([item('i1', 'Mehl')])
    store.reloadLoaded()
    await flushPromises()
    expect(names(wrapper)).toEqual(['Mehl'])
    expect(wrapper.text()).not.toContain(EMPTY)
  })

  it('says that the list is empty when its last item is deleted offline (#596)', async () => {
    fake.storage.readItems.mockResolvedValue([item('i1', 'Mehl')])
    fake.services.items.list.mockRejectedValue(OFFLINE)
    const store = useItemsStore()
    await store.load('l1')
    const wrapper = mountList()

    const removal = store.startRemovingItem('i1')
    await flushPromises()
    expect(wrapper.text()).toContain(EMPTY)
    expect(alertOf(wrapper).exists()).toBe(false)

    removal!.undo()
    await flushPromises()
    expect(names(wrapper)).toEqual(['Mehl'])
    expect(wrapper.text()).not.toContain(EMPTY)
  })

  it('keeps the error for an empty list that is gone', async () => {
    fake.storage.readItems.mockResolvedValue([])
    fake.services.items.list.mockRejectedValue(GONE)
    await useItemsStore().load('l1')
    const wrapper = mountList()

    expect(alertOf(wrapper).text()).toContain(LOAD_FAILED)
    expect(wrapper.text()).not.toContain(EMPTY)
  })
})
