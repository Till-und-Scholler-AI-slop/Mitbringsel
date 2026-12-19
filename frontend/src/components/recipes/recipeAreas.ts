import type { LocationQueryRaw, RouteLocationRaw } from 'vue-router'

/** The areas of the recipes one can open; "Discover" comes later (#285). */
export const RECIPE_AREAS = ['mine', 'households', 'saved'] as const

export type RecipeArea = (typeof RECIPE_AREAS)[number]

/** The query parameter that names the area; "mine" has none (`/recipes`). */
export const RECIPE_AREA_QUERY_KEY = 'area'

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
