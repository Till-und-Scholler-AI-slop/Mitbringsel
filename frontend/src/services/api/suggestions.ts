import type { ItemSuggestion, ItemSuggestionList } from '@/types/api'

import { apiDelete, apiGet } from './client'

/** What the suggestions store needs from the backend; tests replace it with a fake. */
export interface SuggestionsService {
  /** The household's remembered item suggestions, most recently used first. */
  list(groupId: string): Promise<ItemSuggestion[]>
  /** Forgets a single suggestion of the household (idempotent). */
  remove(groupId: string, suggestionId: string): Promise<void>
}

const groupSuggestionsPath = (groupId: string) => `/groups/${groupId}/suggestions`

export const suggestionsService: SuggestionsService = {
  list: async (groupId) =>
    (await apiGet<ItemSuggestionList>(groupSuggestionsPath(groupId))).suggestions,
  remove: (groupId, suggestionId) => apiDelete(`${groupSuggestionsPath(groupId)}/${suggestionId}`),
}
