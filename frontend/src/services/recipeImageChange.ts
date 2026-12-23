// The rules for a change of a recipe's image that is not on the server yet
// (#285, ADR 0018): what it is, and what to do when the image was changed
// elsewhere meanwhile. Pure functions; stores/recipeImages.ts sends.

import type { RecipeImage, RecipeImageState } from '@/types/api'

/** Which part of an image is shown (ADR 0018, point 2). */
export type ImageCrop = Pick<RecipeImage, 'focusX' | 'focusY' | 'zoom'>

/** The whole image, as far as a frame can show it. */
export const CENTERED: ImageCrop = { focusX: 0.5, focusY: 0.5, zoom: 1 }

interface ChangeBase {
  /** New with every change made here, so two of them can be told apart. */
  key: string
  changedAt: string
  /** When its draft was saved; only for a change that waits. */
  savedAt?: string
  /**
   * The image the change started from, as the server had it. Sending names
   * its imageSeq; the rest tells what happened elsewhere since.
   */
  base: RecipeImageState
  /** The error code, if the server refused it for good. */
  refused?: string
  /** Changed elsewhere: what the server had when it was asked. The user has to choose. */
  conflict?: RecipeImageState
}

/** `image` is always how it should look afterwards. */
export type ImageChange = ChangeBase &
  (
    | { kind: 'new'; image: RecipeImage; large: ArrayBuffer; preview: ArrayBuffer }
    | { kind: 'crop'; image: RecipeImage }
    | { kind: 'removed'; image: null }
  )

export type ImageChangeKind = ImageChange['kind']

/**
 * What this device stores about the image of one recipe. A saved recipe can
 * have both: a change that waits and, on top of it, the one of a draft.
 */
export interface ImageEntry {
  /** The ID of the recipe. */
  id: string
  /** The change of the draft; becomes `waiting` when the draft is saved. */
  draft?: ImageChange
  /** The change of the saved recipe that is not on the server yet. */
  waiting?: ImageChange
  /**
   * What was sent without an answer. If the server has one of these, it was
   * this device, and nobody has to be asked.
   */
  attempts: (RecipeImage | null)[]
}

/** Whether both show the same: the same image with the same crop, or none. */
export function sameImage(a: RecipeImage | null, b: RecipeImage | null): boolean {
  if (!a || !b) return a === b
  return a.id === b.id && a.focusX === b.focusX && a.focusY === b.focusY && a.zoom === b.zoom
}

const among = (images: (RecipeImage | null)[], image: RecipeImage | null) =>
  images.some((i) => sameImage(i, image))

/** `entry`, or undefined if it says nothing (any more). */
export function pruned(entry: ImageEntry): ImageEntry | undefined {
  return entry.draft || entry.waiting || entry.attempts.length > 0 ? entry : undefined
}

/**
 * The entry after the server answered `now` to a change that started from
 * `fromSeq`, or after the user saw `now`: changes that started from there
 * now start from `now`. A new image that is on the server already only needs
 * its crop.
 */
export function rebased(entry: ImageEntry, fromSeq: number, now: RecipeImageState): ImageEntry {
  const move = (change: ImageChange | undefined): ImageChange | undefined => {
    if (change?.base.imageSeq !== fromSeq) return change
    const { key, changedAt, savedAt, image } = change
    if (change.kind === 'new' && image?.id === now.image?.id) {
      return { key, changedAt, savedAt, kind: 'crop', image: change.image, base: now }
    }
    return { ...change, base: now, conflict: undefined }
  }
  return { ...entry, draft: move(entry.draft), waiting: move(entry.waiting) }
}

/** What to do with a change, now that the server has another image than it started from. */
export type Verdict =
  /** The server has what the change wants. */
  | 'done'
  /** Nobody else changed anything: send it again, from the new number. */
  | 'goOn'
  /** The crop of an image that is gone: there is nothing to choose. */
  | 'pointless'
  /** The user chooses. */
  | 'ask'

/**
 * The table "Wann gefragt wird" of the design. `attempts` are those before
 * the last request.
 */
export function judge(
  change: ImageChange,
  now: RecipeImageState,
  attempts: (RecipeImage | null)[],
): Verdict {
  if (sameImage(change.image, now.image)) return 'done'
  if (change.kind === 'crop' && now.image?.id !== change.image.id) return 'pointless'
  if (sameImage(change.base.image, now.image) || among(attempts, now.image)) return 'goOn'
  // An earlier try of this upload arrived and someone cropped it since. If
  // it had this crop already, theirs is just the newer one. Only the first
  // try counts: repeating an upload does not change the crop.
  if (change.kind === 'new' && now.image?.id === change.image.id) {
    const first = attempts.find((image) => image?.id === change.image.id)
    if (first && sameImage(first, change.image)) return 'done'
  }
  return 'ask'
}

/** What happened to the image elsewhere, seen from a change made here. */
export function changedElsewhere(
  change: ImageChange,
  now: RecipeImageState,
  attempts: (RecipeImage | null)[],
): ImageChangeKind {
  if (!now.image) return 'removed'
  const known = [change.base.image, change.image, ...attempts]
  return known.some((image) => image?.id === now.image?.id) ? 'crop' : 'new'
}
