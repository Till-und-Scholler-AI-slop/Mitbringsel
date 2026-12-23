import type {
  CreateRecipeRequest,
  Recipe,
  RecipeCollection,
  RecipeContent,
  RecipeImageMeta,
  RecipeImageSize,
  RecipeImageState,
  RecipeList,
  RecipeSummary,
  ReplaceRecipeRequest,
  SetRecipeImageCropRequest,
} from '@/types/api'

import { withImageDefaults } from '../recipeImage'
import {
  API_BASE,
  apiDelete,
  apiDeleteWithResponse,
  apiGet,
  apiPostJson,
  apiPut,
  apiPutJson,
  apiUpload,
  type RequestOptions,
  type UploadOptions,
} from './client'

/** An image to upload: what it is called, which part is shown, and its two files. */
export interface ImageUpload {
  meta: RecipeImageMeta
  /** JPEG files without metadata (withoutMetadata), anything else is refused. */
  large: ArrayBuffer
  preview: ArrayBuffer
}

/** What the recipes store needs from the backend; tests replace it with a fake. */
export interface RecipesService {
  /**
   * Creates a recipe of the logged-in user. With an `id` the server already
   * knows from this user, it answers that recipe unchanged instead (200), so
   * repeating a create is harmless.
   */
  create(req: CreateRecipeRequest): Promise<Recipe>
  /** One readable recipe; RECIPE_NOT_FOUND (404) if it is gone or not readable. */
  get(id: string, options?: RequestOptions): Promise<Recipe>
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
  /**
   * Uploads the image of an own recipe. All three changes of an image name
   * in `baseSeq` the imageSeq they started from, RECIPE_IMAGE_OUTDATED (409)
   * if it changed since, and repeating them is harmless. Repeating an upload
   * does not change the crop: compare it with the one in the answer.
   */
  putImage(id: string, upload: ImageUpload, options?: UploadOptions): Promise<RecipeImageState>
  /** Changes which part of the image is shown. */
  setImageCrop(
    id: string,
    req: SetRecipeImageCropRequest,
    options?: RequestOptions,
  ): Promise<RecipeImageState>
  /** Removes the image. */
  removeImage(id: string, baseSeq: number, options?: RequestOptions): Promise<RecipeImageState>
}

/** The most IDs one getMany() call may send (api/openapi.yaml, getRecipes). */
export const MAX_RECIPES_PER_GET = 50

const RECIPES_PATH = '/recipes'
const COLLECTION_PATH = '/me/recipes'
const recipePath = (id: string) => `${RECIPES_PATH}/${id}`
const savePath = (id: string) => `${recipePath(id)}/save`
const imagePath = (id: string) => `${recipePath(id)}/image`
// The contract sends the IDs as one comma-separated parameter (style form,
// explode false). UUIDs need no encoding, the comma stays a comma.
const manyPath = (ids: string[]) => `${RECIPES_PATH}?ids=${ids.join(',')}`

/**
 * The address of a file of an image, for an <img>. `imageId` is
 * `Recipe.image.id`: another picture has another address.
 */
export function recipeImageUrl(recipeId: string, imageId: string, size: RecipeImageSize): string {
  return `${API_BASE}${recipePath(recipeId)}/images/${imageId}/${size}`
}

// The server reads the parts in this order. As Blobs, so they have a type;
// their file name is always "blob" and never the one of the photo.
function imageForm({ meta, large, preview }: ImageUpload): FormData {
  const form = new FormData()
  form.append('meta', new Blob([JSON.stringify(meta)], { type: 'application/json' }))
  form.append('large', new Blob([large], { type: 'image/jpeg' }))
  form.append('preview', new Blob([preview], { type: 'image/jpeg' }))
  return form
}

// Every recipe and summary goes through withImageDefaults: a server from
// before the images (after a rollback) answers without the two fields.
export const recipesService: RecipesService = {
  create: async (req) => withImageDefaults(await apiPostJson<Recipe>(RECIPES_PATH, req)),
  get: async (id, options) => withImageDefaults(await apiGet<Recipe>(recipePath(id), options)),
  getMany: async (ids) =>
    ids.length === 0
      ? []
      : (await apiGet<RecipeList>(manyPath(ids))).recipes.map((r) => withImageDefaults(r)),
  collection: async () =>
    (await apiGet<RecipeCollection>(COLLECTION_PATH)).recipes.map((s) => withImageDefaults(s)),
  replace: async (id, baseSeq, content) => {
    const body: ReplaceRecipeRequest = { baseSeq, recipe: content }
    return withImageDefaults(await apiPutJson<Recipe>(recipePath(id), body))
  },
  remove: (id) => apiDelete(recipePath(id)),
  save: (id) => apiPut(savePath(id)),
  unsave: (id) => apiDelete(savePath(id)),
  putImage: (id, upload, options) => apiUpload(imagePath(id), imageForm(upload), options),
  setImageCrop: (id, req, options) => apiPutJson(`${imagePath(id)}/crop`, req, options),
  removeImage: (id, baseSeq, options) =>
    apiDeleteWithResponse(`${imagePath(id)}?baseSeq=${baseSeq}`, options),
}
