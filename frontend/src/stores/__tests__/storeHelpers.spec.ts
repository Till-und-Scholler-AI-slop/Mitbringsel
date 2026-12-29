import { effectScope } from 'vue'
import { describe, expect, it, vi } from 'vitest'

import { deferred } from '@/test/helpers'

import {
  coalesce,
  compareCreatedAt,
  createLoadOrder,
  insertSorted,
  isOutdated,
  newerByServerSeq,
  unsubscribeOnDispose,
} from '../storeHelpers'

describe('compareCreatedAt', () => {
  it('orders earlier timestamps before later ones', () => {
    const a = { createdAt: '2026-01-01T10:00:00Z', id: 'b' }
    const b = { createdAt: '2026-01-01T11:00:00Z', id: 'a' }

    expect(compareCreatedAt(a, b)).toBeLessThan(0)
    expect(compareCreatedAt(b, a)).toBeGreaterThan(0)
  })

  it('breaks ties on equal timestamps by id', () => {
    const a = { createdAt: '2026-01-01T10:00:00Z', id: 'a' }
    const b = { createdAt: '2026-01-01T10:00:00Z', id: 'b' }

    expect(compareCreatedAt(a, b)).toBeLessThan(0)
    expect(compareCreatedAt(b, a)).toBeGreaterThan(0)
  })

  it('compares timestamps as instants, not as strings', () => {
    const earlier = { createdAt: '2026-01-01T10:00:00.25Z', id: 'z' }
    const later = { createdAt: '2026-01-01T10:00:00.5Z', id: 'a' }

    expect(compareCreatedAt(earlier, later)).toBeLessThan(0)
    expect(compareCreatedAt(later, earlier)).toBeGreaterThan(0)
  })

  it('returns 0 when timestamp and id are equal', () => {
    const a = { createdAt: '2026-01-01T10:00:00Z', id: 'same' }
    const b = { createdAt: '2026-01-01T10:00:00Z', id: 'same' }

    expect(compareCreatedAt(a, b)).toBe(0)
  })
})

describe('insertSorted', () => {
  const byNumber = (a: number, b: number) => a - b

  it.each([
    { label: 'empty array', initial: [] as number[], value: 5, expected: [5] },
    { label: 'front', initial: [2, 4, 6], value: 1, expected: [1, 2, 4, 6] },
    { label: 'middle', initial: [2, 4, 6], value: 5, expected: [2, 4, 5, 6] },
    { label: 'end', initial: [2, 4, 6], value: 9, expected: [2, 4, 6, 9] },
  ])('inserts at the $label', ({ initial, value, expected }) => {
    const arr = [...initial]
    insertSorted(arr, value, byNumber)
    expect(arr).toEqual(expected)
  })

  it('is stable for equal elements', () => {
    const first = { key: 1, tag: 'first' }
    const second = { key: 1, tag: 'second' }
    const arr = [first]

    insertSorted(arr, second, (a, b) => a.key - b.key)

    expect(arr).toEqual([first, second])
  })
})

describe('isOutdated', () => {
  it.each([
    { mode: 'event' as const, incoming: 1, held: 2, expected: true },
    { mode: 'event' as const, incoming: 2, held: 2, expected: true },
    { mode: 'event' as const, incoming: 3, held: 2, expected: false },
    { mode: 'answer' as const, incoming: 1, held: 2, expected: true },
    { mode: 'answer' as const, incoming: 2, held: 2, expected: false },
    { mode: 'answer' as const, incoming: 3, held: 2, expected: false },
  ])(
    'returns $expected for mode=$mode with incoming=$incoming and held=$held',
    ({ mode, incoming, held, expected }) => {
      expect(isOutdated({ serverSeq: incoming }, { serverSeq: held }, mode)).toBe(expected)
    },
  )
})

describe('newerByServerSeq', () => {
  it('returns the server state when held is undefined', () => {
    const server = { serverSeq: 2, label: 'server' }
    expect(newerByServerSeq(undefined, server)).toBe(server)
  })

  it.each([
    { label: 'held is older', heldSeq: 1, serverSeq: 2, winner: 'server' },
    { label: 'held is equal (server wins)', heldSeq: 2, serverSeq: 2, winner: 'server' },
    { label: 'held is newer', heldSeq: 3, serverSeq: 2, winner: 'held' },
  ])('picks $winner when $label', ({ heldSeq, serverSeq, winner }) => {
    const held = { serverSeq: heldSeq, label: 'held' }
    const server = { serverSeq, label: 'server' }
    expect(newerByServerSeq(held, server)).toBe(winner === 'held' ? held : server)
  })
})

