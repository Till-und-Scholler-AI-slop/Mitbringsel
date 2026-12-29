import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { ApiError, ERROR_CODE_NETWORK, ERROR_CODE_UNKNOWN } from '@/services/api/client'
import { itemsService } from '@/services/api/items'
import type { SuggestionsService } from '@/services/api/suggestions'
import { makeItem, makeSuggestion } from '@/test/fixtures'
import type {
  AddItemsBatchRequest,
  AddItemsBatchResult,
  CreateItemRequest,
  Item,
} from '@/types/api'

import {
  createOutbox,
  ERROR_CODE_OUTBOX_EXPIRED,
  MAX_AGE_MS,
  type LockRunner,
  type Outbox,
  type OutboxChange,
  type OutboxOptions,
} from '../outbox'
import { createRamOutboxStorage, fakeLocks, type RamOutboxStorage } from './fakeOutbox'

const ANNA = 'anna'
const BEN = 'ben'
const LIST = 'list-1'
const START = Date.parse('2026-11-21T10:00:00Z')

function serverItem(id: string, name = id): Item {
  return makeItem({
    id,
    listId: LIST,
    name,
    createdBy: ANNA,
    createdAt: '2026-11-21T10:00:00Z',
    updatedBy: ANNA,
    updatedAt: '2026-11-21T10:00:00Z',
  })
}

function creation(id: string): OutboxChange {
  return { kind: 'create', listId: LIST, item: { id, name: id } }
}

function removal(itemId: string): OutboxChange {
  return { kind: 'remove', itemId }
}

const BATCH: AddItemsBatchRequest = {
  recipeId: 'lasagne',
  clock: '0000019a2b3c4d5e-0000-3f2a9c',
  creates: [{ id: 'eggs', name: 'Eggs', quantity: 3 }],
  updates: [
    {
      itemId: 'flour',
      quantity: 700,
      unit: 'g',
      note: { from: null, to: '200 g for Lasagne' },
      fallback: { id: 'more-flour', name: 'Flour', quantity: 200, unit: 'g' },
    },
  ],
}

function addition(): OutboxChange {
  return { kind: 'addBatch', listId: LIST, batch: BATCH, recipeTitle: 'Lasagne' }
}

function assignment(name = 'Eggs'): OutboxChange {
  return {
    kind: 'setCategory',
    groupId: 'group-1',
    request: { name, category: 'pantry', clock: BATCH.clock },
  }
}

// The items service: answers like the server unless a test says otherwise.
// Its create takes any CreateItemRequest, but the outbox always sends one
// with an ID, hence item.id! here and below.
function fakeItems() {
  return {
    create: vi.fn(async (_listId: string, item: CreateItemRequest) =>
      serverItem(item.id!, item.name),
    ),
    update: vi.fn(async (itemId: string) => serverItem(itemId)),
    remove: vi.fn(async () => {}),
    removeChecked: vi.fn(async () => []),
    addBatch: vi.fn(async (): Promise<AddItemsBatchResult> => ({
      items: [serverItem('eggs')],
      deleted: [],
    })),
  }
}

// Every pending promise runs to its end; timers only fire when a test
// moves the time.
const settle = () => vi.advanceTimersByTimeAsync(0)

let items: ReturnType<typeof fakeItems>
const setCategory = vi.fn<SuggestionsService['setCategory']>()
let store: RamOutboxStorage
let locks: LockRunner
let user: string | null
let outboxes: Outbox[]

function open(overrides: Partial<OutboxOptions> = {}): Outbox {
  const outbox = createOutbox({
    storage: store,
    items,
    suggestions: { setCategory },
    userId: () => user,
    locks,
    random: () => 1,
    ...overrides,
  })
  outboxes.push(outbox)
  return outbox
}

beforeEach(() => {
  vi.useFakeTimers({ now: START })
  items = fakeItems()
  setCategory.mockReset().mockResolvedValue(makeSuggestion())
  user = ANNA
  store = createRamOutboxStorage(ANNA)
  locks = fakeLocks()
  outboxes = []
})

