import { describe, expect, it } from 'vitest'

import type { OutboxChange } from '../outbox'
import {
  applyPending,
  foldCategories,
  foldPending,
  type PendingItem,
  type QueuedChange,
  type ServerItems,
} from '../pending'

import type { ItemCategory } from '@/services/itemCategory/categories'
import { compareOrder } from '@/services/sortOrder'
import { makeItem } from '@/test/fixtures'
import type { Item } from '@/types/api'

const ME = '11111111-1111-7111-8111-111111111111'
const OTHER = '22222222-2222-7222-8222-222222222222'
const LIST = '33333333-3333-7333-8333-333333333333'
const ID = '44444444-4444-7444-8444-444444444444'

// 2026-03-01T10:00:00Z and a minute later.
const t0 = Date.UTC(2026, 2, 1, 10)
const t1 = t0 + 60 * 1000

const CLOCK = '0000019a2b3c4d5e-0000-3f2a9c'

const create: OutboxChange = {
  kind: 'create',
  listId: LIST,
  item: { id: ID, name: 'Milk', quantity: 2, unit: 'l', clock: CLOCK },
}

function update(change: Extract<OutboxChange, { kind: 'update' }>['change']): OutboxChange {
  return { kind: 'update', itemId: ID, change }
}

function queued(change: OutboxChange, queuedAt = t0): QueuedChange {
  return { change, queuedAt }
}

function serverItem(overrides: Partial<Item> = {}): Item {
  const clock = '0000019a00000000-0000-aaaaaa'
  return makeItem({
    id: ID,
    listId: LIST,
    name: 'Oat milk',
    quantity: 1,
    unit: 'piece',
    note: 'organic',
    createdBy: OTHER,
    createdAt: '2026-02-01T08:00:00Z',
    updatedBy: OTHER,
    updatedAt: '2026-02-01T08:00:00Z',
    serverSeq: 7,
    clocks: { name: clock, quantity: clock, unit: clock, note: clock, checked: clock },
    ...overrides,
  })
}

// The state of the server: these items, and tombstones for these IDs.
function serverWith(items: Item[] = [], tombstones: string[] = []): ServerItems {
  return {
    get: (itemId) => items.find((item) => item.id === itemId),
    isTombstoned: (itemId) => tombstones.includes(itemId),
  }
}

// Only a batch looks at the server, so the other tests leave it empty.
function fold(changes: QueuedChange[], userId: string | null, server = serverWith()) {
  return foldPending(changes, userId, server)
}

// The pending item of the changes, as a store would look it up.
function pendingOf(...changes: QueuedChange[]): PendingItem {
  const pending = fold(changes, ME).get(ID)
  if (!pending) throw new Error('no pending item')
  return pending
}

describe('create', () => {
  it('shows a synthesized item made by me, created when it was queued', () => {
    const item = applyPending(undefined, pendingOf(queued(create, t0)))
    expect(item).toEqual({
      id: ID,
      listId: LIST,
      name: 'Milk',
      quantity: 2,
      unit: 'l',
      note: null,
      checked: false,
      checkedBy: null,
      checkedAt: null,
      createdBy: ME,
      createdAt: '2026-03-01T10:00:00.000Z',
      updatedBy: ME,
      updatedAt: '2026-03-01T10:00:00.000Z',
      serverSeq: 0,
      sortKey: '',
      clocks: {
        name: CLOCK,
        quantity: CLOCK,
        unit: CLOCK,
        note: CLOCK,
        checked: CLOCK,
        sortKey: CLOCK,
      },
    })
  })

  it('keeps the key a create sends', () => {
    const keyed: OutboxChange = { ...create, item: { ...create.item, sortKey: 'a3' } }
    expect(applyPending(undefined, pendingOf(queued(keyed)))?.sortKey).toBe('a3')
  })

  it('sorts a create without a key after every keyed item', () => {
    const placeholder = applyPending(undefined, pendingOf(queued(create)))!
    const keyed = [serverItem({ id: 'b', sortKey: 'z0' }), serverItem({ id: 'a', sortKey: 'Zz' })]
    const order = [placeholder, ...keyed].sort(compareOrder).map((item) => item.id)
    expect(order).toEqual(['a', 'b', ID])
  })

  it('does not count if the server knows the item', () => {
    const server = serverItem()
    expect(applyPending(server, pendingOf(queued(create)))).toEqual(server)
  })

  it('does not count if the item has a tombstone', () => {
    expect(applyPending(undefined, pendingOf(queued(create)), { tombstoned: true })).toBeNull()
  })

  it('has a user that is not signed in as creator null', () => {
    const pending = fold([queued(create)], null).get(ID)!
    const item = applyPending(undefined, pending)
    expect(item?.createdBy).toBeNull()
    expect(item?.updatedBy).toBeNull()
  })
})

