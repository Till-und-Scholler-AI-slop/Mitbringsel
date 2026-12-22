import { afterEach, describe, expect, it, vi } from 'vitest'

import { makeItem } from '@/test/fixtures'
import { stubFetch, withSignal } from '@/test/helpers'
import type { Item } from '@/types/api'

import { itemsService } from '../items'

function item(id: string, name: string): Item {
  return makeItem({ id, name, createdBy: null, updatedBy: null })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('itemsService', () => {
  it('lists the items of a list', async () => {
    stubFetch(() => Response.json({ items: [item('i1', 'Milch')] }))

    await expect(itemsService.list('l1')).resolves.toEqual([item('i1', 'Milch')])
    expect(fetch).toHaveBeenCalledWith('/api/v1/lists/l1/items', withSignal())
  })

  it('lists the items of all active lists of a group', async () => {
    const answer = { listIds: ['l1', 'l2'], items: [item('i1', 'Milch')] }
    stubFetch(() => Response.json(answer))

    await expect(itemsService.listGroup('g1')).resolves.toEqual(answer)
    expect(fetch).toHaveBeenCalledWith('/api/v1/groups/g1/items', withSignal())
  })

  it('creates an item in a list', async () => {
    stubFetch(() => Response.json(item('i1', 'Milch'), { status: 201 }))

    await expect(
      itemsService.create('l1', { name: 'Milch', quantity: 2, unit: 'l' }),
    ).resolves.toEqual(item('i1', 'Milch'))
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/lists/l1/items',
      withSignal({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"name":"Milch","quantity":2,"unit":"l"}',
      }),
    )
  })

  it('sends only the fields to change, and null to remove a value', async () => {
    stubFetch(() => Response.json(item('i1', 'Milch')))

    await itemsService.update('i1', { note: null, checked: true })

    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/items/i1',
      withSignal({
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: '{"note":null,"checked":true}',
      }),
    )
  })

  it('deletes an item', async () => {
    stubFetch(() => new Response(null, { status: 204 }))

    await expect(itemsService.remove('i1')).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledWith('/api/v1/items/i1', withSignal({ method: 'DELETE' }))
  })

  it('adds the ingredients of a recipe in one request', async () => {
    const answer = { items: [item('i1', 'Milch')], deleted: [{ itemId: 'i2', serverSeq: 7 }] }
    stubFetch(() => Response.json(answer))
    const batch = {
      recipeId: 'r1',
      clock: '0000019a2b3c4d5e-0000-3f2a9c',
      creates: [{ id: 'i1', name: 'Milch' }],
      updates: [],
    }

    await expect(itemsService.addBatch('l1', batch)).resolves.toEqual(answer)
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/lists/l1/items/batch',
      withSignal({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(batch),
      }),
    )
  })

  it('removes checked items and answers what was deleted', async () => {
    const deleted = [{ itemId: 'i1', serverSeq: 7 }]
    stubFetch(() => Response.json({ items: deleted }))

    await expect(itemsService.removeChecked('l1', ['i1', 'i2'])).resolves.toEqual(deleted)
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/lists/l1/items/remove-checked',
      withSignal({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"itemIds":["i1","i2"]}',
      }),
    )
  })
})
