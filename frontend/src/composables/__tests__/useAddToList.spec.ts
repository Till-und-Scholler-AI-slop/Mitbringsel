import { beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref, shallowRef } from 'vue'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { ApiError } from '@/services/api/client'
import { recentTargets } from '@/services/recentTargets'
import { makeGroup, makeItem, makeList, makeRecipe } from '@/test/fixtures'
import { deferred } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { AddItemsBatchRequest, Item, Recipe, RecipeIngredient } from '@/types/api'

import { useAddToList } from '../useAddToList'
import type { ListTarget } from '../useListTargets'

let fake: FakeStoresContext

const supermarket: ListTarget = {
  list: makeList({ id: 'l1', name: 'Supermarkt' }),
  group: makeGroup({ id: 'g1' }),
  open: null,
}
const drugstore: ListTarget = {
  list: makeList({ id: 'l2', name: 'Drogerie' }),
  group: makeGroup({ id: 'g1' }),
  open: null,
}

const ingredient = (name: string, overrides: Partial<RecipeIngredient> = {}): RecipeIngredient => ({
  name,
  quantity: null,
  unit: null,
  note: null,
  optional: false,
  section: null,
  step: null,
  ...overrides,
})
const flour = ingredient('Mehl', { quantity: 200, unit: 'g' })
const butter = ingredient('Butter', { quantity: 100, unit: 'g' })
const salt = ingredient('Salz')
const lasagne = (...ingredients: RecipeIngredient[]): Recipe =>
  makeRecipe({ id: 'r1', title: 'Lasagne', servings: 4, ingredients })

const flourItem = (overrides: Partial<Item> = {}) =>
  makeItem({ id: 'i1', name: 'Mehl', quantity: 500, unit: 'g', serverSeq: 1, ...overrides })

// The composable needs a component to find the i18n instance.
function setup(recipe: Recipe = lasagne(flour), to: ListTarget | null = supermarket) {
  const servings = ref(recipe.servings)
  const target = shallowRef<ListTarget | null>(to)
  let adding!: ReturnType<typeof useAddToList>
  const Probe = defineComponent({
    setup() {
      adding = useAddToList(shallowRef(recipe), servings, target)
      return () => null
    },
  })
  mount(Probe, { global: { plugins: [createAppI18n(['de'], null)] } })
  return { adding, servings, target }
}

/** The household's list as the server has it. */
function serve(...items: Item[]) {
  fake.services.items.list.mockImplementation((listId) =>
    Promise.resolve(items.filter((item) => item.listId === listId)),
  )
}

/** Someone else changes an item: the message of the live connection. */
function changedByBen(item: Item) {
  fake.events.emit({
    type: 'itemChanged',
    payload: { groupId: 'g1', actorId: 'u-ben', item: { ...item, serverSeq: 9 } },
  })
}

/** The batches in the outbox. */
function batches(): AddItemsBatchRequest[] {
  return fake.outbox
    .changes()
    .flatMap((change) => (change.kind === 'addBatch' ? [change.batch] : []))
}

const keyOf = (adding: ReturnType<typeof useAddToList>, name: string) =>
  adding.rows.value.find((row) => row.need.name === name)!.key

beforeEach(() => {
  localStorage.clear()
  fake = createFakeStores()
  serve()
})

