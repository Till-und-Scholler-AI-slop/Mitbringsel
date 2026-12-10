import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { defineComponent, ref } from 'vue'

import { createAppI18n } from '@/i18n'
import type { ItemsService } from '@/services/api/items'
import { ITEM_NAME_MAX_LENGTH, ITEM_NOTE_MAX_LENGTH, ITEM_QUANTITY_MAX } from '@/services/itemForm'
import type { Item, Unit } from '@/types/api'

import { useItemForm } from '../useItemForm'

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

function makeItem(overrides: Partial<Item> = {}): Item {
  return {
    id: 'i1',
    listId: 'l1',
    name: 'Tomaten',
    quantity: 2.5,
    unit: 'kg',
    note: 'die kleinen',
    checked: false,
    checkedBy: null,
    checkedAt: null,
    createdBy: 'user-1',
    createdAt: '2026-01-01T10:00:00Z',
    updatedBy: 'user-1',
    updatedAt: '2026-01-01T10:00:00Z',
    serverSeq: 1,
    clocks: { name: 'c', quantity: 'c', unit: 'c', note: 'c', checked: 'c' },
    ...overrides,
  }
}

function setupForm(options?: {
  open?: boolean
  initialName?: string
  initialQuantity?: number
  initialUnit?: Unit
  item?: Item
  locale?: 'de' | 'en'
}) {
  const open = ref(options?.open ?? true)
  const initialName = ref(options?.initialName)
  const initialQuantity = ref(options?.initialQuantity)
  const initialUnit = ref(options?.initialUnit)
  const item = ref(options?.item)
  let form!: ReturnType<typeof useItemForm>

  const Harness = defineComponent({
    setup() {
      form = useItemForm({
        open: () => open.value,
        listId: () => 'l1',
        initialName: () => initialName.value,
        initialQuantity: () => initialQuantity.value,
        initialUnit: () => initialUnit.value,
        item: () => item.value,
      })
      return () => null
    },
  })

  const wrapper = mount(Harness, {
    global: { plugins: [createAppI18n([options?.locale ?? 'de'], null)] },
  })

  return { form, open, initialName, initialQuantity, initialUnit, item, wrapper }
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
  serverEvents.clear()
  outbox.clear()
  outbox.auto(itemsService)
  itemsService.create.mockImplementation((_listId, req) =>
    Promise.resolve(
      makeItem({
        id: req.id!,
        name: req.name,
        quantity: req.quantity,
        unit: req.unit,
        note: req.note,
      }),
    ),
  )
  itemsService.update.mockImplementation((_id, change) =>
    Promise.resolve(makeItem(change as Partial<Item>)),
  )
})

