import type { LocationQuery, LocationQueryRaw, RouteLocationRaw } from 'vue-router'

import { RECIPE_AREAS, type RecipeArea } from '@/services/recipeCollection'

// The areas of the recipes one can open, from the collection's own list;
// "Discover" comes later (#285).
export { RECIPE_AREAS, type RecipeArea }

/** The query parameter that names the area; "mine" has none (`/recipes`). */
export const RECIPE_AREA_QUERY_KEY = 'area'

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
