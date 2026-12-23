// Removes from a JPEG what the server refuses (ADR 0018, points 3 and 4):
// every segment that is not needed to show the picture. A photo can tell in
// many places where it was taken, and even a JPEG fresh from a canvas has
// metadata in Safari: an EXIF block and an empty IPTC block. The picture
// data itself is copied as it is.

const PREFIX = 0xff
const SOI = 0xd8 // start of image
const EOI = 0xd9 // end of image
const SOS = 0xda // start of a scan, the picture data follows
const RST0 = 0xd0 // restart markers inside the picture data
const RST7 = 0xd7
const APP0 = 0xe0 // JFIF
const APP2 = 0xe2 // colour profile
const APP14 = 0xee // Adobe

// Frame headers (baseline, extended, progressive), Huffman and quantisation
// tables, restart interval, start of a scan.
const PICTURE_MARKERS: readonly number[] = [0xc0, 0xc1, 0xc2, 0xc4, 0xdb, 0xdd, SOS]

// Both always have this length. A longer one carries something else, such as
// a thumbnail, which could show the photo before it was cropped.
const JFIF_LENGTH = 14
const ADOBE_LENGTH = 12

function startsWith(payload: Uint8Array, text: string): boolean {
  return [...text].every((char, i) => payload[i] === char.charCodeAt(0))
}

// The same list as allowedSegment in internal/recipe/image_check.go. What is
// allowed, not what is forbidden: an unknown segment goes as well.
function isAllowed(marker: number, payload: Uint8Array): boolean {
  if (PICTURE_MARKERS.includes(marker)) return true
  if (marker === APP0) return payload.length === JFIF_LENGTH && startsWith(payload, 'JFIF\0')
  if (marker === APP2) return startsWith(payload, 'ICC_PROFILE\0')
  if (marker === APP14) return payload.length === ADOBE_LENGTH && startsWith(payload, 'Adobe')
  return false
}

// Where the first marker after the picture data starting at `from` is. In
// it, 0xFF is only followed by 0x00 (a real 0xFF) or by a restart marker.
function endOfScan(data: Uint8Array, from: number): number {
  for (let i = from; i + 1 < data.length; i++) {
    if (data[i] !== PREFIX) continue
    const next = data[i + 1]!
    if (next !== 0 && (next < RST0 || next > RST7)) return i
  }
  return data.length
}

/**
 * `data` without its metadata, or null if it is not a complete JPEG. Bytes
 * after the end of the image go too.
 */
export function withoutMetadata(data: Uint8Array): Uint8Array<ArrayBuffer> | null {
  if (data[0] !== PREFIX || data[1] !== SOI) return null
  const kept: Uint8Array[] = [data.subarray(0, 2)]
  let at = 2
  for (;;) {
    // A marker may be preceded by any number of fill bytes 0xFF.
    while (data[at] === PREFIX && data[at + 1] === PREFIX) at++
    const marker = data[at + 1]
    if (data[at] !== PREFIX || marker === undefined) return null
    if (marker === EOI) {
      kept.push(data.subarray(at, at + 2))
      return concat(kept)
    }
    // Two bytes with the length, which counts itself, then the payload.
    const length = ((data[at + 2] ?? 0) << 8) | (data[at + 3] ?? 0)
    let end = at + 2 + length
    if (length < 2 || end > data.length) return null
    const allowed = isAllowed(marker, data.subarray(at + 4, end))
    if (marker === SOS) end = endOfScan(data, end)
    if (allowed) kept.push(data.subarray(at, end))
    at = end
  }
}

function concat(parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
  const all = new Uint8Array(parts.reduce((sum, part) => sum + part.length, 0))
  let at = 0
  for (const part of parts) {
    all.set(part, at)
    at += part.length
  }
  return all
}
