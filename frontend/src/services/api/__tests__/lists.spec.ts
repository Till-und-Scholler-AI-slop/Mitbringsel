import { afterEach, describe, expect, it, vi } from 'vitest'

import { makeList } from '@/test/fixtures'
import { stubFetch, withSignal } from '@/test/helpers'
import type { List } from '@/types/api'

import { listsService } from '../lists'

function list(id: string, name: string): List {
  return makeList({ id, name })
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('listsService', () => {
  it('lists the active lists of a group', async () => {
    stubFetch(() => Response.json({ lists: [list('l1', 'Supermarkt')] }))

    await expect(listsService.list('g1', { includeArchived: false })).resolves.toEqual([
      list('l1', 'Supermarkt'),
    ])
    expect(fetch).toHaveBeenCalledWith('/api/v1/groups/g1/lists', withSignal())
  })

  it('asks for archived lists, too, when told to', async () => {
    stubFetch(() => Response.json({ lists: [] }))

    await listsService.list('g1', { includeArchived: true })

    expect(fetch).toHaveBeenCalledWith('/api/v1/groups/g1/lists?includeArchived=true', withSignal())
  })

  it('creates a list in a group', async () => {
    stubFetch(() => Response.json(list('l1', 'Baumarkt'), { status: 201 }))

    await expect(listsService.create('g1', 'Baumarkt', 'hardware')).resolves.toEqual(
      list('l1', 'Baumarkt'),
    )
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/groups/g1/lists',
      withSignal({
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: '{"name":"Baumarkt","icon":"hardware"}',
      }),
    )
  })

  it('changes name and icon of a list', async () => {
    stubFetch(() => Response.json(list('l1', 'Drogerie')))

    await expect(listsService.update('l1', 'Drogerie', 'drugstore')).resolves.toEqual(
      list('l1', 'Drogerie'),
    )
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/lists/l1',
      withSignal({
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: '{"name":"Drogerie","icon":"drugstore"}',
      }),
    )
  })

  it('archives and unarchives a list', async () => {
    stubFetch(() => Response.json(list('l1', 'Supermarkt')))

    await listsService.setArchived('l1', true)
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/v1/lists/l1/archived',
      withSignal({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: '{"archived":true}',
      }),
    )

    await listsService.setArchived('l1', false)
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/v1/lists/l1/archived',
      withSignal({
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: '{"archived":false}',
      }),
    )
  })

  it('deletes a list', async () => {
    stubFetch(() => new Response(null, { status: 204 }))

    await expect(listsService.remove('l1')).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledWith('/api/v1/lists/l1', withSignal({ method: 'DELETE' }))
  })
})
