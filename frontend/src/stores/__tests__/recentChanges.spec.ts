import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick, ref, watchEffect } from 'vue'

import { formatHLC } from '@/services/sync/hlc'
import { createFakeServerEvents } from '@/services/sync/__tests__/fakeServerEvents'
import { makeItem } from '@/test/fixtures'
import type { Item, ServerMessage } from '@/types/api'

import { defineRecentChangesStore, RECENT_CHANGE_MS } from '../recentChanges'

const ANNA = '0190a8c4-0000-7000-8000-00000000000a'
const BEN = '0190a8c4-0000-7000-8000-00000000000b'
const CHLOE = '0190a8c4-0000-7000-8000-00000000000c'

const NODE = 'n1'
const CREATED = formatHLC(1000, 0, NODE)
const BENS_EDIT = formatHLC(2000, 0, NODE)
const LATER = formatHLC(3000, 0, NODE)

/** An item with these clocks; every other field has not changed since it was created. */
function item(id: string, clocks: Partial<Item['clocks']>): Item {
  return makeItem({
    id,
    name: 'Milch',
    createdBy: ANNA,
    updatedBy: ANNA,
    clocks: {
      name: CREATED,
      quantity: CREATED,
      unit: CREATED,
      note: CREATED,
      checked: CREATED,
      ...clocks,
    },
  })
}

const sent = (actorId: string, clocks: Partial<Item['clocks']>, itemId = 'i1'): ServerMessage => ({
  type: 'itemChanged',
  payload: { groupId: 'g1', actorId, item: item(itemId, clocks) },
})

// A new name each time, with a clock after all earlier ones.
let renames = 0
const renamed = () => ({ name: formatHLC(4000, ++renames, NODE) })

const changedBy = (actorId: string, itemId = 'i1') => sent(actorId, renamed(), itemId)

const bulkChangedBy = (actorId: string, ...itemIds: string[]): ServerMessage => ({
  type: 'itemsChanged',
  payload: { groupId: 'g1', actorId, items: itemIds.map((id) => item(id, renamed())) },
})

/** Anna is signed in; the events and the user can be changed by the test. */
function setup() {
  const user = ref<string | null>(ANNA)
  const events = createFakeServerEvents()
  const store = defineRecentChangesStore(() => user.value, events)()
  return { store, events, user }
}

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
})

