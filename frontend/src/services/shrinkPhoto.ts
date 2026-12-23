// Turns the photo the user picked into the two files of a recipe image, on
// this device (#285, ADR 0018). The original is never sent and never stored.

import { PREVIEW_MAX_SIDE } from './recipeImage'
import { withoutMetadata } from './jpegSegments'

/** The longest side of the large file in pixels, at most (api/openapi.yaml, putRecipeImage). */
export const LARGE_MAX_SIDE = 1600
/** What the large file should stay below, for slow networks. */
export const LARGE_TARGET_BYTES = 400_000
/** What the server refuses above, for each of the two files. */
export const MAX_FILE_BYTES = 1024 * 1024

/**
 * Photos with more pixels are refused before they are decoded. That takes
 * four bytes per pixel, and a tab that runs out of memory is just gone. The
 * largest phone cameras make 200 megapixels.
 */
export const MAX_SOURCE_PIXELS = 205_000_000

// Tried in this order until the file is small enough. Most photos are with
// the first one; the last ones are for pictures full of tiny details.
const QUALITIES = [0.82, 0.74, 0.66, 0.58, 0.5, 0.4, 0.3]

/** The two files of a recipe image, both JPEG without any metadata. */
export interface ShrunkPhoto {
  /** Size of the large file in pixels. */
  width: number
  height: number
  // Buffers and not Blobs: older Safari versions cannot store a Blob in
  // IndexedDB in a private window.
  large: ArrayBuffer
  preview: ArrayBuffer
}

export type ShrinkResult =
  | { kind: 'ok'; photo: ShrunkPhoto }
  /** The file is no picture at all, e.g. a PDF. */
  | { kind: 'notPicture' }
  /**
   * A picture, but this browser cannot open it: HEIC, too damaged or far too
   * large. A JPEG that only ends too early opens, without its lower part:
   * the browser does not tell, but the user sees it before saving.
   */
  | { kind: 'unreadable' }

/** A photo the browser opened, turned upright. */
export interface OpenPhoto {
  width: number
  height: number
  /** Draws the whole photo in this size. */
  draw(width: number, height: number): Drawing
  release(): void
}

/** A drawn picture. */
export interface Drawing {
  /** Whether nothing arrived: Safari draws nothing, silently, without enough memory. */
  isBlank(): boolean
  draw(width: number, height: number): Drawing
  /** null if the browser cannot write the file. */
  toJpeg(quality: number): Promise<Uint8Array | null>
  release(): void
}

/** Opens a file as a picture, null if the browser cannot. Tests replace it. */
export type PhotoOpener = (file: Blob) => Promise<OpenPhoto | null>

/** A size of the same shape with the longest side at most `maxSide`; never larger than before. */
export function fitInto(width: number, height: number, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(width, height))
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  }
}

// One photo at a time: two large ones decoded at once need twice the memory.
let last: Promise<unknown> = Promise.resolve()

/**
 * Makes the two files of a recipe image from a photo. Encoding it again
 * leaves the place and the camera behind; what the encoder itself adds is
 * removed after it (withoutMetadata).
 *
 * Never rejects: every reason why it cannot work is a result.
 */
export function shrinkPhoto(file: Blob, open: PhotoOpener = openInBrowser): Promise<ShrinkResult> {
  const result = last.then(async (): Promise<ShrinkResult> => {
    try {
      const photo = await shrink(file, open)
      if (photo) return { kind: 'ok', photo }
    } catch (err) {
      console.warn('recipe image: could not shrink the photo', err)
    }
    return { kind: (await isPicture(file)) ? 'unreadable' : 'notPicture' }
  })
  last = result
  return result
}

async function shrink(file: Blob, open: PhotoOpener): Promise<ShrunkPhoto | null> {
  const opened = await open(file)
  if (!opened) return null
  let large: Drawing | undefined
  let preview: Drawing | undefined
  try {
    if (opened.width * opened.height > MAX_SOURCE_PIXELS) return null
    const size = fitInto(opened.width, opened.height, LARGE_MAX_SIDE)
    large = opened.draw(size.width, size.height)
    if (large.isBlank()) return null
    // From the large one: decoding the photo a second time costs far more.
    const small = fitInto(size.width, size.height, PREVIEW_MAX_SIDE)
    preview = large.draw(small.width, small.height)
    const largeFile = await encode(large, LARGE_TARGET_BYTES)
    // No target of its own: with this few pixels it is always small.
    const previewFile = await encode(preview, MAX_FILE_BYTES)
    return largeFile && previewFile && { ...size, large: largeFile, preview: previewFile }
  } finally {
    opened.release()
    large?.release()
    preview?.release()
  }
}

