import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'

import { createAppI18n } from '@/i18n'
import type { ItemsService } from '@/services/api/items'
import type { Item } from '@/types/api'

import ItemForm from '../ItemForm.vue'

const itemsService = vi.hoisted(() => ({
  list: vi.fn<ItemsService['list']>(),
  listGroup: vi.fn<ItemsService['listGroup']>(),
  create: vi.fn<ItemsService['create']>(),
  update: vi.fn<ItemsService['update']>(),
  remove: vi.fn<ItemsService['remove']>(),
  removeChecked: vi.fn<ItemsService['removeChecked']>(),
}))

const serverEvents = await vi.hoisted(async () =>
  (await import('@/services/sync/__tests__/fakeServerEvents')).createFakeServerEvents(),
)
const outbox = await vi.hoisted(async () =>
  (await import('@/services/sync/__tests__/fakeOutbox')).createFakeOutbox(),
)

vi.mock('@/stores/items', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/stores/items')>()
  return {
    ...original,
    useItemsStore: original.defineItemsStore(
      itemsService,
      () => 'user-1',
      serverEvents,
      undefined,
      {
        openOutbox: outbox.open,
      },
    ),
  }
})

function item(id: string, name: string): Item {
  return {
    id,
    listId: 'l1',
    name,
    quantity: null,
    unit: null,
    note: null,
    checked: false,
    checkedBy: null,
    checkedAt: null,
    createdBy: 'user-1',
    createdAt: '2026-01-01T10:00:00Z',
    updatedBy: 'user-1',
    updatedAt: '2026-01-01T10:00:00Z',
    serverSeq: 1,
    clocks: { name: 'c', quantity: 'c', unit: 'c', note: 'c', checked: 'c' },
  }
}

function mountForm(extra: Record<string, unknown> = {}) {
  return mount(ItemForm, {
    props: {
      listId: 'l1',
      listName: 'Supermarkt',
      ...extra,
    },
    global: { plugins: [createAppI18n(['de'], null)] },
  })
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  serverEvents.clear()
  outbox.clear()
  outbox.auto(itemsService)
  itemsService.create.mockImplementation((_listId, request) =>
    Promise.resolve(item(request.id!, request.name)),
  )
})

describe('ItemForm', () => {
  it('opens by default when `open` is omitted', () => {
    const wrapper = mountForm({ initialName: 'Tomaten' })

    expect(wrapper.get('.meta').text()).toBe('Neu in Supermarkt')
    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('Tomaten')
  })

  it('emits close on cancel without saving', async () => {
    const wrapper = mountForm({ initialName: 'Tomaten' })

    await wrapper.get('.cancel').trigger('click')

    expect(wrapper.emitted('close')).toEqual([[]])
    expect(itemsService.create).not.toHaveBeenCalled()
  })

  it('emits close after saving', async () => {
    const wrapper = mountForm({ initialName: 'Brot' })

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.emitted('close')).toEqual([[]])
  })

  it.each([
    [1, false],
    [0, true],
  ])('emits remove with keyboard flag (detail %s -> %s)', (detail, fromKeyboard) => {
    const wrapper = mountForm({ item: item('i1', 'Brot'), creatorName: 'Lena' })

    wrapper.get('.remove').element.dispatchEvent(new MouseEvent('click', { detail }))

    expect(wrapper.emitted('remove')).toEqual([[fromKeyboard]])
  })

  it('stays open after adding when asked to, empty and with the focus on the name', async () => {
    const wrapper = mountForm({ initialName: 'Brot', stayAfterAdd: true })
    await wrapper.setProps({ autofocus: false })
    document.body.append(wrapper.element)

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    const name = wrapper.get('input').element as HTMLInputElement
    expect(itemsService.create).toHaveBeenCalledOnce()
    expect(wrapper.emitted('close')).toBeUndefined()
    expect(name.value).toBe('')
    expect(document.activeElement).toBe(name)
    wrapper.unmount()
  })

  it('still closes after saving an edit when asked to stay after adding', async () => {
    itemsService.update.mockResolvedValue(item('i1', 'Vollkornbrot'))
    const wrapper = mountForm({ item: item('i1', 'Brot'), stayAfterAdd: true })

    await wrapper.get('input').setValue('Vollkornbrot')
    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(wrapper.emitted('close')).toEqual([[]])
  })

  it('leaves out where the item goes and the autofocus when asked to', () => {
    const wrapper = mountForm({ hideMeta: true, autofocus: false })

    expect(wrapper.find('.meta').exists()).toBe(false)
    expect(wrapper.get('input').attributes('autofocus')).toBeUndefined()
  })

  it('prefills initialQuantity and initialUnit when creating a new item', async () => {
    const wrapper = mountForm({
      initialName: 'Milch',
      initialQuantity: 1.5,
      initialUnit: 'l',
    })

    expect((wrapper.get('input').element as HTMLInputElement).value).toBe('Milch')
    expect((wrapper.get('input[inputmode="decimal"]').element as HTMLInputElement).value).toBe(
      '1,5',
    )
    expect(wrapper.get('.unit--on').text()).toBe('l')

    await wrapper.get('form').trigger('submit')
    await flushPromises()

    expect(itemsService.create).toHaveBeenCalledWith(
      'l1',
      expect.objectContaining({
        name: 'Milch',
        quantity: 1.5,
        unit: 'l',
      }),
    )
  })
})