describe('update', () => {
  it('overrides only the fields that were sent', () => {
    const server = serverItem()
    const item = applyPending(server, pendingOf(queued(update({ name: 'Bread', note: null }))))
    expect(item).toEqual({ ...server, name: 'Bread', note: null })
  })

  it('lets a later change win per field', () => {
    const item = applyPending(
      serverItem(),
      pendingOf(
        queued(update({ name: 'Bread', quantity: 3 }), t0),
        queued(update({ name: 'Rolls' }), t1),
      ),
    )
    expect(item).toMatchObject({ name: 'Rolls', quantity: 3 })
  })

  it('moves the item to the list of a listId, and a later move wins', () => {
    const other = '55555555-5555-7555-8555-555555555555'
    const third = '66666666-6666-7666-8666-666666666666'
    const pending = pendingOf(
      queued(update({ listId: other, note: null }), t0),
      queued(update({ listId: third }), t1),
    )
    expect(pending.fields).toEqual({ listId: third, note: null })
    expect(applyPending(serverItem(), pending)).toMatchObject({ listId: third, note: null })
  })

  it('shows a new sortKey, and a later reorder wins', () => {
    const pending = pendingOf(
      queued(update({ sortKey: 'Zz', clock: CLOCK }), t0),
      queued(update({ sortKey: 'a0V', clock: CLOCK }), t1),
    )
    expect(pending.fields).toEqual({ sortKey: 'a0V' })
    expect(applyPending(serverItem({ sortKey: 'a1' }), pending)).toMatchObject({ sortKey: 'a0V' })
  })

  it('does not show the clock of the change', () => {
    const server = serverItem()
    const item = applyPending(server, pendingOf(queued(update({ name: 'Bread', clock: CLOCK }))))
    expect(item).toEqual({ ...server, name: 'Bread' })
  })

  it('sets who checked and when on a check', () => {
    const item = applyPending(serverItem(), pendingOf(queued(update({ checked: true }), t1)))
    expect(item).toMatchObject({
      checked: true,
      checkedBy: ME,
      checkedAt: '2026-03-01T10:01:00.000Z',
    })
  })

  it('clears who checked and when on an uncheck', () => {
    const server = serverItem({
      checked: true,
      checkedBy: OTHER,
      checkedAt: '2026-02-02T09:00:00Z',
    })
    const item = applyPending(server, pendingOf(queued(update({ checked: false }))))
    expect(item).toMatchObject({ checked: false, checkedBy: null, checkedAt: null })
  })

  it('keeps the check when another field changes later', () => {
    const item = applyPending(
      serverItem(),
      pendingOf(queued(update({ checked: true }), t0), queued(update({ name: 'Bread' }), t1)),
    )
    expect(item).toMatchObject({ name: 'Bread', checked: true, checkedBy: ME })
  })

  it('shows nothing without a base', () => {
    expect(applyPending(undefined, pendingOf(queued(update({ name: 'Bread' }))))).toBeNull()
  })

  it('lies on top of a created item', () => {
    const item = applyPending(
      undefined,
      pendingOf(queued(create, t0), queued(update({ name: 'Bread', checked: true }), t1)),
    )
    expect(item).toMatchObject({
      name: 'Bread',
      quantity: 2,
      checked: true,
      checkedBy: ME,
      createdAt: '2026-03-01T10:00:00.000Z',
    })
  })

  it('does not change the item of a tombstone', () => {
    const pending = pendingOf(queued(update({ name: 'Bread' })))
    expect(applyPending(undefined, pending, { tombstoned: true })).toBeNull()
  })
})