// The best file below `target`, else the smallest one the server takes.
async function encode(drawing: Drawing, target: number): Promise<ArrayBuffer | null> {
  let smallest: Uint8Array<ArrayBuffer> | null = null
  for (const quality of QUALITIES) {
    const encoded = await drawing.toJpeg(quality)
    const clean = encoded && withoutMetadata(encoded)
    if (!clean) return null
    smallest = clean
    if (clean.length <= target) break
  }
  return smallest && smallest.length <= MAX_FILE_BYTES ? smallest.buffer : null
}

// ---- Why it did not work ----

// How a picture file starts: at which byte, and with which text.
const SIGNATURES: readonly [at: number, text: string][] = [
  [0, '\xff\xd8\xff'], // JPEG
  [0, '\x89PNG'],
  [0, 'GIF8'],
  [8, 'WEBP'],
  [0, 'BM'],
  [0, 'II*\0'], // TIFF, and the raw files of many cameras
  [0, 'MM\0*'],
  // HEIC and AVIF; videos start alike, with another brand.
  ...['heic', 'heix', 'heim', 'heis', 'hevc', 'mif1', 'msf1', 'avif', 'avis'].map(
    (brand): [number, string] => [4, `ftyp${brand}`],
  ),
]
const SIGNATURE_BYTES = 16

// By its type, which comes from the name of the file, or by its first bytes.
async function isPicture(file: Blob): Promise<boolean> {
  if (file.type.startsWith('image/')) return true
  try {
    const head = new Uint8Array(await file.slice(0, SIGNATURE_BYTES).arrayBuffer())
    const text = String.fromCharCode(...head)
    return SIGNATURES.some(([at, signature]) => text.startsWith(signature, at))
  } catch {
    // The file itself cannot be read, e.g. it lies in a cloud and there is
    // no network. The picker only offers pictures, so it probably is one.
    return true
  }
}

// ---- The browser ----

// Through an <img>, not createImageBitmap: that one ignored in Safari how
// the camera was held (WebKit 242137). An <img> also only decodes when it is
// drawn, and a JPEG then in a smaller size, where the browser can.
const openInBrowser: PhotoOpener = async (file) => {
  const url = URL.createObjectURL(file)
  const img = new Image()
  const release = () => {
    img.src = ''
    URL.revokeObjectURL(url)
  }
  const loaded = await new Promise<boolean>((resolve) => {
    img.onload = () => resolve(img.naturalWidth > 0 && img.naturalHeight > 0)
    img.onerror = () => resolve(false)
    img.src = url
  })
  img.onload = img.onerror = null
  if (!loaded) {
    release()
    return null
  }
  const { naturalWidth: width, naturalHeight: height } = img
  return { width, height, draw: (w, h) => drawOnCanvas(img, w, h), release }
}

function drawOnCanvas(source: CanvasImageSource, width: number, height: number): Drawing {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('no 2d context')
  context.imageSmoothingQuality = 'high'
  context.drawImage(source, 0, 0, width, height)
  // Asked before the white below fills what stayed empty.
  const blank = isTransparent(context, width, height)
  // A JPEG has no transparency, it would turn black.
  context.globalCompositeOperation = 'destination-over'
  context.fillStyle = 'white'
  context.fillRect(0, 0, width, height)

  return {
    isBlank: () => blank,
    draw: (w, h) => drawOnCanvas(canvas, w, h),
    toJpeg: async (quality) => {
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', quality),
      )
      return blob && new Uint8Array(await blob.arrayBuffer())
    },
    // Safari frees the memory of a canvas late, one without a size at once.
    release: () => {
      canvas.width = canvas.height = 0
    },
  }
}

// The rows read at once: all pixels together would need their memory again.
const BAND_HEIGHT = 64

/**
 * Whether nothing at all is drawn. Reads the pixels themselves and not a
 * smaller copy, where the thin lines of a drawing on a transparent ground
 * are gone. A photo ends it with its first pixel.
 */
export function isTransparent(
  context: Pick<CanvasImageData, 'getImageData'>,
  width: number,
  height: number,
): boolean {
  for (let y = 0; y < height; y += BAND_HEIGHT) {
    const { data } = context.getImageData(0, y, width, Math.min(BAND_HEIGHT, height - y))
    for (let i = 3; i < data.length; i += 4) if (data[i] !== 0) return false
  }
  return true
}
