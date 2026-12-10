import type { ActivityList } from '@/types/api'

import { apiGet } from './client'

/** What the activity store needs from the backend; tests replace it with a fake. */
export interface ActivityService {
  /** One page of a group's activity feed, newest first. */
  list(groupId: string, options?: { before?: string; limit?: number }): Promise<ActivityList>
}

const groupActivityPath = (groupId: string) => `/groups/${groupId}/activity`

export const activityService: ActivityService = {
  list: (groupId, options) => {
    const params = new URLSearchParams()
    if (options?.before !== undefined) params.set('before', options.before)
    if (options?.limit !== undefined) params.set('limit', String(options.limit))
    const query = params.size > 0 ? `?${params.toString()}` : ''
    return apiGet<ActivityList>(`${groupActivityPath(groupId)}${query}`)
  },
}