describe('remove', () => {
  it('hides the item of the server', () => {
    const pending = pendingOf(queued({ kind: 'remove', itemId: ID }))
    expect(applyPending(serverItem(), pending)).toBeNull()
  })

  it('hides a created item', () => {
    const pending = pendingOf(queued(create), queued({ kind: 'remove', itemId: ID }))
    expect(applyPending(undefined, pending)).toBeNull()
  })
})

describe('removeChecked', () => {
  const removeChecked = (...itemIds: string[]): OutboxChange => ({
    kind: 'removeChecked',
    listId: LIST,
    itemIds,
  })

  it('hides checked items named in the change', () => {
    const pending = pendingOf(queued(removeChecked(ID)))
    expect(applyPending(serverItem({ checked: true }), pending)).toBeNull()
  })

  it('shows an item that a later pending update unchecks', () => {
    const pending = pendingOf(queued(removeChecked(ID), t0), queued(update({ checked: false }), t1))
    expect(applyPending(serverItem({ checked: true }), pending)).toMatchObject({
      id: ID,
      checked: false,
    })
  })

  it('shows an item that the server unchecked meanwhile', () => {
    const pending = pendingOf(queued(removeChecked(ID)))
    expect(applyPending(serverItem({ checked: false }), pending)).toEqual(
      serverItem({ checked: false }),
    )
  })

  it('leaves items not named in the change alone', () => {
    const other = '55555555-5555-7555-8555-555555555555'
    const folded = fold([queued(removeChecked(other))], ME)
    expect(folded.has(ID)).toBe(false)
    expect(folded.get(other)?.removedIfChecked).toBe(true)
  })

  it('hides an item checked only by a pending update', () => {
    const pending = pendingOf(queued(update({ checked: true }), t0), queued(removeChecked(ID), t1))
    expect(applyPending(serverItem({ checked: false }), pending)).toBeNull()
  })

  it('hides an item shown only by a pending create and checked by a pending update', () => {
    const pending = pendingOf(
      queued(create, t0),
      queued(update({ checked: true }), t0),
      queued(removeChecked(ID), t1),
    )
    expect(applyPending(undefined, pending)).toBeNull()
  })

  it('gives the same result when folded twice', () => {
    const changes = [queued(removeChecked(ID), t0)]
    expect(fold([...changes, ...changes], ME)).toEqual(fold(changes, ME))
  })
})

describe('foldPending', () => {
  it('keeps the items apart', () => {
    const other = '55555555-5555-7555-8555-555555555555'
    const folded = fold(
      [queued(update({ name: 'Bread' })), queued({ kind: 'remove', itemId: other })],
      ME,
    )
    expect(folded.get(ID)).toEqual({
      created: null,
      fields: { name: 'Bread' },
      removed: false,
      removedIfChecked: false,
    })
    expect(folded.get(other)).toEqual({
      created: null,
      fields: {},
      removed: true,
      removedIfChecked: false,
    })
  })

  it('gives the same result for the same changes twice', () => {
    const changes = [
      queued(create, t0),
      queued(update({ name: 'Bread', checked: true }), t1),
      queued({ kind: 'remove', itemId: ID }, t1),
      queued({ kind: 'removeChecked', listId: LIST, itemIds: [ID] }, t1),
    ]
    expect(fold([...changes, ...changes], ME)).toEqual(fold(changes, ME))
  })

  it('takes a create once, the first one', () => {
    const again: OutboxChange = {
      ...create,
      item: { ...(create as Extract<OutboxChange, { kind: 'create' }>).item, name: 'Cheese' },
    }
    const pending = pendingOf(queued(create, t0), queued(again, t1))
    expect(pending.created).toMatchObject({ name: 'Milk', createdAt: '2026-03-01T10:00:00.000Z' })
  })
})

