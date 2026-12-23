import { afterEach, describe, expect, it, vi } from 'vitest'

import { deferred } from '@/test/helpers'

import {
  fitInto,
  isTransparent,
  LARGE_TARGET_BYTES,
  MAX_FILE_BYTES,
  MAX_SOURCE_PIXELS,
  shrinkPhoto,
  type Drawing,
  type OpenPhoto,
  type PhotoOpener,
} from '../shrinkPhoto'

// The browser part (decoding, orientation, canvas) cannot run in jsdom; it
// was checked in Chrome with real photos (docs/testing.md).

const SCAN_AND_END = [0xff, 0xda, 0, 2, 5, 0xff, 0xd9]
// The smallest thing withoutMetadata takes, `size` bytes long.
function jpeg(size: number): Uint8Array {
  const file = new Uint8Array(size).fill(1)
  file.set([0xff, 0xd8, 0xff, 0xda, 0, 2])
  file.set([0xff, 0xd9], size - 2)
  return file
}

const EXIF = [0xff, 0xe1, 0, 8, ...[...'Exif\0\0'].map((c) => c.charCodeAt(0))]

interface FakeOptions {
  blank?: boolean
  encode?: (quality: number) => Uint8Array | null
}

function fakePhoto(
  width: number,
  height: number,
  { blank = false, encode = () => jpeg(1000) }: FakeOptions = {},
) {
  const drawn: [number, number][] = []
  const released = vi.fn()
  const draw = (w: number, h: number): Drawing => {
    drawn.push([w, h])
    return {
      isBlank: () => blank,
      draw,
      toJpeg: (quality) => Promise.resolve(encode(quality)),
      release: released,
    }
  }
  const photo: OpenPhoto = { width, height, draw, release: released }
  const open: PhotoOpener = () => Promise.resolve(photo)
  return { open, drawn, released }
}

const file = (type = 'image/jpeg', head: number[] = []) =>
  new Blob([new Uint8Array(head)], { type })

afterEach(() => {
  vi.restoreAllMocks()
})

describe('fitInto', () => {
  it.each([
    ['landscape', 4032, 3024, 1600, [1600, 1200]],
    ['portrait', 3024, 4032, 1600, [1200, 1600]],
    ['48 megapixels', 8064, 6048, 1600, [1600, 1200]],
    ['small ones stay', 300, 200, 1600, [300, 200]],
    ['never without a side', 10000, 2, 1600, [1600, 1]],
  ])('%s', (_name, w, h, max, [width, height]) => {
    expect(fitInto(w, h, max)).toEqual({ width, height })
  })

  // The rule of the server (sameAspectRatio): within 1 px of each other.
  it('gives both files the same shape, whatever the photo', () => {
    for (let w = 1; w < 6000; w += 37) {
      for (const h of [1, 2, 3, 641, 1599, 1601, 3024, 5999]) {
        const large = fitInto(w, h, 1600)
        const preview = fitInto(large.width, large.height, 640)
        const diff = Math.abs(preview.width * large.height - preview.height * large.width)
        expect(diff, `${w}x${h}`).toBeLessThanOrEqual(Math.max(large.width, large.height))
      }
    }
  })
})

describe('isTransparent', () => {
  // A canvas of this size with one pixel drawn, or none.
  function canvas(width: number, height: number, drawn?: { x: number; y: number }) {
    const getImageData = vi.fn((_x: number, top: number, w: number, h: number) => {
      const data = new Uint8ClampedArray(w * h * 4)
      if (drawn && drawn.y >= top && drawn.y < top + h) {
        data[((drawn.y - top) * w + drawn.x) * 4 + 3] = 1
      }
      return { data } as unknown as ImageData
    })
    return { getImageData, width, height }
  }

  it.each([
    ['nothing', undefined, true],
    ['the first pixel', { x: 0, y: 0 }, false],
    ['a pixel in the middle', { x: 77, y: 150 }, false],
    ['the last pixel', { x: 199, y: 200 }, false],
  ])('with %s drawn', (_name, drawn, blank) => {
    const { getImageData, width, height } = canvas(200, 201, drawn)
    expect(isTransparent({ getImageData } as never, width, height)).toBe(blank)
  })

  it('reads no more of a photo than its first rows', () => {
    const { getImageData } = canvas(1600, 1600, { x: 0, y: 0 })
    isTransparent({ getImageData } as never, 1600, 1600)
    expect(getImageData).toHaveBeenCalledTimes(1)
  })
})

