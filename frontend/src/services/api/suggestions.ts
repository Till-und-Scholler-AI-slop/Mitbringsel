import type { ItemSuggestion, ItemSuggestionList, SetItemCategoryRequest } from '@/types/api'

import { apiDelete, apiGet, apiPutJson } from './client'

/** What the suggestions store needs from the backend; tests replace it with a fake. */
export interface SuggestionsService {
  /** The household's remembered item suggestions, most recently used first. */
  list(groupId: string): Promise<ItemSuggestion[]>
  /** Forgets a single suggestion of the household (idempotent). */
  remove(groupId: string, suggestionId: string): Promise<void>
  /**
   * Assigns an item name to a category for the whole household, or takes the
   * assignment back (`category: null`). Every member may do this. The later
   * clock wins (ADR 0020); answers the suggestion as stored now, also if this
   * assignment lost.
   */
  setCategory(groupId: string, request: SetItemCategoryRequest): Promise<ItemSuggestion>
}

const groupSuggestionsPath = (groupId: string) => `/groups/${groupId}/suggestions`
const groupItemCategoriesPath = (groupId: string) => `/groups/${groupId}/item-categories`

export const suggestionsService: SuggestionsService = {
  list: async (groupId) =>
    (await apiGet<ItemSuggestionList>(groupSuggestionsPath(groupId))).suggestions,
  remove: (groupId, suggestionId) => apiDelete(`${groupSuggestionsPath(groupId)}/${suggestionId}`),
  setCategory: (groupId, request) =>
    apiPutJson<ItemSuggestion>(groupItemCategoriesPath(groupId), request),
}