describe('useAddToList: the list of this moment counts', () => {
  // The sheet is open, someone changes the list and the user taps in the same
  // tick: no nextTick() between the event and submit(). What goes out counts.
  async function openWith(...items: Item[]) {
    serve(...items)
    const { adding } = setup()
    await flushPromises()
    // Read once, as the sheet does: an old row would be there now.
    expect(adding.rows.value).toHaveLength(1)
    return adding
  }

  it('adds to an amount someone else just raised', async () => {
    const adding = await openWith(flourItem())
    expect(adding.rows.value[0]!.result).toMatchObject({ kind: 'update', quantity: 700 })

    changedByBen(flourItem({ quantity: 800 }))
    void adding.submit()
    expect(batches()).toMatchObject([
      { creates: [], updates: [{ itemId: 'i1', quantity: 1000, unit: 'g' }] },
    ])
  })

  it.each([
    [
      'deleted',
      () =>
        fake.events.emit({
          type: 'itemDeleted',
          payload: { groupId: 'g1', listId: 'l1', itemId: 'i1', serverSeq: 9, actorId: 'u-ben' },
        }),
    ],
    ['checked off', () => changedByBen(flourItem({ checked: true }))],
  ])('creates a new item for one that was just %s', async (_what, change) => {
    const adding = await openWith(flourItem())
    change()
    void adding.submit()
    expect(batches()).toMatchObject([
      { creates: [{ name: 'Mehl', quantity: 200, unit: 'g' }], updates: [] },
    ])
  })

  it('continues a note someone else just wrote', async () => {
    const adding = await openWith(flourItem())
    changedByBen(flourItem({ note: 'Type 405' }))
    void adding.submit()
    expect(batches()[0]!.updates[0]!.note).toEqual({
      from: 'Type 405',
      to: 'Type 405 · 200 g für Lasagne',
    })
  })

  it('raises an item someone else just added', async () => {
    const adding = await openWith()
    expect(adding.rows.value[0]!.result?.kind).toBe('create')
    changedByBen(flourItem())
    void adding.submit()
    expect(batches()).toMatchObject([{ creates: [], updates: [{ itemId: 'i1', quantity: 700 }] }])
  })

  it('adds up in the unit someone else just chose', async () => {
    const adding = await openWith(flourItem())
    changedByBen(flourItem({ quantity: 1, unit: 'kg' }))
    void adding.submit()
    expect(batches()[0]!.updates).toMatchObject([{ quantity: 1.2, unit: 'kg' }])
  })

  it('sends nothing if the list went in this moment', async () => {
    serve(flourItem())
    const { adding, target } = setup()
    await flushPromises()
    target.value = null
    expect(await adding.submit()).toBeNull()
    expect(batches()).toEqual([])
  })
})

describe('useAddToList: a list the store does not know', () => {
  it('loads the list, and adds nothing before it is there', async () => {
    const answer = deferred<Item[]>()
    fake.services.items.list.mockReturnValue(answer.promise)
    const { adding } = setup()
    expect(adding.listState.value).toBe('loading')
    expect(adding.rows.value[0]).toMatchObject({ result: null, chosen: true })
    expect(await adding.submit()).toBeNull()
    expect(batches()).toEqual([])

    answer.resolve([flourItem()])
    await flushPromises()
    expect(adding.listState.value).toBe('known')
    await adding.submit()
    expect(batches()).toMatchObject([{ updates: [{ itemId: 'i1', quantity: 700 }] }])
  })

  it('knows an empty list, so everything is new', async () => {
    const { adding } = setup()
    await flushPromises()
    expect(adding.listState.value).toBe('known')
    expect(adding.rows.value[0]!.result?.kind).toBe('create')
  })

  it('loads a list it knows again, as it may be outdated', async () => {
    serve(flourItem())
    await fake.stores.items.load('l1')
    serve(flourItem({ quantity: 800, serverSeq: 9 }))
    const { adding } = setup()
    // What it knows counts until the answer is there.
    expect(adding.rows.value[0]!.result).toMatchObject({ quantity: 700 })
    await flushPromises()
    expect(adding.rows.value[0]!.result).toMatchObject({ quantity: 1000 })
  })

  it('says when it cannot be loaded, and tries again', async () => {
    fake.services.items.list.mockRejectedValue(new ApiError('NETWORK'))
    const { adding } = setup()
    await flushPromises()
    expect(adding.listState.value).toBe('failed')
    expect(await adding.submit()).toBeNull()
    expect(batches()).toEqual([])

    serve(flourItem())
    adding.loadList()
    await flushPromises()
    expect(adding.listState.value).toBe('known')
  })

  it('takes the items stored on the device offline', async () => {
    fake.services.items.list.mockRejectedValue(new ApiError('NETWORK'))
    fake.storage.readItems.mockResolvedValue([flourItem()])
    const { adding } = setup()
    await flushPromises()
    expect(adding.listState.value).toBe('known')
    await adding.submit()
    expect(batches()).toMatchObject([{ updates: [{ quantity: 700 }] }])
  })

  it('has no list to load or add to without a target', async () => {
    const { adding } = setup(lasagne(flour), null)
    await flushPromises()
    expect(adding.listState.value).toBe('none')
    expect(fake.services.items.list).not.toHaveBeenCalled()
    expect(await adding.submit()).toBeNull()
  })
})