describe('useItemForm', () => {
  it('initializes defaults for a new item and resets on reopen', async () => {
    const { form, open, initialName } = setupForm({ initialName: 'Brot' })

    expect(form.name.value).toBe('Brot')
    expect(form.quantity.value).toBe('')
    expect(form.unit.value).toBe('piece')
    expect(form.note.value).toBe('')

    form.quantity.value = '3'
    form.note.value = 'frisch'
    open.value = false
    await flushPromises()

    initialName.value = 'Milch'
    open.value = true
    await flushPromises()

    expect(form.name.value).toBe('Milch')
    expect(form.quantity.value).toBe('')
    expect(form.note.value).toBe('')
  })

  it('formats an edited item for the active locale', () => {
    const { form } = setupForm({ item: makeItem() })

    expect(form.name.value).toBe('Tomaten')
    expect(form.quantity.value).toBe('2,5')
    expect(form.unit.value).toBe('kg')
    expect(form.note.value).toBe('die kleinen')
  })

  it('validates empty name on submit and length/number errors immediately', async () => {
    const { form } = setupForm({ initialName: '' })

    expect(form.nameError.value).toBeNull()
    expect(await form.submit()).toBe(false)
    expect(form.nameError.value).toBe('Bitte gib einen Namen ein.')
    expect(itemsService.create).not.toHaveBeenCalled()

    form.name.value = 'a'.repeat(ITEM_NAME_MAX_LENGTH + 1)
    expect(form.nameError.value).not.toBeNull()

    form.name.value = 'Brot'
    form.quantity.value = 'abc'
    expect(form.quantityError.value).toBe('Bitte gib eine Zahl ein, z. B. 2 oder 2,5.')

    form.quantity.value = String(ITEM_QUANTITY_MAX + 1)
    expect(form.quantityError.value).not.toBeNull()

    form.quantity.value = ''
    form.note.value = 'a'.repeat(ITEM_NOTE_MAX_LENGTH + 1)
    expect(form.noteError.value).not.toBeNull()
  })

  it('sends only changed fields on edit, clears unit with quantity, and skips no-op saves', async () => {
    const { form, item } = setupForm({ item: makeItem() })

    expect(await form.submit()).toBe(true)
    expect(itemsService.update).not.toHaveBeenCalled()

    // External update while open does not overwrite form fields or diff baseline.
    item.value = makeItem({ note: 'von Ben', serverSeq: 2 })
    form.name.value = '  Cherrytomaten  '
    form.note.value = '   '

    expect(await form.submit()).toBe(true)
    expect(itemsService.update).toHaveBeenCalledWith(
      'i1',
      expect.objectContaining({
        name: 'Cherrytomaten',
        note: null,
        clock: expect.any(String),
      }),
    )

    itemsService.update.mockClear()
    const cleared = setupForm({ item: makeItem() }).form
    cleared.quantity.value = ''
    expect(await cleared.submit()).toBe(true)
    expect(itemsService.update).toHaveBeenCalledWith(
      'i1',
      expect.objectContaining({
        quantity: null,
        unit: null,
        clock: expect.any(String),
      }),
    )
  })

  it('gives the changed fields of an edit without saving them', async () => {
    const { form } = setupForm({ item: makeItem() })

    expect(form.editChanges()).toEqual({})

    form.name.value = ' Cherrytomaten '
    form.quantity.value = ''
    expect(form.editChanges()).toEqual({ name: 'Cherrytomaten', quantity: null, unit: null })

    await flushPromises()
    expect(outbox.changes()).toEqual([])
    expect(itemsService.update).not.toHaveBeenCalled()
  })

  it('gives no changes while a save is running', async () => {
    const { form } = setupForm({ item: makeItem() })
    form.name.value = 'Cherrytomaten'

    const saving = form.submit()
    expect(form.editChanges()).toBeNull()
    await saving
  })

  it('gives no changes and shows the errors when the edit is invalid', () => {
    const { form } = setupForm({ item: makeItem() })

    form.name.value = ''
    expect(form.nameError.value).toBeNull()
    expect(form.editChanges()).toBeNull()
    expect(form.nameError.value).toBe('Bitte gib einen Namen ein.')

    form.name.value = 'Tomaten'
    form.quantity.value = 'abc'
    expect(form.editChanges()).toBeNull()
  })

  it('is dirty only while the fields differ from the opening', () => {
    const { form } = setupForm({ item: makeItem() })
    expect(form.dirty.value).toBe(false)

    form.name.value = 'Cherrytomaten'
    expect(form.dirty.value).toBe(true)

    // Typing it back is no change, and spaces around do not count.
    form.name.value = ' Tomaten '
    expect(form.dirty.value).toBe(false)
  })

  it('prefills initialQuantity and initialUnit in the active locale', () => {
    const { form } = setupForm({
      initialName: 'Milk',
      initialQuantity: 1.5,
      initialUnit: 'l',
      locale: 'en',
    })

    expect(form.name.value).toBe('Milk')
    expect(form.quantity.value).toBe('1.5')
    expect(form.unit.value).toBe('l')
  })

  it('keeps unit null when initialQuantity has no initialUnit', async () => {
    const { form } = setupForm({
      initialName: 'Äpfel',
      initialQuantity: 7,
    })

    expect(form.quantity.value).toBe('7')
    expect(form.unit.value).toBeNull()

    await form.submit()
    await flushPromises()

    expect(itemsService.create).toHaveBeenCalledWith(
      'l1',
      expect.objectContaining({ name: 'Äpfel', quantity: 7, unit: null }),
    )
  })
})
