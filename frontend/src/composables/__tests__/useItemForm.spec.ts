import { beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, ref } from 'vue'

import { createAppI18n } from '@/i18n'
import { ITEM_NAME_MAX_LENGTH, ITEM_NOTE_MAX_LENGTH, ITEM_QUANTITY_MAX } from '@/services/itemForm'
import type { FakeOutbox } from '@/services/sync/__tests__/fakeOutbox'
import { useItemsStore } from '@/stores/items'
import { makeItem as makeBaseItem } from '@/test/fixtures'
import { createFakeStores, type FakeServices } from '@/test/stores'
import type { Item, Unit } from '@/types/api'

import { useItemForm } from '../useItemForm'

let itemsService: FakeServices['items']
let outbox: FakeOutbox

function makeItem(overrides: Partial<Item> = {}): Item {
  return makeBaseItem({
    name: 'Tomaten',
    quantity: 2.5,
    unit: 'kg',
    note: 'die kleinen',
    createdBy: 'user-1',
    updatedBy: 'user-1',
    ...overrides,
  })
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
        groupId: () => 'g1',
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
  vi.clearAllMocks()
  const fake = createFakeStores({ userId: 'user-1', autoOutbox: true })
  itemsService = fake.services.items
  outbox = fake.outbox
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

  describe('with a picked category', () => {
    beforeEach(() => {
      // Without the automatic answers, the outbox shows what goes out.
      const fake = createFakeStores({ userId: 'user-1' })
      outbox = fake.outbox
    })

    const sent = () =>
      outbox.changes().map((c) => {
        if (c.kind === 'setCategory') return [c.groupId, c.request.name, c.request.category]
        return c.kind
      })

    it('is dirty until the choice is taken back', () => {
      const { form } = setupForm({ item: makeItem() })

      form.category.value = 'pantry'
      expect(form.dirty.value).toBe(true)

      // Nothing is assigned, so "automatic" is what it was.
      form.category.value = null
      expect(form.dirty.value).toBe(false)
    })

    it('saves only the category when nothing else changed', async () => {
      const { form } = setupForm({ item: makeItem() })
      form.category.value = 'pantry'

      expect(await form.submit()).toBe(true)

      expect(sent()).toEqual([['g1', 'Tomaten', 'pantry']])
    })

    it('sends no category when nobody picked one', async () => {
      const { form } = setupForm({ item: makeItem() })
      form.name.value = 'Cherrytomaten'

      await form.submit()

      expect(sent()).toEqual(['update'])
    })

    it('counts for the name at the time of saving', async () => {
      const { form } = setupForm({ item: makeItem() })
      form.category.value = 'pantry'
      form.name.value = ' Dosentomaten '
      expect(form.changedCategory.value).toEqual({ name: 'Dosentomaten', category: 'pantry' })

      await form.submit()

      expect(sent()).toEqual(['update', ['g1', 'Dosentomaten', 'pantry']])
    })

    it('counts for the new name when someone else renamed the item meanwhile', async () => {
      const { form, item } = setupForm({ item: makeItem() })
      item.value = makeItem({ name: 'Dosentomaten' })
      form.category.value = 'pantry'
      // For the field and for a move.
      expect(form.nameAfterSaving.value).toBe('Dosentomaten')
      expect(form.changedCategory.value).toEqual({ name: 'Dosentomaten', category: 'pantry' })

      await form.submit()

      expect(sent()).toEqual([['g1', 'Dosentomaten', 'pantry']])
    })

    it('counts for the typed name when both renamed the item', async () => {
      const { form, item } = setupForm({ item: makeItem() })
      form.category.value = 'pantry'
      form.name.value = 'Passierte Tomaten'
      item.value = makeItem({ name: 'Dosentomaten' })

      await form.submit()

      expect(sent()).toEqual(['update', ['g1', 'Passierte Tomaten', 'pantry']])
    })

    it('starts the item and the category in the same moment', () => {
      const { form } = setupForm({ item: makeItem() })
      form.category.value = 'pantry'
      form.name.value = 'Dosentomaten'

      void form.submit()

      // Before anything was awaited.
      expect(useItemsStore().pendingCategoryOf('g1', 'Dosentomaten')?.category).toBe('pantry')
      expect(outbox.changes().map((c) => c.kind)).toEqual(['update', 'setCategory'])
    })

    it('is empty again for the next new item and after opening again', async () => {
      const { form, open } = setupForm({ initialName: 'Muffinförmchen' })
      form.category.value = 'household'
      await form.submit()
      expect(sent()).toEqual(['create', ['g1', 'Muffinförmchen', 'household']])

      const resets = form.resets.value
      form.clear()
      expect(form.category.value).toBeUndefined()
      expect(form.resets.value).toBeGreaterThan(resets)

      form.category.value = 'pantry'
      open.value = false
      await flushPromises()
      open.value = true
      await flushPromises()
      expect(form.category.value).toBeUndefined()
    })

    it('does not save an invalid form', async () => {
      const { form } = setupForm({ item: makeItem() })
      form.category.value = 'pantry'
      form.name.value = ''

      expect(await form.submit()).toBe(false)
      expect(sent()).toEqual([])
    })
  })
})
