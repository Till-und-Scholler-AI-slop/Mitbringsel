import type {
  CreateRecipeRequest,
  Recipe,
  RecipeCollection,
  RecipeContent,
  RecipeList,
  RecipeSummary,
  ReplaceRecipeRequest,
} from '@/types/api'

import { apiDelete, apiGet, apiPostJson, apiPut, apiPutJson } from './client'

/** What the recipes store needs from the backend; tests replace it with a fake. */
export interface RecipesService {
  /**
   * Creates a recipe of the logged-in user. With an `id` the server already
   * knows from this user, it answers that recipe unchanged instead (200), so
   * repeating a create is harmless.
   */
  create(req: CreateRecipeRequest): Promise<Recipe>
  /** One readable recipe; RECIPE_NOT_FOUND (404) if it is gone or not readable. */
  get(id: string): Promise<Recipe>
  /**
   * The readable recipes among `ids` (1 to MAX_RECIPES_PER_GET), in no
   * particular order; unknown and unreadable ones are left out. No IDs
   * answer an empty list without a request.
   */
  getMany(ids: string[]): Promise<Recipe[]>
  /** The user's collection: own, saved and household recipes, without paging. */
  collection(): Promise<RecipeSummary[]>
  /**
   * Replaces the content of an own recipe. `baseSeq` is the serverSeq the
   * edit started from; RECIPE_OUTDATED (409) if it was saved again since.
   */
  replace(id: string, baseSeq: number, content: RecipeContent): Promise<Recipe>
  /** Deletes an own recipe. */
  remove(id: string): Promise<void>
  /**
   * Bookmarks someone else's recipe ("Merken"); again is fine.
   * RECIPE_NOT_FOUND (404) if it is gone or not readable,
   * TOO_MANY_RECIPE_SAVES (409) at the limit.
   */
  save(id: string): Promise<void>
  /** Takes the bookmark away; fine without one and for a recipe that is gone. */
  unsave(id: string): Promise<void>
}

/** The most IDs one getMany() call may send (api/openapi.yaml, getRecipes). */
export const MAX_RECIPES_PER_GET = 50

const RECIPES_PATH = '/recipes'
const COLLECTION_PATH = '/me/recipes'
const recipePath = (id: string) => `${RECIPES_PATH}/${id}`
const savePath = (id: string) => `${recipePath(id)}/save`
// The contract sends the IDs as one comma-separated parameter (style form,
// explode false). UUIDs need no encoding, the comma stays a comma.
const manyPath = (ids: string[]) => `${RECIPES_PATH}?ids=${ids.join(',')}`

export const recipesService: RecipesService = {
  create: (req) => apiPostJson<Recipe>(RECIPES_PATH, req),
  get: (id) => apiGet<Recipe>(recipePath(id)),
  getMany: async (ids) =>
    ids.length === 0 ? [] : (await apiGet<RecipeList>(manyPath(ids))).recipes,
  collection: async () => (await apiGet<RecipeCollection>(COLLECTION_PATH)).recipes,
  replace: (id, baseSeq, content) => {
    const body: ReplaceRecipeRequest = { baseSeq, recipe: content }
    return apiPutJson<Recipe>(recipePath(id), body)
  },
  remove: (id) => apiDelete(recipePath(id)),
  save: (id) => apiPut(savePath(id)),
  unsave: (id) => apiDelete(savePath(id)),
}