describe('recent changes store', () => {
  it('remembers who else just changed an item, for a few seconds', () => {
    const { store, events } = setup()

    events.emit(changedBy(BEN))

    expect(store.changedBy('i1')).toBe(BEN)
    vi.advanceTimersByTime(RECENT_CHANGE_MS - 1)
    expect(store.changedBy('i1')).toBe(BEN)
    vi.advanceTimersByTime(1)
    expect(store.changedBy('i1')).toBeUndefined()
  })

  it('does not highlight own changes and ends a highlight with one', () => {
    const { store, events } = setup()

    events.emit(changedBy(ANNA, 'i2'))
    events.emit(changedBy(BEN))
    events.emit(changedBy(ANNA))

    expect(store.changedBy('i2')).toBeUndefined()
    expect(store.changedBy('i1')).toBeUndefined()
  })

  // Sorting is no news about the item (#640).
  it('lets a highlight run out after its time when we only move the item', () => {
    const { store, events } = setup()
    events.emit(sent(BEN, { name: BENS_EDIT }))
    vi.advanceTimersByTime(1000)

    events.emit(sent(ANNA, { name: BENS_EDIT, sortKey: LATER }))
    events.emit(sent(ANNA, { name: BENS_EDIT, sortKey: formatHLC(3000, 1, NODE) }))

    expect(store.changedBy('i1')).toBe(BEN)
    vi.advanceTimersByTime(RECENT_CHANGE_MS - 1000 - 1)
    expect(store.changedBy('i1')).toBe(BEN)
    vi.advanceTimersByTime(1)
    expect(store.changedBy('i1')).toBeUndefined()
  })

  it.each(['name', 'quantity', 'unit', 'note', 'checked', 'listId'] as const)(
    'ends a highlight with our own change of %s, alone or together with a move',
    (field) => {
      const { store, events } = setup()

      events.emit(sent(BEN, { name: BENS_EDIT }))
      events.emit(sent(ANNA, { name: BENS_EDIT, [field]: LATER }))
      expect(store.changedBy('i1')).toBeUndefined()

      events.emit(sent(BEN, { name: BENS_EDIT }))
      events.emit(sent(ANNA, { name: BENS_EDIT, [field]: LATER, sortKey: LATER }))
      expect(store.changedBy('i1')).toBeUndefined()
    },
  )

  it('ends a highlight with our own change after a move', () => {
    const { store, events } = setup()
    events.emit(sent(BEN, { name: BENS_EDIT }))

    events.emit(sent(ANNA, { name: BENS_EDIT, sortKey: LATER }))
    events.emit(sent(ANNA, { name: BENS_EDIT, sortKey: LATER, note: LATER }))

    expect(store.changedBy('i1')).toBeUndefined()
  })

  // Events can arrive out of order: our move does not know Ben's edit yet.
  it('keeps the highlight when our older move arrives after it', () => {
    const { store, events } = setup()

    events.emit(sent(BEN, { name: BENS_EDIT, sortKey: LATER }))
    events.emit(sent(ANNA, { sortKey: LATER }))

    expect(store.changedBy('i1')).toBe(BEN)
  })

  it('highlights an item someone else moved, and starts the time anew', () => {
    const { store, events } = setup()
    events.emit(sent(BEN, { name: BENS_EDIT }))
    vi.advanceTimersByTime(RECENT_CHANGE_MS - 1000)

    events.emit(sent(CHLOE, { name: BENS_EDIT, sortKey: LATER }))
    vi.advanceTimersByTime(RECENT_CHANGE_MS - 1)

    expect(store.changedBy('i1')).toBe(CHLOE)
  })

  it('starts the time anew with the latest member', () => {
    const { store, events } = setup()
    events.emit(changedBy(BEN))
    vi.advanceTimersByTime(RECENT_CHANGE_MS - 1000)

    events.emit(changedBy(CHLOE))
    vi.advanceTimersByTime(RECENT_CHANGE_MS - 1)

    expect(store.changedBy('i1')).toBe(CHLOE)
  })

  it('highlights every item of itemsChanged like one itemChanged each', () => {
    const { store, events } = setup()

    events.emit(bulkChangedBy(BEN, 'i1', 'i2', 'i3'))
    expect(['i1', 'i2', 'i3'].map(store.changedBy)).toEqual([BEN, BEN, BEN])

    // Our own change ends the highlight, another member's starts it anew.
    events.emit(bulkChangedBy(ANNA, 'i1'))
    vi.advanceTimersByTime(RECENT_CHANGE_MS - 1)
    events.emit(bulkChangedBy(CHLOE, 'i2'))
    vi.advanceTimersByTime(1)
    expect(['i1', 'i2', 'i3'].map(store.changedBy)).toEqual([undefined, CHLOE, undefined])
  })

  // The list redraws once per pass; a recipe brings up to 100 items at once.
  it('ends the highlights of one message in a single pass', async () => {
    const { store, events } = setup()
    const ids = Array.from({ length: 100 }, (_, i) => `i${i}`)
    let shown: string[] = []
    let passes = 0
    const stop = watchEffect(() => {
      shown = ids.filter((id) => store.changedBy(id))
      passes++
    })
    onTestFinished(stop)
    events.emit(bulkChangedBy(BEN, ...ids))
    await nextTick()
    expect(shown).toEqual(ids)
    passes = 0

    // The async variant lets Vue react between two timers, like a browser.
    await vi.advanceTimersByTimeAsync(RECENT_CHANGE_MS)

    expect(shown).toEqual([])
    expect(passes).toBe(1)
  })

  it('forgets deleted items', () => {
    const { store, events } = setup()
    events.emit(changedBy(BEN, 'i1'))
    events.emit(changedBy(BEN, 'i2'))
    events.emit(changedBy(BEN, 'i3'))

    events.emit({
      type: 'itemDeleted',
      payload: { groupId: 'g1', listId: 'l1', itemId: 'i1', actorId: BEN, serverSeq: 2 },
    } as ServerMessage)
    events.emit({
      type: 'itemsDeleted',
      payload: {
        groupId: 'g1',
        listId: 'l1',
        actorId: BEN,
        items: [{ itemId: 'i2', serverSeq: 3 }],
      },
    } as ServerMessage)

    expect(store.changedBy('i1')).toBeUndefined()
    expect(store.changedBy('i2')).toBeUndefined()
    expect(store.changedBy('i3')).toBe(BEN)
  })

  it('forgets everything when the user changes', async () => {
    const { store, events, user } = setup()
    events.emit(changedBy(BEN))

    user.value = BEN
    await nextTick()

    expect(store.changedBy('i1')).toBeUndefined()
  })

  it('removes its handlers and timers on dispose', () => {
    const { store, events } = setup()
    events.emit(changedBy(BEN))

    store.$dispose()

    expect(events.count('itemChanged')).toBe(0)
    expect(events.count('itemsChanged')).toBe(0)
    expect(events.count('itemDeleted')).toBe(0)
    expect(events.count('itemsDeleted')).toBe(0)
    expect(vi.getTimerCount()).toBe(0)
  })
})
