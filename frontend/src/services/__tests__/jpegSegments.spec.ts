import { describe, expect, it } from 'vitest'

import { withoutMetadata } from '../jpegSegments'

// The same cases as image_check_test.go: what the server refuses must be
// gone, what it takes must stay byte by byte.

const bytes = (text: string) => [...text].map((c) => c.charCodeAt(0))
function segment(marker: number, payload: number[]): number[] {
  const length = payload.length + 2
  return [0xff, marker, length >> 8, length & 0xff, ...payload]
}

const SOI = [0xff, 0xd8]
const EOI = [0xff, 0xd9]
const JFIF = segment(0xe0, [...bytes('JFIF\0'), 1, 1, 0, 0, 1, 0, 1, 0, 0])
const ICC = segment(0xe2, [...bytes('ICC_PROFILE\0'), 1, 1, 42])
const ADOBE = segment(0xee, [...bytes('Adobe'), 0, 100, 0, 0, 0, 0, 1])
const TABLES = [...segment(0xdb, [0, 1, 2]), ...segment(0xc4, [3]), ...segment(0xdd, [0, 4])]
const FRAME = segment(0xc0, [8, 0, 1, 0, 1, 1, 1, 17, 0])
// Picture data with a real 0xFF (stuffed) and a restart marker in it.
const SCAN = [...segment(0xda, [1, 1, 0, 0, 63, 0]), 7, 0xff, 0x00, 8, 0xff, 0xd0, 9]

const PICTURE = [...SOI, ...JFIF, ...ICC, ...ADOBE, ...TABLES, ...FRAME, ...SCAN, ...EOI]

const clean = (data: number[]) => {
  const result = withoutMetadata(new Uint8Array(data))
  return result && [...result]
}
// The picture with something put behind its JFIF segment.
const having = (extra: number[]) => [
  ...PICTURE.slice(0, SOI.length + JFIF.length),
  ...extra,
  ...PICTURE.slice(SOI.length + JFIF.length),
]

describe('withoutMetadata', () => {
  it('leaves a clean picture as it is', () => {
    expect(clean(PICTURE)).toEqual(PICTURE)
  })

  it.each<[string, number[]]>([
    ['EXIF', segment(0xe1, [...bytes('Exif\0\0'), 1, 2, 3])],
    ['the empty EXIF of Safari', segment(0xe1, bytes('Exif\0\0'))],
    ['XMP', segment(0xe1, bytes('http://ns.adobe.com/xap/1.0/\0<x/>'))],
    ['IPTC', segment(0xed, bytes('Photoshop 3.0\0'))],
    ['an empty segment', segment(0xed, [])],
    ['a comment', segment(0xfe, bytes('52.52, 13.40'))],
    ['a second picture (MPF)', segment(0xe2, bytes('MPF\0'))],
    ['a JFIF extension', segment(0xe0, bytes('JFXX\0'))],
    ['a JFIF segment with a thumbnail', segment(0xe0, [...JFIF.slice(4, 16), 1, 1, 9, 9, 9])],
    ['a longer Adobe segment', segment(0xee, [...ADOBE.slice(4), 1])],
    ['an unknown segment', segment(0xe5, [1])],
    ['fill bytes before a marker', [0xff, 0xff]],
  ])('removes %s', (_name, extra) => {
    expect(clean(having(extra))).toEqual(PICTURE)
  })

  it('removes a segment between two scans and keeps both', () => {
    const two = [...PICTURE.slice(0, -2), ...SCAN, ...EOI]
    const between = [...PICTURE.slice(0, -2), ...segment(0xfe, [1]), ...SCAN, ...EOI]
    expect(clean(between)).toEqual(two)
  })

  it('removes what follows the end of the image', () => {
    expect(clean([...PICTURE, ...bytes('GPS 52.52')])).toEqual(PICTURE)
  })

  it('refuses a file that was cut off, wherever', () => {
    for (let end = 0; end < PICTURE.length; end++) {
      expect(clean(PICTURE.slice(0, end)), `cut at ${end}`).toBeNull()
    }
  })

  it.each([
    ['a PNG', bytes('\x89PNG\r\n')],
    ['no marker where one has to be', [...SOI, 1, 2, 3, 4]],
    ['a length below its own size', [...SOI, 0xff, 0xe1, 0, 1, ...EOI]],
  ])('refuses %s', (_name, data) => {
    expect(clean(data)).toBeNull()
  })
})