describe('useAddToList: one tap, one batch', () => {
  it('sends one batch for two taps, and none after it is done', async () => {
    const { adding } = setup()
    await flushPromises()
    const [first, second] = await Promise.all([adding.submit(), adding.submit()])
    expect(first).toMatchObject({ count: 1 })
    expect(second).toBeNull()
    expect(await adding.submit()).toBeNull()
    expect(batches()).toHaveLength(1)

    // The next opening.
    adding.reset()
    expect(await adding.submit()).not.toBeNull()
    expect(batches()).toHaveLength(2)
  })

  it('keeps the rows as they were tapped while it stores them', async () => {
    // Older than the clock of the batch, so the list shows the batch at once.
    const clocks = { name: '0', quantity: '0', unit: '0', note: '0', checked: '0' }
    serve(flourItem({ clocks }))
    const { adding } = setup()
    await flushPromises()
    void adding.submit()
    await nextTick()
    // Not "+200 g → 900 g": the list has the 700 g already.
    expect(adding.busy.value).toBe(true)
    expect(fake.stores.items.openItems('l1')).toMatchObject([{ quantity: 700 }])
    expect(adding.rows.value[0]!.result).toMatchObject({ quantity: 700 })
  })

  it('says when storing fails, and lets the user try again', async () => {
    const { adding } = setup()
    await flushPromises()
    const addBatch = vi
      .spyOn(fake.stores.items, 'addBatch')
      .mockRejectedValueOnce(new Error('quota'))
    expect(await adding.submit()).toBeNull()
    expect(adding.failed.value).toBe(true)
    expect(adding.busy.value).toBe(false)
    expect(recentTargets()).toEqual([])

    const again = adding.submit()
    expect(adding.failed.value).toBe(false)
    expect(await again).toMatchObject({ count: 1 })
    expect(addBatch).toHaveBeenCalledTimes(2)
  })

  it('tells what it did, and remembers the list only then', async () => {
    serve(flourItem())
    const { adding } = setup(lasagne(flour, butter, salt))
    await flushPromises()
    expect(recentTargets()).toEqual([])
    expect(await adding.submit()).toEqual({ target: supermarket, count: 2, raised: 1 })
    expect(recentTargets()).toEqual(['l1'])
  })
})

