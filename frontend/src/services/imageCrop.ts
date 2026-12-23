// Changing which part of a recipe's image is shown (#285, ADR 0018, point
// 2): the numbers behind the crop sheet of the editor. The pictures
// themselves are placed by the CSS of RecipePicture.vue; visiblePart() is
// the same calculation, to draw what a frame shows onto the whole image.

import type { ImageCrop } from './recipeImageChange'

export const ZOOM_MIN = 1
export const ZOOM_MAX = 4
/** One step of the slider. */
export const ZOOM_STEP = 0.1
/** One press of − or +. */
export const ZOOM_BUTTON_STEP = 0.2
/** How far one press of an arrow key moves the point, as a share of the image. */
export const POINT_STEP = 0.02

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))
// Three digits are finer than a pixel of any frame, and 0.1 + 0.2 stays 0.3.
const rounded = (value: number) => Math.round(value * 1000) / 1000

/** A part of an image, all four as shares of its width and height (0 to 1). */
export interface ImagePart {
  left: number
  top: number
  width: number
  height: number
}

/**
 * The part of an image that a frame shows; both ratios are width by height.
 * At zoom 1 the image just fills the frame. The point is in the middle, as
 * far as the edges of the image allow.
 */
export function visiblePart(imageRatio: number, frameRatio: number, crop: ImageCrop): ImagePart {
  const width = Math.min(1, frameRatio / imageRatio) / crop.zoom
  const height = Math.min(1, imageRatio / frameRatio) / crop.zoom
  return {
    left: clamp(crop.focusX - width / 2, 0, 1 - width),
    top: clamp(crop.focusY - height / 2, 0, 1 - height),
    width,
    height,
  }
}

/** The crop with its point at this place, or at the edge next to it. */
export function pointAt(crop: ImageCrop, x: number, y: number): ImageCrop {
  return { ...crop, focusX: rounded(clamp(x, 0, 1)), focusY: rounded(clamp(y, 0, 1)) }
}

/** The crop with this zoom, or the nearest one there is. */
export function zoomTo(crop: ImageCrop, zoom: number): ImageCrop {
  return { ...crop, zoom: rounded(clamp(zoom, ZOOM_MIN, ZOOM_MAX)) }
}

/** Whether both show the same part of the same image. */
export function sameCrop(a: ImageCrop, b: ImageCrop): boolean {
  return a.focusX === b.focusX && a.focusY === b.focusY && a.zoom === b.zoom
}