afterEach(() => {
  for (const outbox of outboxes) outbox.stop()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

describe('outbox', () => {
  it('sends a change and reports the answer', async () => {
    const onSent = vi.fn()
    const outbox = open({ onSent })

    await outbox.enqueue(creation('milk'))
    await settle()

    expect(items.create).toHaveBeenCalledWith(LIST, { id: 'milk', name: 'milk' })
    expect(onSent).toHaveBeenCalledWith(
      { seq: 1, change: creation('milk'), queuedAt: START },
      { kind: 'create', item: serverItem('milk') },
    )
    expect(store.changes()).toEqual([])
    expect(await outbox.entries()).toEqual([])
  })

  it('sends every kind of change with its REST call', async () => {
    const onSent = vi.fn()
    const outbox = open({ onSent })

    await outbox.enqueue({ kind: 'update', itemId: 'milk', change: { checked: true } })
    await outbox.enqueue(removal('bread'))
    await outbox.enqueue({ kind: 'removeChecked', listId: LIST, itemIds: ['eggs'] })
    await settle()

    expect(items.update).toHaveBeenCalledWith('milk', { checked: true })
    expect(items.remove).toHaveBeenCalledWith('bread')
    expect(items.removeChecked).toHaveBeenCalledWith(LIST, ['eggs'])
    expect(onSent.mock.calls.map(([, answer]) => answer)).toEqual([
      { kind: 'update', item: serverItem('milk') },
      { kind: 'remove' },
      { kind: 'removeChecked', deleted: [] },
    ])
  })

  it('sends in order, one change at a time', async () => {
    const answers: ((item: Item) => void)[] = []
    items.create.mockImplementation(
      (_listId, item) =>
        new Promise((resolve) => answers.push(() => resolve(serverItem(item.id!)))),
    )
    const outbox = open()

    await outbox.enqueue(creation('a'))
    await outbox.enqueue(creation('b'))
    await outbox.enqueue(creation('c'))
    await settle()
    expect(items.create).toHaveBeenCalledTimes(1)

    answers[0]!(serverItem('a'))
    await settle()
    expect(items.create).toHaveBeenCalledTimes(2)
    answers[1]!(serverItem('b'))
    await settle()
    answers[2]!(serverItem('c'))
    await settle()

    expect(items.create.mock.calls.map(([, item]) => item.id)).toEqual(['a', 'b', 'c'])
    expect(store.changes()).toEqual([])
  })

  it('tells listeners when a change joins or leaves the outbox', async () => {
    const outbox = open()
    const listener = vi.fn()
    outbox.subscribe(listener)

    await outbox.enqueue(creation('milk'))
    expect(listener).toHaveBeenCalledTimes(1)
    await settle()
    expect(listener).toHaveBeenCalledTimes(2)
  })

  describe('when sending fails', () => {
    it('tries again later after a network error, waiting longer each time', async () => {
      items.create.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))
      const outbox = open()

      await outbox.enqueue(creation('milk'))
      await settle()
      expect(items.create).toHaveBeenCalledTimes(1)

      await vi.advanceTimersByTimeAsync(999)
      expect(items.create).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(items.create).toHaveBeenCalledTimes(2)
      await vi.advanceTimersByTimeAsync(2000)
      expect(items.create).toHaveBeenCalledTimes(3)
      await vi.advanceTimersByTimeAsync(4000)
      expect(items.create).toHaveBeenCalledTimes(4)

      expect(store.changes()).toEqual([creation('milk')])
    })

    it('waits at most a minute between two tries', async () => {
      items.create.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))
      const outbox = open()
      await outbox.enqueue(creation('milk'))
      await settle()
      // 1 + 2 + 4 + 8 + 16 + 32 seconds, then 60 instead of 64.
      await vi.advanceTimersByTimeAsync(63_000)
      expect(items.create).toHaveBeenCalledTimes(7)

      await vi.advanceTimersByTimeAsync(59_999)
      expect(items.create).toHaveBeenCalledTimes(7)
      await vi.advanceTimersByTimeAsync(1)
      expect(items.create).toHaveBeenCalledTimes(8)
    })

    it('waits a random part between half and all of the delay', async () => {
      items.create.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))
      const outbox = open({ random: () => 0 })
      await outbox.enqueue(creation('milk'))
      await settle()

      await vi.advanceTimersByTimeAsync(500)
      expect(items.create).toHaveBeenCalledTimes(2)
    })

    it('waits as long as Retry-After says', async () => {
      items.create.mockRejectedValueOnce(new ApiError('RATE_LIMITED', 429, 30))
      const outbox = open()
      await outbox.enqueue(creation('milk'))
      await settle()

      await vi.advanceTimersByTimeAsync(29_999)
      expect(items.create).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(items.create).toHaveBeenCalledTimes(2)
      expect(store.changes()).toEqual([])
    })

    it.each([500, 502, 503, 408])('tries again after %i', async (status) => {
      items.create.mockRejectedValueOnce(new ApiError('UNKNOWN', status))
      const onRejected = vi.fn()
      const outbox = open({ onRejected })
      await outbox.enqueue(creation('milk'))
      await settle()

      await vi.advanceTimersByTimeAsync(1000)
      expect(items.create).toHaveBeenCalledTimes(2)
      expect(onRejected).not.toHaveBeenCalled()
    })

    // The proxy or nginx answered, not the backend (#488): during a deploy
    // Traefik says 404 and an older nginx said 405.
    it.each([400, 403, 404, 405, 413, 422])(
      'keeps a change and its place after a %i without a code of the API',
      async (status) => {
        items.create.mockRejectedValueOnce(new ApiError(ERROR_CODE_UNKNOWN, status))
        const onRejected = vi.fn()
        const outbox = open({ onRejected })
        await outbox.enqueue(creation('milk'))
        await outbox.enqueue(creation('bread'))
        await settle()
        expect(store.changes()).toEqual([creation('milk'), creation('bread')])

        await vi.advanceTimersByTimeAsync(1000)
        expect(items.create.mock.calls.map(([, item]) => item.id)).toEqual([
          'milk',
          'milk',
          'bread',
        ])
        expect(onRejected).not.toHaveBeenCalled()
        expect(store.changes()).toEqual([])
      },
    )

    it('still stops on a 401 without a code', async () => {
      items.create.mockRejectedValueOnce(new ApiError(ERROR_CODE_UNKNOWN, 401))
      const outbox = open()
      await outbox.enqueue(creation('milk'))
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

      expect(items.create).toHaveBeenCalledTimes(1)
      expect(store.changes()).toEqual([creation('milk')])
    })

    // With the real API client, so that what it makes of these answers and
    // what the outbox expects cannot drift apart.
    it('sends every change once the backend is back after a deploy', async () => {
      const page = (status: number, type: string, body: string) =>
        new Response(body, { status, headers: { 'Content-Type': type } })
      const answers = [
        page(404, 'text/plain; charset=utf-8', '404 page not found\n'),
        page(405, 'text/html', '<html><head><title>405 Not Allowed</title></head></html>'),
        page(503, 'text/html', '<html><head><title>503</title></head></html>'),
        new Response(null, { status: 204 }),
      ]
      const fetchMock = vi.fn(() => Promise.resolve(answers.shift()!))
      vi.stubGlobal('fetch', fetchMock)
      onTestFinished(() => void vi.unstubAllGlobals())
      const onSent = vi.fn()
      const onRejected = vi.fn()
      const outbox = open({
        items: { ...items, remove: itemsService.remove },
        onSent,
        onRejected,
      })

      await outbox.enqueue(removal('milk'))
      await vi.advanceTimersByTimeAsync(10_000)

      expect(fetchMock).toHaveBeenCalledTimes(4)
      expect(onRejected).not.toHaveBeenCalled()
      expect(onSent).toHaveBeenCalledTimes(1)
      expect(store.changes()).toEqual([])
    })

    it('starts the next try at once on trigger', async () => {
      items.create.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
      const outbox = open()
      await outbox.enqueue(creation('milk'))
      await settle()

      outbox.trigger()
      await settle()

      expect(items.create).toHaveBeenCalledTimes(2)
      expect(store.changes()).toEqual([])
    })

    it('stops on 401, keeps everything and goes on after trigger', async () => {
      items.create.mockRejectedValueOnce(new ApiError('UNAUTHENTICATED', 401))
      const onRejected = vi.fn()
      const outbox = open({ onRejected })
      await outbox.enqueue(creation('milk'))
      await settle()

      // Neither time nor a new change sends again.
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000)
      await outbox.enqueue(creation('bread'))
      await settle()
      expect(items.create).toHaveBeenCalledTimes(1)
      expect(store.changes()).toEqual([creation('milk'), creation('bread')])
      expect(onRejected).not.toHaveBeenCalled()

      // Signed in again.
      outbox.trigger()
      await settle()
      expect(items.create.mock.calls.map(([, item]) => item.id)).toEqual(['milk', 'milk', 'bread'])
      expect(store.changes()).toEqual([])
    })

    it.each([
      [400, 'ITEM_NAME_INVALID'],
      [403, 'FORBIDDEN'],
      [404, 'LIST_NOT_FOUND'],
      [409, 'ITEM_ID_TAKEN'],
      // A code this version of the app does not know is still an answer.
      [422, 'CODE_OF_A_NEWER_SERVER'],
    ])('drops a change the server refuses with %i and goes on', async (status, code) => {
      const refusal = new ApiError(code, status)
      items.create.mockRejectedValueOnce(refusal)
      const onRejected = vi.fn()
      const onSent = vi.fn()
      const outbox = open({ onRejected, onSent })

      await outbox.enqueue(creation('milk'))
      await outbox.enqueue(creation('bread'))
      await settle()

      expect(onRejected).toHaveBeenCalledWith(
        { seq: 1, change: creation('milk'), queuedAt: START },
        refusal,
      )
      expect(onSent).toHaveBeenCalledTimes(1)
      expect(onSent.mock.calls[0]![0].change).toEqual(creation('bread'))
      expect(store.changes()).toEqual([])
    })

    // Deleted already, or not in the household any more: the store cannot take
    // that for a deletion (#561). Deleting twice is no error on the server.
    it('reports deleting an item the server does not find as refused', async () => {
      items.remove.mockRejectedValueOnce(new ApiError('ITEM_NOT_FOUND', 404))
      const onSent = vi.fn()
      const onRejected = vi.fn()
      const outbox = open({ onSent, onRejected })

      await outbox.enqueue(removal('milk'))
      await settle()

      expect(onRejected.mock.calls[0]![0].change).toEqual(removal('milk'))
      expect(onRejected.mock.calls[0]![1]).toMatchObject({ code: 'ITEM_NOT_FOUND' })
      expect(onSent).not.toHaveBeenCalled()
      expect(store.changes()).toEqual([])
    })

    it('goes on when a callback throws', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const outbox = open({
        onSent: () => {
          throw new Error('store broke')
        },
      })

      await outbox.enqueue(creation('milk'))
      await outbox.enqueue(creation('bread'))
      await settle()

      expect(items.create).toHaveBeenCalledTimes(2)
      expect(store.changes()).toEqual([])
    })
  })

  it('drops changes older than the tombstone period unsent', async () => {
    const onRejected = vi.fn()
    const outbox = open({ onRejected })
    items.create.mockRejectedValueOnce(new ApiError('UNAUTHENTICATED', 401))
    await outbox.enqueue(creation('milk'))
    await settle()

    // A month offline and signed out, then a new change and a sign-in.
    vi.setSystemTime(START + MAX_AGE_MS + 1)
    await outbox.enqueue(creation('bread'))
    outbox.trigger()
    await settle()

    expect(items.create.mock.calls.map(([, item]) => item.id)).toEqual(['milk', 'bread'])
    expect(onRejected).toHaveBeenCalledWith(
      { seq: 1, change: creation('milk'), queuedAt: START },
      new ApiError(ERROR_CODE_OUTBOX_EXPIRED),
    )
    expect(store.changes()).toEqual([])
  })

  it('sends what an earlier tab left, like after a reload', async () => {
    items.create.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
    const before = open()
    await before.enqueue(creation('milk'))
    await settle()
    before.stop()

    const after = open()
    expect(await after.entries()).toEqual([{ seq: 1, change: creation('milk'), queuedAt: START }])
    after.trigger()
    await settle()

    expect(items.create).toHaveBeenCalledTimes(2)
    expect(store.changes()).toEqual([])
  })

  it('lets only one tab send at a time', async () => {
    let answer: (() => void) | undefined
    items.create.mockImplementation(
      (_listId, item) =>
        new Promise((resolve) => {
          answer = () => resolve(serverItem(item.id!))
        }),
    )
    const first = open()
    const second = open()

    await first.enqueue(creation('a'))
    await second.enqueue(creation('b'))
    await settle()
    // The second tab waits for the lock while the first one sends.
    expect(items.create).toHaveBeenCalledTimes(1)

    answer!()
    await settle()
    // The first tab sends the change of the second one too, as it keeps
    // the lock until the outbox is empty.
    expect(items.create).toHaveBeenCalledTimes(2)
    answer!()
    await settle()

    expect(items.create.mock.calls.map(([, item]) => item.id)).toEqual(['a', 'b'])
    expect(store.changes()).toEqual([])
  })

  describe('a recipe batch', () => {
    it('goes out as one request, without the title', async () => {
      const onSent = vi.fn()
      const outbox = open({ onSent })
      await outbox.enqueue(addition())
      await settle()

      expect(items.addBatch.mock.calls).toEqual([[LIST, BATCH]])
      expect(onSent).toHaveBeenCalledWith(
        { seq: 1, change: addition(), queuedAt: START },
        { kind: 'addBatch', items: [serverItem('eggs')], deleted: [] },
      )
      expect(store.changes()).toEqual([])
    })

    it('goes out again with the same clock and IDs after a lost answer and a reload', async () => {
      items.addBatch.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
      const before = open()
      await before.enqueue(addition())
      await settle()
      before.stop()

      open().trigger()
      await settle()

      expect(items.addBatch.mock.calls).toEqual([
        [LIST, BATCH],
        [LIST, BATCH],
      ])
      expect(store.changes()).toEqual([])
    })

    it('is sent once by two tabs', async () => {
      const first = open()
      const second = open()
      await first.enqueue(addition())
      second.trigger()
      await settle()

      expect(items.addBatch).toHaveBeenCalledTimes(1)
    })

    it('waits as long as Retry-After says', async () => {
      items.addBatch.mockRejectedValueOnce(new ApiError('RATE_LIMITED', 429, 30))
      const onRejected = vi.fn()
      const outbox = open({ onRejected })
      await outbox.enqueue(addition())
      await settle()

      await vi.advanceTimersByTimeAsync(29_999)
      expect(items.addBatch).toHaveBeenCalledTimes(1)
      await vi.advanceTimersByTimeAsync(1)
      expect(items.addBatch).toHaveBeenCalledTimes(2)
      expect(onRejected).not.toHaveBeenCalled()
      expect(store.changes()).toEqual([])
    })

    it('waits for the next sign-in on 401', async () => {
      items.addBatch.mockRejectedValueOnce(new ApiError('UNAUTHENTICATED', 401))
      const outbox = open()
      await outbox.enqueue(addition())
      await settle()
      expect(store.changes()).toEqual([addition()])

      outbox.trigger()
      await settle()
      expect(items.addBatch).toHaveBeenCalledTimes(2)
      expect(store.changes()).toEqual([])
    })

    it('waits, with everything after it, while the server does not know the route', async () => {
      items.addBatch.mockRejectedValue(new ApiError('NOT_FOUND', 404))
      const onRejected = vi.fn()
      const outbox = open({ onRejected })
      await outbox.enqueue(addition())
      await outbox.enqueue(creation('milk'))
      await vi.advanceTimersByTimeAsync(10 * 60 * 1000)

      expect(items.addBatch.mock.calls.length).toBeGreaterThan(2)
      expect(items.create).not.toHaveBeenCalled()
      expect(onRejected).not.toHaveBeenCalled()
      expect(store.changes()).toEqual([addition(), creation('milk')])

      // The newer server is back.
      items.addBatch.mockResolvedValue({ items: [], deleted: [] })
      await vi.advanceTimersByTimeAsync(60_000)
      expect(items.create).toHaveBeenCalledTimes(1)
      expect(store.changes()).toEqual([])
    })

    it.each([
      [404, 'LIST_NOT_FOUND'],
      [400, 'INVALID_REQUEST'],
      [409, 'LIST_ORDER_FULL'],
    ])('is dropped when the server refuses it with %i %s', async (status, code) => {
      const refusal = new ApiError(code, status)
      items.addBatch.mockRejectedValueOnce(refusal)
      const onRejected = vi.fn()
      const outbox = open({ onRejected })
      await outbox.enqueue(addition())
      await settle()

      expect(onRejected.mock.calls).toEqual([
        [{ seq: 1, change: addition(), queuedAt: START }, refusal],
      ])
      expect(store.changes()).toEqual([])
    })

    it('is the only change that waits for a missing route', async () => {
      items.create.mockRejectedValueOnce(new ApiError('NOT_FOUND', 404))
      const onRejected = vi.fn()
      const outbox = open({ onRejected })
      await outbox.enqueue(creation('milk'))
      await settle()

      expect(onRejected).toHaveBeenCalledTimes(1)
      expect(store.changes()).toEqual([])
    })
  })

  describe('a category', () => {
    it('goes out as it is and reports the suggestion as stored now', async () => {
      const stored = makeSuggestion({ name: 'eggs', category: 'chilled', categoryClock: 'later' })
      setCategory.mockResolvedValueOnce(stored)
      const onSent = vi.fn()
      const outbox = open({ onSent })
      await outbox.enqueue(assignment())
      await settle()

      expect(setCategory.mock.calls).toEqual([
        ['group-1', { name: 'Eggs', category: 'pantry', clock: BATCH.clock }],
      ])
      expect(onSent.mock.calls).toEqual([
        [
          { seq: 1, change: assignment(), queuedAt: START },
          { kind: 'setCategory', suggestion: stored },
        ],
      ])
      expect(store.changes()).toEqual([])
    })

    it('goes out again unchanged after a lost answer', async () => {
      setCategory.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
      const outbox = open()
      await outbox.enqueue(assignment())
      await vi.advanceTimersByTimeAsync(1000)

      expect(setCategory).toHaveBeenCalledTimes(2)
      expect(setCategory.mock.calls[1]).toEqual(setCategory.mock.calls[0])
      expect(store.changes()).toEqual([])
    })

    // Unlike a batch: nothing on the shopping list should wait for it.
    it.each([
      [404, 'NOT_FOUND'],
      [404, 'GROUP_NOT_FOUND'],
      [400, 'ITEM_CATEGORY_INVALID'],
    ])('is dropped on %i %s, and what is behind it goes out', async (status, code) => {
      const refusal = new ApiError(code, status)
      setCategory.mockRejectedValueOnce(refusal)
      const onRejected = vi.fn()
      const outbox = open({ onRejected })
      await outbox.enqueue(assignment())
      await outbox.enqueue(creation('milk'))
      await settle()

      expect(setCategory).toHaveBeenCalledTimes(1)
      expect(onRejected.mock.calls).toEqual([
        [{ seq: 1, change: assignment(), queuedAt: START }, refusal],
      ])
      expect(items.create).toHaveBeenCalledTimes(1)
      expect(store.changes()).toEqual([])
    })
  })

  describe('user', () => {
    it('sends nothing without a signed-in user', async () => {
      user = null
      const outbox = open()

      await outbox.enqueue(creation('milk'))
      await settle()

      expect(items.create).not.toHaveBeenCalled()
      expect(await outbox.entries()).toEqual([])
    })

    it('does not report an answer to the next user', async () => {
      let answer: (() => void) | undefined
      items.create.mockImplementation(
        (_listId, item) =>
          new Promise((resolve) => {
            answer = () => resolve(serverItem(item.id!))
          }),
      )
      const onSent = vi.fn()
      const outbox = open({ onSent })
      await outbox.enqueue(creation('milk'))
      await outbox.enqueue(creation('bread'))
      await settle()

      user = BEN
      store.claim(BEN)
      answer!()
      await settle()

      expect(onSent).not.toHaveBeenCalled()
      expect(items.create).toHaveBeenCalledTimes(1)
    })
  })

  describe('without storage', () => {
    it('keeps the change in memory and sends it', async () => {
      const outbox = open({
        storage: {
          addOutbox: async () => null,
          readOutbox: async () => null,
          removeOutbox: async () => {},
        },
      })
      items.create.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))

      await outbox.enqueue(creation('milk'))
      await settle()
      expect(await outbox.entries()).toEqual([
        { seq: -1, change: creation('milk'), queuedAt: START },
      ])

      await vi.advanceTimersByTimeAsync(1000)
      expect(items.create).toHaveBeenCalledTimes(2)
      expect(await outbox.entries()).toEqual([])
    })
  })

  // The database opens only after the first changes (#489); see also
  // localData.spec.ts, with the real storage.
  describe('with a storage that works late', () => {
    let works: boolean
    let openedLate: () => void
    const stopListening = vi.fn()

    function lateStorage(): OutboxOptions['storage'] {
      return {
        addOutbox: async (...args) => (works ? store.addOutbox(...args) : null),
        readOutbox: async (...args) => (works ? store.readOutbox(...args) : null),
        removeOutbox: async (...args) => (works ? store.removeOutbox(...args) : undefined),
        onOpenedLate: (listener) => {
          openedLate = listener
          return stopListening
        },
      }
    }

    beforeEach(() => {
      works = false
      stopListening.mockClear()
      items.create.mockRejectedValue(new ApiError(ERROR_CODE_NETWORK))
    })

    it('never stores a change before the ones still in memory', async () => {
      const outbox = open({ storage: lateStorage() })
      await outbox.enqueue(creation('milk'))
      // Works again, but nobody told the outbox.
      works = true
      await outbox.enqueue(removal('milk'))
      await settle()

      expect(store.changes()).toEqual([creation('milk'), removal('milk')])
      expect((await outbox.entries()).map((e) => e.seq)).toEqual([1, 2])
    })

    it('tells the listeners, keeps the time of the change and sends it once', async () => {
      const outbox = open({ storage: lateStorage() })
      await outbox.enqueue(creation('milk'))
      const listener = vi.fn()
      outbox.subscribe(listener)

      works = true
      openedLate()
      await settle()
      expect(listener).toHaveBeenCalled()
      expect(await outbox.entries()).toEqual([
        { seq: 1, change: creation('milk'), queuedAt: START },
      ])

      items.create.mockClear().mockResolvedValue(serverItem('milk'))
      await vi.advanceTimersByTimeAsync(1000)
      expect(items.create).toHaveBeenCalledTimes(1)
      expect(await outbox.entries()).toEqual([])
      expect(store.changes()).toEqual([])
    })

    it('does not send a change again that was on its way while it was stored', async () => {
      let answer!: (item: Item) => void
      items.create.mockReset().mockReturnValue(new Promise((resolve) => (answer = resolve)))
      const onSent = vi.fn()
      const outbox = open({ storage: lateStorage(), onSent })
      await outbox.enqueue(creation('milk'))
      await settle()

      works = true
      openedLate()
      await settle()
      answer(serverItem('milk'))
      await settle()

      expect(items.create).toHaveBeenCalledTimes(1)
      expect(onSent).toHaveBeenCalledTimes(1)
      expect(store.changes()).toEqual([])
    })

    it('does not store a change whose answer comes while it is being stored', async () => {
      let answer!: (item: Item) => void
      items.create.mockReset().mockReturnValue(new Promise((resolve) => (answer = resolve)))
      const storage = lateStorage()
      let storing!: () => void
      const slow = new Promise<void>((resolve) => (storing = resolve))
      const outbox = open({
        storage: {
          ...storage,
          addOutbox: async (...args) => {
            const seq = await storage.addOutbox(...args)
            if (seq !== null) await slow
            return seq
          },
        },
      })
      await outbox.enqueue(creation('milk'))
      await settle()

      works = true
      openedLate()
      await settle()
      answer(serverItem('milk'))
      storing()
      await settle()

      expect(items.create).toHaveBeenCalledTimes(1)
      expect(await outbox.entries()).toEqual([])
      expect(store.changes()).toEqual([])
    })

    it('still takes back a held change after it was stored', async () => {
      const outbox = open({ storage: lateStorage() })
      const held = outbox.enqueueHeld([removal('milk')])
      await held.stored
      works = true
      openedLate()
      await settle()
      expect((await store.readOutbox(ANNA))?.[0]?.hold).toBe(held.holdId)
      expect(items.remove).not.toHaveBeenCalled()

      await held.cancel()
      await settle()

      expect(items.remove).not.toHaveBeenCalled()
      expect(store.changes()).toEqual([])
    })

    it('sends what lay in the storage before', async () => {
      await store.addOutbox(ANNA, removal('old'), START)
      open({ storage: lateStorage() }).trigger()
      await settle()
      expect(items.remove).not.toHaveBeenCalled()

      works = true
      openedLate()
      await settle()

      expect(items.remove).toHaveBeenCalledWith('old')
    })

    it('stops listening with stop', () => {
      open({ storage: lateStorage() }).stop()

      expect(stopListening).toHaveBeenCalledTimes(1)
    })
  })

  it('sends nothing after stop', async () => {
    items.create.mockRejectedValueOnce(new ApiError(ERROR_CODE_NETWORK))
    const outbox = open()
    await outbox.enqueue(creation('milk'))
    await settle()

    outbox.stop()
    await vi.advanceTimersByTimeAsync(60_000)
    outbox.trigger()
    await outbox.enqueue(creation('bread'))
    await settle()

    expect(items.create).toHaveBeenCalledTimes(1)
    expect(store.changes()).toEqual([creation('milk')])
  })

  describe('held entries', () => {
    function removeChecked(...itemIds: string[]): OutboxChange {
      return { kind: 'removeChecked', listId: LIST, itemIds }
    }

    let holdCounter: number

    beforeEach(() => {
      holdCounter = 0
    })

    const openWithHolds = (overrides: Partial<OutboxOptions> = {}) =>
      open({ newHoldId: () => `h${++holdCounter}`, ...overrides })

    it('holds entries until release and blocks later entries behind them', async () => {
      const onSent = vi.fn()
      const outbox = openWithHolds({ onSent })

      const held = outbox.enqueueHeld([removeChecked('a'), removeChecked('b')])
      await held.stored
      await outbox.enqueue(creation('milk'))
      await settle()

      expect(held.holdId).toBe('mitbringsel-outbox-hold-h1')
      expect(items.removeChecked).not.toHaveBeenCalled()
      expect(items.create).not.toHaveBeenCalled()
      expect(await outbox.entries()).toEqual([
        { seq: 1, change: removeChecked('a'), queuedAt: START, hold: held.holdId },
        { seq: 2, change: removeChecked('b'), queuedAt: START, hold: held.holdId },
        { seq: 3, change: creation('milk'), queuedAt: START },
      ])

      held.release()
      await settle()

      expect(items.removeChecked).toHaveBeenCalledTimes(2)
      expect(items.removeChecked.mock.calls).toEqual([
        [LIST, ['a']],
        [LIST, ['b']],
      ])
      expect(items.create).toHaveBeenCalledTimes(1)
      expect(onSent).toHaveBeenCalledTimes(3)
      expect(store.changes()).toEqual([])
    })

    it('removes entries unsent on cancel, notifies listeners and sends later entries', async () => {
      const outbox = openWithHolds()
      const listener = vi.fn()
      outbox.subscribe(listener)

      const held = outbox.enqueueHeld([removeChecked('a'), removeChecked('b')])
      await held.stored
      await outbox.enqueue(creation('milk'))
      await settle()
      listener.mockClear()

      await held.cancel()
      await settle()

      expect(items.removeChecked).not.toHaveBeenCalled()
      expect(items.create).toHaveBeenCalledTimes(1)
      expect(listener).toHaveBeenCalled()
      expect(store.changes()).toEqual([])
    })

    it('lets another tab wait on the hold and send after release', async () => {
      const tabA = openWithHolds()
      const tabB = openWithHolds()
      // Tab B already holds the outbox lock (sending an earlier entry).
      let finishFirst: (() => void) | undefined
      items.create.mockImplementationOnce(
        () => new Promise((resolve) => (finishFirst = () => resolve(serverItem('first')))),
      )
      await tabB.enqueue(creation('first'))
      await settle()

      const held = tabA.enqueueHeld([removeChecked('a')])
      await held.stored
      finishFirst!()
      await settle()

      // Tab B reached the held entry and waits for tab A's hold lock.
      expect(items.removeChecked).not.toHaveBeenCalled()

      held.release()
      await settle()

      expect(items.removeChecked).toHaveBeenCalledWith(LIST, ['a'])
      expect(store.changes()).toEqual([])
    })

    it('makes another tab skip cancelled entries when the hold ends', async () => {
      const tabA = openWithHolds()
      const tabB = openWithHolds()
      let finishFirst: (() => void) | undefined
      items.create.mockImplementationOnce(
        () => new Promise((resolve) => (finishFirst = () => resolve(serverItem('first')))),
      )
      await tabB.enqueue(creation('first'))
      await settle()

      const held = tabA.enqueueHeld([removeChecked('a')])
      await held.stored
      await tabB.enqueue(creation('after'))
      finishFirst!()
      await settle()

      expect(items.removeChecked).not.toHaveBeenCalled()
      expect(items.create).toHaveBeenCalledTimes(1)

      await held.cancel()
      await settle()

      expect(items.removeChecked).not.toHaveBeenCalled()
      expect(items.create.mock.calls.map(([, item]) => item.id)).toEqual(['first', 'after'])
      expect(store.changes()).toEqual([])
    })

    it('sends an abandoned hold from storage at once, as after a crash', async () => {
      await store.addOutbox(ANNA, removeChecked('a'), START, 'mitbringsel-outbox-hold-dead')
      const outbox = openWithHolds()

      outbox.trigger()
      await settle()

      expect(items.removeChecked).toHaveBeenCalledWith(LIST, ['a'])
      expect(store.changes()).toEqual([])
    })

    it('releases holds on stop without letting the stopped outbox send', async () => {
      const tabA = openWithHolds()
      const held = tabA.enqueueHeld([removeChecked('a')])
      await held.stored
      await settle()
      expect(items.removeChecked).not.toHaveBeenCalled()

      tabA.stop()
      await settle()

      // Stopped tab A's waiting drain must not send, and the hold lock is free.
      expect(items.removeChecked).not.toHaveBeenCalled()
      expect(store.changes()).toEqual([removeChecked('a')])

      const tabB = openWithHolds()
      tabB.trigger()
      await settle()

      expect(items.removeChecked).toHaveBeenCalledWith(LIST, ['a'])
      expect(store.changes()).toEqual([])
    })

    it('supports hold, release and cancel in memory without storage', async () => {
      const outbox = openWithHolds({
        storage: {
          addOutbox: async () => null,
          readOutbox: async () => null,
          removeOutbox: async () => {},
        },
      })

      const first = outbox.enqueueHeld([removeChecked('a')])
      await first.stored
      await settle()
      expect(items.removeChecked).not.toHaveBeenCalled()
      expect(await outbox.entries()).toEqual([
        { seq: -1, change: removeChecked('a'), queuedAt: START, hold: first.holdId },
      ])

      await first.cancel()
      await settle()
      expect(items.removeChecked).not.toHaveBeenCalled()
      expect(await outbox.entries()).toEqual([])

      const second = outbox.enqueueHeld([removeChecked('b')])
      await second.stored
      await settle()
      expect(items.removeChecked).not.toHaveBeenCalled()

      second.release()
      await settle()
      expect(items.removeChecked).toHaveBeenCalledWith(LIST, ['b'])
      expect(await outbox.entries()).toEqual([])
    })

    it('does not bypass a hold on trigger', async () => {
      const outbox = openWithHolds()
      const held = outbox.enqueueHeld([removeChecked('a')])
      await held.stored
      await settle()

      outbox.trigger()
      await settle()

      expect(items.removeChecked).not.toHaveBeenCalled()

      held.release()
      await settle()
      expect(items.removeChecked).toHaveBeenCalledWith(LIST, ['a'])
    })

    it('drops an expired held entry without waiting for its hold', async () => {
      const onRejected = vi.fn()
      const outbox = openWithHolds({ onRejected })
      items.create.mockRejectedValueOnce(new ApiError('UNAUTHENTICATED', 401))
      await outbox.enqueue(creation('blocker'))
      await settle()

      const held = outbox.enqueueHeld([removeChecked('a')])
      await held.stored

      vi.setSystemTime(START + MAX_AGE_MS + 1)
      outbox.trigger()
      await settle()

      // Expired held entry is dropped even though held.release() was never called.
      expect(items.removeChecked).not.toHaveBeenCalled()
      expect(onRejected).toHaveBeenCalledWith(
        { seq: 2, change: removeChecked('a'), queuedAt: START, hold: held.holdId },
        new ApiError(ERROR_CODE_OUTBOX_EXPIRED),
      )
      expect(store.changes()).toEqual([])
    })

    it('allows release before stored resolves', async () => {
      const outbox = openWithHolds()
      const held = outbox.enqueueHeld([removeChecked('a')])
      held.release()

      await held.stored
      await settle()

      expect(items.removeChecked).toHaveBeenCalledWith(LIST, ['a'])
      expect(store.changes()).toEqual([])
    })

    it('counts only the first call of release or cancel', async () => {
      const outbox = openWithHolds()

      const releasedFirst = outbox.enqueueHeld([removeChecked('a')])
      await releasedFirst.stored
      releasedFirst.release()
      await releasedFirst.cancel()
      await settle()
      expect(items.removeChecked).toHaveBeenCalledWith(LIST, ['a'])

      items.removeChecked.mockClear()
      const cancelledFirst = outbox.enqueueHeld([removeChecked('b')])
      await cancelledFirst.stored
      const cancelling = cancelledFirst.cancel()
      cancelledFirst.release()
      await cancelling
      await settle()
      expect(items.removeChecked).not.toHaveBeenCalled()
    })

    it('stores nothing without a signed-in user or after stop', async () => {
      user = null
      const withoutUser = openWithHolds()
      const h1 = withoutUser.enqueueHeld([removeChecked('a')])
      await h1.stored
      expect(store.changes()).toEqual([])

      user = ANNA
      const stopped = openWithHolds()
      stopped.stop()
      const h2 = stopped.enqueueHeld([removeChecked('b')])
      await h2.stored
      expect(store.changes()).toEqual([])
    })

    it('keeps holds working in the same tab without navigator.locks', async () => {
      // Omit `locks` so createOutbox uses the browserLocks fallback (jsdom has no navigator.locks).
      const outbox = createOutbox({
        storage: store,
        items,
        userId: () => user,
        random: () => 1,
        newHoldId: () => `fb${++holdCounter}`,
      })
      outboxes.push(outbox)

      const held = outbox.enqueueHeld([removeChecked('a')])
      await held.stored
      await settle()
      expect(items.removeChecked).not.toHaveBeenCalled()

      held.release()
      await settle()
      expect(items.removeChecked).toHaveBeenCalledWith(LIST, ['a'])
    })
  })
})

describe('outbox across tabs', () => {
  it('tells the listeners of other tabs', async () => {
    // BroadcastChannel delivers on the real event loop.
    vi.useRealTimers()
    const first = open()
    const second = open()
    const listener = vi.fn()
    second.subscribe(listener)

    await first.enqueue(creation('milk'))

    await vi.waitFor(() => expect(listener).toHaveBeenCalled())
  })
})