describe('shrinkPhoto', () => {
  it('makes both files, the small one from the large one', async () => {
    const { open, drawn, released } = fakePhoto(3024, 4032)

    const result = await shrinkPhoto(file(), open)

    expect(result).toMatchObject({ kind: 'ok', photo: { width: 1200, height: 1600 } })
    expect(drawn).toEqual([
      [1200, 1600],
      [480, 640],
    ])
    // The photo and both drawings give their memory back.
    expect(released).toHaveBeenCalledTimes(3)
  })

  it('removes what the encoder writes about the photo', async () => {
    const withExif = new Uint8Array([0xff, 0xd8, ...EXIF, ...SCAN_AND_END])
    const { open } = fakePhoto(100, 100, { encode: () => withExif })

    const result = await shrinkPhoto(file(), open)

    if (result.kind !== 'ok') throw new Error(result.kind)
    for (const buffer of [result.photo.large, result.photo.preview]) {
      expect([...new Uint8Array(buffer)]).toEqual([0xff, 0xd8, ...SCAN_AND_END])
    }
  })

  it('lowers the quality until the large file is below the target', async () => {
    const qualities: number[] = []
    const { open } = fakePhoto(1600, 1600, {
      encode: (quality) => {
        qualities.push(quality)
        return jpeg(Math.round(quality * 600_000))
      },
    })

    const result = await shrinkPhoto(file(), open)

    if (result.kind !== 'ok') throw new Error(result.kind)
    expect(result.photo.large.byteLength).toBeLessThanOrEqual(LARGE_TARGET_BYTES)
    // The last one is the preview, with the best quality again.
    expect(qualities.slice(0, -1)).toEqual([...qualities.slice(0, -1)].sort((a, b) => b - a))
    expect(qualities.at(-1)).toBe(qualities[0])
  })

  it('takes a file above the target, but none the server refuses', async () => {
    const above = fakePhoto(1600, 1600, { encode: () => jpeg(LARGE_TARGET_BYTES + 1) })
    expect(await shrinkPhoto(file(), above.open)).toMatchObject({ kind: 'ok' })

    const tooLarge = fakePhoto(1600, 1600, { encode: () => jpeg(MAX_FILE_BYTES + 1) })
    expect(await shrinkPhoto(file(), tooLarge.open)).toEqual({ kind: 'unreadable' })
  })

  it('does not decode a photo that would need too much memory', async () => {
    const { open, drawn, released } = fakePhoto(MAX_SOURCE_PIXELS, 2)

    expect(await shrinkPhoto(file(), open)).toEqual({ kind: 'unreadable' })
    expect(drawn).toEqual([])
    expect(released).toHaveBeenCalledTimes(1)
  })

  it('does not take an empty drawing for a photo (Safari without memory)', async () => {
    const { open } = fakePhoto(8000, 6000, { blank: true })
    expect(await shrinkPhoto(file(), open)).toEqual({ kind: 'unreadable' })
  })

  it('answers unreadable when encoding fails or throws, and releases everything', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { open } = fakePhoto(10, 10, { encode: () => null })
    expect(await shrinkPhoto(file(), open)).toEqual({ kind: 'unreadable' })

    const broken = fakePhoto(10, 10, {
      encode: () => {
        throw new Error('canvas')
      },
    })
    expect(await shrinkPhoto(file(), broken.open)).toEqual({ kind: 'unreadable' })
    expect(broken.released).toHaveBeenCalledTimes(3)
  })

  const text = (s: string) => [...s].map((c) => c.charCodeAt(0))
  it.each([
    ['a picture by its type', 'image/heic', [], 'unreadable'],
    ['HEIC without a type', '', [0, 0, 0, 24, ...text('ftypheic')], 'unreadable'],
    ['a damaged JPEG without a type', '', [0xff, 0xd8, 0xff, 0xe0], 'unreadable'],
    ['WebP without a type', '', text('RIFF1234WEBP'), 'unreadable'],
    ['a PDF', 'application/pdf', text('%PDF-1.7'), 'notPicture'],
    ['a video', 'video/mp4', [0, 0, 0, 24, ...text('ftypisom')], 'notPicture'],
    ['an empty file without a type', '', [], 'notPicture'],
  ])('that the browser cannot open: %s', async (_name, type, head, kind) => {
    expect(await shrinkPhoto(file(type, head), () => Promise.resolve(null))).toEqual({ kind })
  })

  it('opens one photo after the other, also after one failed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const first = deferred<OpenPhoto | null>()
    const second = fakePhoto(10, 10)
    const openSecond = vi.fn(second.open)

    const one = shrinkPhoto(file(), () => first.promise)
    const two = shrinkPhoto(file(), openSecond)
    await Promise.resolve()
    expect(openSecond).not.toHaveBeenCalled()

    first.reject(new Error('gone'))
    expect(await one).toEqual({ kind: 'unreadable' })
    expect(await two).toMatchObject({ kind: 'ok' })
  })
})