describe('applyPending', () => {
  it('does not change the item of the server', () => {
    const server = serverItem()
    const copy = structuredClone(server)
    const item = applyPending(server, pendingOf(queued(update({ name: 'Bread', checked: true }))))
    expect(item).not.toBe(server)
    expect(server).toEqual(copy)
  })

  it('returns a new object also without pending fields', () => {
    const server = serverItem()
    const item = applyPending(server, {
      created: null,
      fields: {},
      removed: false,
      removedIfChecked: false,
    })
    expect(item).toEqual(server)
    expect(item).not.toBe(server)
  })
})

describe('addBatch', () => {
  const RECIPE = '77777777-7777-7777-8777-777777777777'
  const OTHER_LIST = '55555555-5555-7555-8555-555555555555'
  const EGGS = '88888888-8888-7888-8888-888888888801'
  const FALLBACK = '88888888-8888-7888-8888-888888888802'
  // The server stored flour (ID) before the batch; LATER is after it.
  const BATCH_CLOCK = CLOCK
  const LATER = '0000019a2b3c4d5f-0000-aaaaaa'
  const SHARE = '200 g für Lasagne'

  type Batch = Extract<OutboxChange, { kind: 'addBatch' }>['batch']

  function addBatch(overrides: Partial<Batch> = {}): OutboxChange {
    return {
      kind: 'addBatch',
      listId: LIST,
      recipeTitle: 'Lasagne',
      batch: {
        recipeId: RECIPE,
        clock: BATCH_CLOCK,
        creates: [],
        updates: [
          {
            itemId: ID,
            quantity: 700,
            unit: 'g',
            note: { from: null, to: SHARE },
            fallback: { id: FALLBACK, name: 'Mehl', quantity: 200, unit: 'g', sortKey: 'a5' },
          },
        ],
        ...overrides,
      },
    }
  }

  const flour = (overrides: Partial<Item> = {}) =>
    serverItem({ name: 'Mehl', quantity: 500, unit: 'g', note: null, ...overrides })

  // What the store would show: every item of the server and every pending one,
  // without those that show nothing.
  function shown(changes: OutboxChange[], items: Item[], tombstones: string[] = []): Item[] {
    const pending = fold(
      changes.map((change, i) => queued(change, t0 + i)),
      ME,
      serverWith(items, tombstones),
    )
    const ids = new Set([...items.map((item) => item.id), ...pending.keys()])
    return [...ids].flatMap((id) => {
      const server = items.find((item) => item.id === id)
      const change = pending.get(id)
      if (!change) return server ? [server] : []
      return applyPending(server, change, { tombstoned: tombstones.includes(id) }) ?? []
    })
  }
  const amounts = (items: Item[]) =>
    items.map((i) => `${i.id === ID ? 'item' : 'new'} ${i.quantity}`)

  const RAISED = ['item 700']

  it('raises an open item, amount and note, and keeps the rest', () => {
    const server = flour()
    expect(shown([addBatch()], [server])).toEqual([
      { ...server, quantity: 700, unit: 'g', note: SHARE },
    ])
  })

  it('shows new items with the recipe they come from, as the server will answer', () => {
    const batch = addBatch({
      creates: [{ id: EGGS, name: 'Eier', quantity: 3, sortKey: 'a4' }],
      updates: [],
    })
    const [eggs] = shown([batch], [])
    expect(eggs).toMatchObject({
      id: EGGS,
      listId: LIST,
      name: 'Eier',
      quantity: 3,
      unit: null,
      note: null,
      recipeId: RECIPE,
      sortKey: 'a4',
      checked: false,
      createdBy: ME,
    })
    expect(new Set(Object.values(eggs!.clocks))).toEqual(new Set([BATCH_CLOCK]))
  })

  it('shows 100 ingredients in the order of the recipe, also without keys', () => {
    const ids = Array.from({ length: 100 }, (_, i) => `id-${String(i).padStart(3, '0')}`)
    const batch = addBatch({ creates: ids.map((id) => ({ id, name: id })), updates: [] })
    const items = shown([batch], [flour()]).sort(compareOrder)
    expect(items.map((item) => item.id)).toEqual([ID, ...ids])
  })

  it('sets a missing unit to none, together with the amount', () => {
    const [raise] = (addBatch() as Extract<OutboxChange, { kind: 'addBatch' }>).batch.updates
    const counted = { ...raise!, quantity: 7, unit: undefined }
    const [item] = shown([addBatch({ updates: [counted] })], [flour()])
    expect(item).toMatchObject({ quantity: 7, unit: null })
  })

  describe('shows the fallback if the item was not open on the list before', () => {
    const FELL_BACK = { id: FALLBACK, name: 'Mehl', quantity: 200, unit: 'g', recipeId: RECIPE }

    it.each<[string, Item[], string[]]>([
      ['checked', [flour({ checked: true })], []],
      ['deleted', [], [ID]],
      ['moved', [flour({ listId: OTHER_LIST })], []],
      ['unknown', [], []],
    ])('%s on the server', (_, items, tombstones) => {
      const result = shown([addBatch()], items, tombstones)
      expect(result.filter((item) => item.id === ID)).toEqual(items)
      expect(result.filter((item) => item.id !== ID)).toEqual([expect.objectContaining(FELL_BACK)])
    })

    it.each<[string, OutboxChange, string[]]>([
      ['checked', update({ checked: true }), ['item 500', 'new 200']],
      ['deleted', { kind: 'remove', itemId: ID }, ['new 200']],
      ['moved', update({ listId: OTHER_LIST }), ['item 500', 'new 200']],
    ])('%s by a pending change', (_, change, expected) => {
      expect(amounts(shown([change, addBatch()], [flour()]))).toEqual(expected)
    })

    it('removed with the checked ones by a pending change', () => {
      const changes: OutboxChange[] = [
        { kind: 'removeChecked', listId: LIST, itemIds: [ID] },
        addBatch(),
      ]
      expect(amounts(shown(changes, [flour({ checked: true })]))).toEqual(['new 200'])
    })
  })

  describe('raises the item if a pending change opened it before', () => {
    it.each<[string, OutboxChange, Item]>([
      ['unchecked', update({ checked: false }), flour({ checked: true })],
      ['moved here', update({ listId: LIST }), flour({ listId: OTHER_LIST })],
    ])('%s', (_, change, server) => {
      expect(amounts(shown([change, addBatch()], [server]))).toEqual(RAISED)
    })
  })

  describe('does not turn into the fallback by what the user does afterwards', () => {
    it.each<[string, OutboxChange, string[]]>([
      ['checks', update({ checked: true }), RAISED],
      ['deletes', { kind: 'remove', itemId: ID }, []],
      ['moves', update({ listId: OTHER_LIST }), RAISED],
      ['changes the amount', update({ quantity: 900 }), ['item 900']],
    ])('%s', (_, change, expected) => {
      expect(amounts(shown([addBatch(), change], [flour()]))).toEqual(expected)
    })

    it('checks and removes the checked ones', () => {
      const changes: OutboxChange[] = [
        addBatch(),
        update({ checked: true }),
        { kind: 'removeChecked', listId: LIST, itemIds: [ID] },
      ]
      expect(shown(changes, [flour()])).toEqual([])
    })

    it('unchecks an item that was checked: the fallback stays', () => {
      const changes = [addBatch(), update({ checked: false })]
      expect(amounts(shown(changes, [flour({ checked: true })]))).toEqual(['item 500', 'new 200'])
    })
  })

  // The store has a change in two parts for a moment, and a change is sent
  // again after a lost answer.
  it('gives the same result when folded twice, with changes before and after', () => {
    const changes = [
      queued(update({ quantity: 400 }), t0),
      queued(addBatch({ creates: [{ id: EGGS, name: 'Eier' }] }), t0),
      queued(update({ checked: true }), t1),
    ]
    const server = serverWith([flour()])
    const once = fold(changes, ME, server)
    expect(once.has(FALLBACK)).toBe(false)
    expect(fold([...changes, ...changes], ME, server)).toEqual(once)
    expect(fold([...changes, ...changes.slice(1)], ME, server)).toEqual(once)
  })

  describe('on an item that only a pending change shows', () => {
    const created: Extract<OutboxChange, { kind: 'create' }> = {
      kind: 'create',
      listId: LIST,
      item: {
        id: ID,
        name: 'Mehl',
        quantity: 500,
        unit: 'g',
        clock: '0000019a2b3c4d5d-0000-3f2a9c',
      },
    }

    it('raises a pending create', () => {
      expect(amounts(shown([created, addBatch()], []))).toEqual(RAISED)
    })

    it('raises one whose create has no clock', () => {
      const old: OutboxChange = { ...created, item: { id: ID, name: 'Mehl', quantity: 500 } }
      expect(amounts(shown([old, addBatch()], []))).toEqual(RAISED)
    })

    // Another tab made it, with a clock that this tab had not seen yet.
    it('leaves one alone whose create is newer than the batch', () => {
      const newer: OutboxChange = { ...created, item: { ...created.item, clock: LATER } }
      expect(amounts(shown([newer, addBatch()], []))).toEqual(['item 500'])
    })

    it('shows the fallback if it was checked before', () => {
      const changes = [created, update({ checked: true }), addBatch()]
      expect(amounts(shown(changes, []))).toEqual(['item 500', 'new 200'])
    })

    it('shows the fallback if it has a tombstone', () => {
      expect(amounts(shown([created, addBatch()], [], [ID]))).toEqual(['new 200'])
    })

    it('raises an item of an earlier batch', () => {
      const first = addBatch({
        clock: '0000019a2b3c4d5d-0000-3f2a9c',
        creates: [{ id: ID, name: 'Mehl', quantity: 500, unit: 'g' }],
        updates: [],
      })
      const [item, ...others] = shown([first, addBatch()], [])
      expect(item).toMatchObject({ id: ID, quantity: 700, note: SHARE, recipeId: RECIPE })
      expect(others).toEqual([])
    })
  })

  describe('note', () => {
    const noteOf = (changes: OutboxChange[], server: Item) =>
      shown(changes, [server]).find((item) => item.id === ID)

    it('stays if someone wrote another one meanwhile, and the amount grows', () => {
      const item = noteOf([addBatch()], flour({ note: 'Type 405' }))
      expect(item).toMatchObject({ quantity: 700, note: 'Type 405' })
    })

    it('stays if a pending change wrote another one before', () => {
      const item = noteOf([update({ note: 'Type 405' }), addBatch()], flour())
      expect(item).toMatchObject({ quantity: 700, note: 'Type 405' })
    })

    it('stays empty if someone cleared it later, though it reads as the user saw it', () => {
      const clocks = { ...flour().clocks, note: LATER }
      const item = noteOf([addBatch()], flour({ note: null, clocks }))
      expect(item).toMatchObject({ quantity: 700, note: null })
    })

    it('changes if a pending change wrote the one the user saw', () => {
      const [raise] = (addBatch() as Extract<OutboxChange, { kind: 'addBatch' }>).batch.updates
      const to = `Type 405 · ${SHARE}`
      const batch = addBatch({ updates: [{ ...raise!, note: { from: 'Type 405', to } }] })
      const item = noteOf([update({ note: 'Type 405' }), batch], flour())
      expect(item).toMatchObject({ quantity: 700, note: to })
    })

    it('gives way to one written afterwards', () => {
      expect(noteOf([addBatch(), update({ note: 'mine' })], flour())?.note).toBe('mine')
    })

    it('stays without a note in the batch, and goes with a blank one', () => {
      const [raise] = (addBatch() as Extract<OutboxChange, { kind: 'addBatch' }>).batch.updates
      const server = flour({ note: 'Type 405' })
      const silent = addBatch({ updates: [{ ...raise!, note: undefined }] })
      expect(noteOf([silent], server)?.note).toBe('Type 405')
      const blank = addBatch({ updates: [{ ...raise!, note: { from: 'Type 405', to: ' ' } }] })
      expect(noteOf([blank], server)?.note).toBeNull()
    })
  })

  describe('if someone changed the amount later', () => {
    const clocks = { ...flour().clocks, quantity: LATER }

    it('keeps theirs and adds nothing', () => {
      const server = flour({ quantity: 1, unit: 'kg', clocks })
      expect(shown([addBatch()], [server])).toEqual([server])
    })

    it('does so for the unit alone, too: amount and unit only together', () => {
      const server = flour({ unit: 'kg', clocks: { ...flour().clocks, unit: LATER } })
      expect(shown([addBatch()], [server])).toEqual([server])
    })

    it('adds no fallback even if the item is checked by now', () => {
      const server = flour({ checked: true, clocks })
      expect(shown([addBatch()], [server])).toEqual([server])
    })
  })

  // The event of the batch arrives before its answer, or the answer got lost.
  describe('once the server has stored the batch', () => {
    const stored = {
      ...flour().clocks,
      quantity: BATCH_CLOCK,
      unit: BATCH_CLOCK,
      note: BATCH_CLOCK,
    }
    const raised = (overrides: Partial<Item> = {}) =>
      flour({ quantity: 700, note: SHARE, clocks: stored, ...overrides })

    it('shows the raised item as it is', () => {
      const pending = fold([queued(addBatch())], ME, serverWith([raised()]))
      expect(pending.size).toBe(0)
    })

    it('adds no fallback if someone checked the raised item since', () => {
      const server = raised({ checked: true })
      expect(shown([addBatch()], [server])).toEqual([server])
    })

    it('does not show the fallback twice, nor raise the item it replaced', () => {
      const checked = flour({ checked: true })
      const fallback = serverItem({ id: FALLBACK, name: 'Mehl', quantity: 200, unit: 'g' })
      expect(shown([addBatch()], [checked, fallback])).toEqual([checked, fallback])
      const unchecked = flour()
      expect(shown([addBatch()], [unchecked, fallback])).toEqual([unchecked, fallback])
    })

    it('does not bring back a new item that someone deleted since', () => {
      const batch = addBatch({
        creates: [
          { id: EGGS, name: 'Eier' },
          { id: 'milk', name: 'Milch' },
        ],
      })
      expect(shown([batch], [raised()], [EGGS])).toEqual([raised()])
    })

    it('still shows what the user changed after the batch', () => {
      const batch = addBatch({ creates: [{ id: EGGS, name: 'Eier' }], updates: [] })
      const check: OutboxChange = { kind: 'update', itemId: EGGS, change: { checked: true } }
      const eggs = serverItem({ id: EGGS, name: 'Eier' })
      expect(shown([batch, check], [eggs])).toEqual([
        expect.objectContaining({ id: EGGS, checked: true }),
      ])
    })
  })
})

