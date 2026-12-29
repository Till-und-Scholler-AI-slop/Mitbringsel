import type { LocationQuery, LocationQueryRaw, RouteLocationRaw } from 'vue-router'

import {
  collectionAreas,
  RECIPE_AREAS,
  searchEntries,
  type RecipeArea,
} from '@/services/recipeCollection'
import { draftChanges } from '@/services/recipeEditor'
import { filterFromQuery, matcherFor, type RecipeFilter } from '@/services/recipeFilter'
import type { MineEntry } from '@/stores/recipes'

// The areas of the recipes one can open, from the collection's own list;
// "Discover" comes later (#285).
export { RECIPE_AREAS, type RecipeArea }

/** The query parameter that names the area; "mine" has none (`/recipes`). */
export const RECIPE_AREA_QUERY_KEY = 'area'

/** The query parameter that holds the search; none without a search. */
export const RECIPE_SEARCH_QUERY_KEY = 'q'

/**
 * The area a query names: `?area=households|saved`, else "mine". An
 * unknown value (an old link, a typo) is dropped silently.
 */
export function recipeAreaOf(query: LocationQuery): RecipeArea {
  const value = query[RECIPE_AREA_QUERY_KEY]
  return RECIPE_AREAS.find((area) => area !== 'mine' && area === value) ?? 'mine'
}

/**
 * Where an area lives: the route `recipes` with `?area=` (none for "mine"),
 * plus the other query values the caller wants to keep (search, filters).
 */
export function recipeAreaLocation(
  area: RecipeArea,
  query: LocationQueryRaw = {},
): RouteLocationRaw {
  const rest = { ...query }
  delete rest[RECIPE_AREA_QUERY_KEY]
  return {
    name: 'recipes',
    query: area === 'mine' ? rest : { ...rest, [RECIPE_AREA_QUERY_KEY]: area },
  }
}

/**
 * The search a query holds (`?q=`), as typed; empty without one. Of a
 * repeated parameter the first counts.
 */
export function recipeSearchOf(query: LocationQuery): string {
  const value = query[RECIPE_SEARCH_QUERY_KEY]
  const first = Array.isArray(value) ? value[0] : value
  return first ?? ''
}

/** What the route `recipes` hands `RecipesView`. */
export interface RecipesViewProps {
  area: RecipeArea
  /** The search in the address; empty without one. */
  q: string
  /** The filter in the address; unknown values dropped (filterFromQuery). */
  filter: RecipeFilter
}

/**
 * The props of the route `recipes`, read from its query. The view stays
 * behind the desktop windows (settings, manage household), where
 * `useRoute()` gives the window's route: so it reads nothing from the
 * route itself.
 */
export function recipesViewProps(route: { query: LocationQuery }): RecipesViewProps {
  return {
    area: recipeAreaOf(route.query),
    q: recipeSearchOf(route.query),
    filter: filterFromQuery(route.query),
  }
}

/**
 * Whether the page with this query has a tile for an own recipe or draft: it
 * shows "mine", and the entry matches its search and filter.
 */
export function showsMine(entry: MineEntry, query: LocationQuery): boolean {
  const { area, q, filter } = recipesViewProps({ query })
  if (area !== 'mine') return false
  const { mine } = collectionAreas({ mine: [entry], collection: [], draftChanges })
  const matches = matcherFor(filter)
  return searchEntries(mine, q).some((result) => matches(result.entry))
}