describe('useAddToList: what the user chooses', () => {
  it('sends exactly the rows that show as chosen', async () => {
    const { adding } = setup(lasagne(flour, butter, salt))
    await flushPromises()
    adding.choose(keyOf(adding, 'Butter'), false)
    adding.choose(keyOf(adding, 'Salz'), true)
    expect(adding.rows.value.filter((row) => row.chosen).map((row) => row.need.name)).toEqual([
      'Mehl',
      'Salz',
    ])
    await adding.submit()
    expect(batches()[0]!.creates.map((item) => item.name)).toEqual(['Mehl', 'Salz'])
  })

  it('selects a row whose amount is changed, and sends that amount', async () => {
    const { adding } = setup(lasagne(flour, butter))
    await flushPromises()
    const key = keyOf(adding, 'Butter')
    adding.choose(key, false)
    adding.setAmount(key, 250)
    expect(adding.rows.value[1]).toMatchObject({ chosen: true, changed: true })
    await adding.submit()
    expect(batches()[0]!.creates).toMatchObject([
      { name: 'Mehl', quantity: 200 },
      { name: 'Butter', quantity: 250, unit: 'g' },
    ])
  })

  it('takes the amount of the recipe as not changed, also for other servings then', async () => {
    const { adding, servings } = setup()
    const key = keyOf(adding, 'Mehl')
    adding.setAmount(key, 250)
    adding.setAmount(key, 200)
    expect(adding.rows.value[0]!.changed).toBe(false)
    servings.value = 8
    expect(adding.rows.value[0]!.wanted.quantity).toBe(400)
  })

  it('keeps a changed amount for other servings until it is recalculated', async () => {
    const { adding, servings } = setup(lasagne(flour, butter))
    adding.setAmount(keyOf(adding, 'Butter'), 250)
    expect(adding.staleCount.value).toBe(0)

    servings.value = 6
    expect(adding.rows.value.map((row) => row.wanted.quantity)).toEqual([300, 250])
    expect(adding.staleCount.value).toBe(1)

    // Changed for six servings now: that is no longer an old amount.
    adding.setAmount(keyOf(adding, 'Mehl'), 350)
    expect(adding.staleCount.value).toBe(1)
    adding.recalculate()
    expect(adding.rows.value.map((row) => row.wanted.quantity)).toEqual([350, 150])
    expect(adding.staleCount.value).toBe(0)
  })

  it('keeps the unit of a changed amount when the recipe goes from g to kg', async () => {
    const { adding, servings } = setup(lasagne(ingredient('Reis', { quantity: 60_000, unit: 'g' })))
    await flushPromises()
    const key = keyOf(adding, 'Reis')
    adding.setAmount(key, 500)
    servings.value = 8
    expect(adding.rows.value[0]!.need).toMatchObject({ quantity: 120, unit: 'kg' })
    // The row shows 500 g, so this is 600 g and not 600 kg.
    adding.setAmount(key, 600)
    await adding.submit()
    expect(batches()).toMatchObject([{ creates: [{ quantity: 600, unit: 'g' }] }])
  })

  it('goes back to what counted before typing, for the servings it was changed for', () => {
    const { adding, servings } = setup()
    const key = keyOf(adding, 'Mehl')
    adding.setAmount(key, 250)
    adding.choose(key, false)
    servings.value = 6
    const { chosen } = adding
    const before = chosen.value

    adding.typeAmount(key, 25, true)
    expect(adding.rows.value[0]).toMatchObject({ chosen: true, wanted: { quantity: 25 } })
    adding.typeAmount(key, 2, false)
    adding.typeAmount(key, null, false)
    expect(adding.rows.value[0]).toMatchObject({ chosen: false, wanted: { quantity: 250 } })
    expect(adding.staleCount.value).toBe(1)
    expect(chosen.value).toEqual(before)

    // Nothing to say on the button either: the selection is the same map.
    const restored = chosen.value
    adding.typeAmount(key, null, false)
    expect(chosen.value).toBe(restored)
  })

  it('goes back to the amount of the recipe, still selected', () => {
    const { adding } = setup()
    const key = keyOf(adding, 'Mehl')
    adding.choose(key, false)
    adding.setAmount(key, 250)
    adding.resetAmount(key)
    expect(adding.rows.value[0]).toMatchObject({ chosen: true, changed: false })
    expect(adding.rows.value[0]!.wanted.quantity).toBe(200)
  })

  it('selects nothing with "Alle" if anything was selected, otherwise everything', () => {
    const { adding } = setup(lasagne(flour, butter, salt))
    const chosen = () => adding.rows.value.filter((row) => row.chosen).length
    expect(chosen()).toBe(2)
    adding.toggleAll()
    expect(chosen()).toBe(0)
    adding.toggleAll()
    expect(chosen()).toBe(3)
  })

  it('keeps the selection and the amounts for another list', async () => {
    serve(flourItem({ listId: 'l2' }))
    const { adding, target } = setup(lasagne(flour, butter))
    await flushPromises()
    adding.setAmount(keyOf(adding, 'Mehl'), 250)
    adding.choose(keyOf(adding, 'Butter'), false)
    target.value = drugstore
    await flushPromises()
    expect(adding.rows.value.map((row) => row.chosen)).toEqual([true, false])
    await adding.submit()
    expect(fake.outbox.changes()).toMatchObject([
      { listId: 'l2', batch: { creates: [], updates: [{ quantity: 750 }] } },
    ])
  })

  it('starts over with reset()', () => {
    const { adding } = setup(lasagne(flour, butter))
    adding.setAmount(keyOf(adding, 'Mehl'), 250)
    adding.choose(keyOf(adding, 'Butter'), false)
    adding.reset()
    expect(adding.rows.value.every((row) => row.chosen && !row.changed)).toBe(true)
  })

  it('reads the ranges in the language of the recipe, not of the app', () => {
    const rice = ingredient('Reis', { quantity: 1, unit: 'kg', note: '1–1.250' })
    const { adding } = setup({ ...lasagne(rice), locale: 'en' })
    expect(adding.rows.value[0]!.wanted).toMatchObject({ quantity: 1.25, unit: 'kg' })
  })
})