describe('foldCategories', () => {
  const EARLIER = '0000019a2b3c4d5e-0000-aaaaaa'
  const LATER = '0000019a2b3c4d5e-0001-aaaaaa'
  const assign = (
    name: string,
    category: ItemCategory | null,
    clock = EARLIER,
    groupId = 'g1',
  ): QueuedChange => queued({ kind: 'setCategory', groupId, request: { name, category, clock } })
  const folded = (...changes: QueuedChange[]) =>
    Object.fromEntries(
      [...foldCategories(changes)].map(([groupId, names]) => [groupId, Object.fromEntries(names)]),
    )

  it('keeps households apart and leaves out all other changes', () => {
    expect(
      folded(queued(create), assign('Eier', 'pantry'), assign('Eier', 'chilled', EARLIER, 'g2')),
    ).toEqual({
      g1: { eier: { category: 'pantry', clock: EARLIER } },
      g2: { eier: { category: 'chilled', clock: EARLIER } },
    })
  })

  it('takes the later change of a name, however it is written', () => {
    expect(folded(assign('Eier', 'pantry'), assign('  EIER ', null, LATER))).toEqual({
      g1: { eier: { category: null, clock: LATER } },
    })
  })

  it('goes by the clock like the server, not by the place in the outbox', () => {
    expect(folded(assign('Eier', 'pantry', LATER), assign('Eier', 'chilled'))).toEqual({
      g1: { eier: { category: 'pantry', clock: LATER } },
    })
  })

  it('touches no item', () => {
    expect(foldPending([assign('Milk', 'chilled')], ME, serverWith([serverItem()])).size).toBe(0)
  })
})
