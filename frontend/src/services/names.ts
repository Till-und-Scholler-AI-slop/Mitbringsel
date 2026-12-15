/** The longest group name the backend accepts (after trimming whitespace). */
export const GROUP_NAME_MAX_LENGTH = 30
/** The longest list name the backend accepts (after trimming whitespace). */
export const LIST_NAME_MAX_LENGTH = 50

export type NameProblem = 'empty' | 'tooLong'

/**
 * The length of a text after trimming, counted in characters, not UTF-16
 * units, so an emoji counts once (like on the server).
 */
export function nameLength(text: string): number {
  return Array.from(text.trim()).length
}

/**
 * Checks a name like the backend does (1 to `max` characters after trimming)
 * so a form can say so before sending. The backend still validates; this
 * only saves the round trip.
 */
export function validateName(name: string, max: number): NameProblem | null {
  const length = nameLength(name)
  if (length === 0) return 'empty'
  if (length > max) return 'tooLong'
  return null
}

/** The longest display name the backend accepts (ADR 0015). */
export const DISPLAY_NAME_MAX_LENGTH = 40

export type DisplayNameProblem = NameProblem | 'invalidChars'

// Unicode White_Space, like Go's strings.Fields. Not trim() or \s: those
// remove the byte order mark U+FEFF (which the backend rejects) and keep
// U+0085 NEL (which the backend collapses into a space).
const WHITE_SPACE_RUN = /\p{White_Space}+/u

// What the backend rejects (ADR 0015, D5): control characters, format
// characters except the zero-width non-joiner and joiner (emoji sequences,
// Persian), and Other_Default_Ignorable_Code_Point, written out as the
// ranges of Go's unicode table: fillers such as the Hangul filler U+3164
// render as nothing although they are letters. Not \p{Default_Ignorable_Code_Point}:
// that also holds the joiners and the variation selectors emoji need.
const INVALID_CHAR =
  /[\p{Cc}\p{Cf}\u034F\u115F\u1160\u17B4\u17B5\u2065\u3164\uFFA0\uFFF0-\uFFF8\u{E0000}\u{E0002}-\u{E001F}\u{E0080}-\u{E00FF}\u{E01F0}-\u{E0FFF}]/u
const ALLOWED_FORMAT_CHARS = new Set(['\u200C', '\u200D'])

// A letter, digit, symbol or punctuation mark: something that shows on its
// own, unlike combining marks or joiners. The braille blank U+2800 is a
// symbol but renders as empty space.
const VISIBLE_CHAR = /[\p{L}\p{N}\p{S}\p{P}]/u
const BRAILLE_BLANK = '\u2800'

/**
 * The display name as the backend stores it: Unicode NFC, trimmed, every
 * run of whitespace collapsed into one space.
 */
export function normalizeDisplayName(name: string): string {
  // Split and join like Go's strings.Fields: trims and collapses in one go.
  return name.normalize('NFC').split(WHITE_SPACE_RUN).filter(Boolean).join(' ')
}

/**
 * Checks a display name like the backend does (`user.normalizeDisplayName`):
 * 1 to 40 characters after normalizing, counted in code points; no
 * invisible or control characters; at least one visible character. Invalid
 * characters are reported, never stripped, so what is saved is what the
 * user sees.
 */
export function validateDisplayName(name: string): DisplayNameProblem | null {
  const chars = Array.from(normalizeDisplayName(name))
  if (chars.length === 0) return 'empty'
  if (chars.length > DISPLAY_NAME_MAX_LENGTH) return 'tooLong'
  if (chars.some((c) => INVALID_CHAR.test(c) && !ALLOWED_FORMAT_CHARS.has(c))) {
    return 'invalidChars'
  }
  if (!chars.some((c) => c !== BRAILLE_BLANK && VISIBLE_CHAR.test(c))) return 'invalidChars'
  return null
}
