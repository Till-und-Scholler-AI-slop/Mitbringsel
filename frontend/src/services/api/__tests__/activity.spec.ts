import { afterEach, describe, expect, it, vi } from 'vitest'

import type { ActivityEntry, ActivityList } from '@/types/api'

import { activityService } from '../activity'

function entry(id: string): ActivityEntry {
  return {
    id,
    groupId: 'g1',
    listId: 'l1',
    actorId: 'u1',
    actorName: 'Anna',
    actorAvatarUrl: null,
    kind: 'added',
    itemName: 'Milch',
    listName: null,
    detail: null,
    createdAt: '2026-04-10T10:00:00Z',
  }
}

function stubFetch(makeResponse: () => Response) {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(makeResponse())),
  )
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('activityService', () => {
  it('loads the newest page without a query string when no options are given', async () => {
    const page: ActivityList = { entries: [entry('a1')], nextCursor: 'cur-1' }
    stubFetch(() => Response.json(page))

    await expect(activityService.list('g1')).resolves.toEqual(page)
    expect(fetch).toHaveBeenCalledWith('/api/v1/groups/g1/activity', undefined)
  })

  it('passes before and limit as query parameters', async () => {
    const page: ActivityList = { entries: [], nextCursor: null }
    stubFetch(() => Response.json(page))

    await activityService.list('g1', { before: 'cur-1', limit: 20 })
    expect(fetch).toHaveBeenLastCalledWith(
      '/api/v1/groups/g1/activity?before=cur-1&limit=20',
      undefined,
    )

    await activityService.list('g1', { before: 'cur-2' })
    expect(fetch).toHaveBeenLastCalledWith('/api/v1/groups/g1/activity?before=cur-2', undefined)

    await activityService.list('g1', { limit: 10 })
    expect(fetch).toHaveBeenLastCalledWith('/api/v1/groups/g1/activity?limit=10', undefined)
  })
})
