// The image of a recipe on this device (#285, ADR 0018): which of two
// states is the newer one, and which of its two files a frame needs. How a
// frame shows it (point and zoom) is CSS, see RecipePicture.vue.

import type { RecipeImage, RecipeImageSize, RecipeImageState } from '@/types/api'

/** The longest side of the small file in pixels, at most (api/openapi.yaml, putRecipeImage). */
export const PREVIEW_MAX_SIDE = 640

/**
 * How far the small file may be enlarged before the large one is loaded, in
 * pixels of the screen per pixel of the file. Above 1, as a tile on a phone
 * with three pixels per CSS pixel needs slightly more than the small file
 * has: nobody sees that, and the large file is several times as big.
 */
const PREVIEW_MAX_ENLARGED = 1.5

/**
 * `recipe` with the image fields filled in where they are missing: a copy
 * stored on the device or an answer of the server from before the images.
 * 0 is older than every image, so the next one the server names wins.
 */
export function withImageDefaults<T extends Partial<RecipeImageState>>(
  recipe: T,
): T & RecipeImageState {
  return { ...recipe, image: recipe.image ?? null, imageSeq: recipe.imageSeq ?? 0 }
}

/**
 * The newer image of two versions of a recipe, by imageSeq; the one of the
 * server if both are the same. On its own, next to serverSeq: that one does
 * not change with the image. "No image" can be the newer one (removed).
 */
export function newerImage(
  held: RecipeImageState | undefined,
  server: RecipeImageState,
): RecipeImageState {
  const { image, imageSeq } = held && held.imageSeq > server.imageSeq ? held : server
  return { image, imageSeq }
}

/**
 * The file a frame of this size (in CSS pixels) needs: the small one, as
 * long as it is not visibly enlarged. The large one for a strong zoom, and
 * for a wide frame on a sharp display (one tile per row, large font).
 */
export function imageSizeFor(
  image: RecipeImage,
  frame: { width: number; height: number },
  pixelRatio: number,
): RecipeImageSize {
  // As wide as the frame or as high, whichever leaves nothing free.
  const scale = Math.max(frame.width / image.width, frame.height / image.height) * image.zoom
  const longestSide = Math.max(image.width, image.height) * scale * pixelRatio
  return longestSide > PREVIEW_MAX_SIDE * PREVIEW_MAX_ENLARGED ? 'large' : 'preview'
}