describe('createLoadOrder', () => {
  it('counts an answer unless a later load was answered', () => {
    const order = createLoadOrder()

    expect(order.claimAnswer('l1', 2)).toBe(true)
    expect(order.claimAnswer('l1', 1)).toBe(false)
    expect(order.claimAnswer('l1', 3)).toBe(true)
  })

  it('counts an answer after a later load failed, but not that failure once more', () => {
    const order = createLoadOrder()

    expect(order.claimError('l1', 3, 'NETWORK')).toBe(true)
    expect(order.claimError('l1', 2, 'NETWORK')).toBe(false)
    expect(order.claimAnswer('l1', 1)).toBe(true)
    // Older than the failure at 3, though newer than the answer.
    expect(order.claimError('l1', 2, 'NETWORK')).toBe(false)
  })

  it('does not count a failure after a later load was answered', () => {
    const order = createLoadOrder()
    order.claimAnswer('l1', 2)

    expect(order.claimError('l1', 1, 'NETWORK')).toBe(false)
    expect(order.claimError('l1', 3, 'NETWORK')).toBe(true)
  })

  it.each(['LIST_NOT_FOUND', 'GROUP_NOT_FOUND', 'ITEM_NOT_FOUND'])(
    'takes %s for an answer',
    (code) => {
      const order = createLoadOrder()

      // Also after a later load failed: it says more than the failure.
      order.claimError('l1', 3, 'NETWORK')
      expect(order.claimError('l1', 2, code)).toBe(true)
      expect(order.claimAnswer('l1', 1)).toBe(false)
      expect(order.hasAnswer('l1')).toBe(true)
    },
  )

  it('has no answer after a failure', () => {
    const order = createLoadOrder()
    order.claimError('l1', 1, 'INTERNAL')

    expect(order.hasAnswer('l1')).toBe(false)
  })

  it('keeps keys apart and forgets them', () => {
    const order = createLoadOrder()
    order.claimAnswer('l1', 5)
    order.claimError('l2', 5, 'NETWORK')

    expect(order.claimAnswer('l3', 1)).toBe(true)
    order.forget('l1')
    expect(order.hasAnswer('l1')).toBe(false)
    expect(order.claimAnswer('l1', 1)).toBe(true)
    order.clear()
    expect(order.hasAnswer('l3')).toBe(false)
    expect(order.claimError('l2', 1, 'NETWORK')).toBe(true)
  })
})

describe('unsubscribeOnDispose', () => {
  it('calls every unsubscribe function when the effect scope stops', () => {
    const first = vi.fn()
    const second = vi.fn()
    const scope = effectScope()

    scope.run(() => {
      unsubscribeOnDispose([first, second])
    })

    expect(first).not.toHaveBeenCalled()
    expect(second).not.toHaveBeenCalled()

    scope.stop()

    expect(first).toHaveBeenCalledTimes(1)
    expect(second).toHaveBeenCalledTimes(1)
  })
})

describe('coalesce', () => {
  it('runs at once when nothing runs', async () => {
    const run = vi.fn(() => Promise.resolve())
    const call = coalesce(run)

    await call()
    await call()

    expect(run).toHaveBeenCalledTimes(2)
  })

  it('runs once more after the running one for all calls in between', async () => {
    const first = deferred<void>()
    const run = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(undefined)
    const call = coalesce(run)

    void call()
    const second = call()
    const third = call()
    expect(second).toBe(third)
    expect(run).toHaveBeenCalledTimes(1)

    first.resolve()
    await third

    expect(run).toHaveBeenCalledTimes(2)
  })

  it('still runs again after a failed run', async () => {
    const first = deferred<void>()
    const run = vi.fn().mockReturnValueOnce(first.promise).mockResolvedValue(undefined)
    const call = coalesce(run)

    const failing = call()
    const again = call()
    first.reject(new Error('offline'))

    await expect(failing).rejects.toThrow('offline')
    await again
    expect(run).toHaveBeenCalledTimes(2)
  })
})
