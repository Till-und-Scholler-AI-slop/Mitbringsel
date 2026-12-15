// Sort keys for the shared order of the items of a list (fractional
// indexing, ADR 0014). The same scheme as backend/internal/fracindex: both
// read the test cases in api/testdata/sortkey.json, so they make the same
// keys. A key is a short string; keys compare byte by byte (`<` on strings,
// never localeCompare), and between any two keys there is always room for
// another one. Moving an item therefore changes only its own key.
//
// The scheme is the one David Greenspan described and rocicorp's
// fractional-indexing implements (CC0), with base 62 digits. A key is an
// integer part followed by an optional fraction:
//
//   - The first character (the head) gives the length of the integer part,
//     head included: 'a' is 2, 'b' is 3, …, 'z' is 27 for the positive
//     integers, and 'Z' is 2, 'Y' is 3, …, 'A' is 27 for the negative ones.
//     Appending at the end only increments the integer part ("a0", "a1",
//     …, "az", "b00"), so keys grow slowly.
//   - The fraction is what makes room between two neighbours ("a0" < "a0V"
//     < "a1"). It never ends in '0': "a0V" and "a0V0" would be different
//     keys for the same place.
//
// Two differences from the reference, as in Go: bounds in the wrong order
// are an error instead of being swapped, and a key is never the smallest
// integer alone, which the reference can return when counting down to it.

/**
 * The longest key in characters (all of them ASCII). Inserting into the same
 * gap over and over adds about one character per six insertions, so this
 * allows several hundred of them; there is no rebalancing (ADR 0014). The
 * server and the database check the same limit.
 */
export const SORT_KEY_MAX_LENGTH = 128

// The shortest key: a head and one digit.
const MIN_LENGTH = 2

// The base 62 digits in ASCII order, so comparing keys as strings compares
// them as numbers.
const DIGITS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz'
const ZERO = '0'
const BASE = DIGITS.length
const LAST_DIGIT = DIGITS[BASE - 1]!

// The smallest integer part. It is no valid key: nothing could ever be
// placed before it.
const SMALLEST_INTEGER = 'A' + ZERO.repeat(26)

/**
 * The heads of the keys the server accepts from a client (item.MinSortKeyHead
 * and item.MaxSortKeyHead in the backend): integer parts of at most 5
 * characters, so appending never runs into the fraction (ADR 0014).
 */
export const MIN_SORT_KEY_HEAD = 'W'
export const MAX_SORT_KEY_HEAD = 'd'

/**
 * What went wrong, the names the test cases use: `invalid` (a key is not of
 * the form above), `order` (the lower bound is not less than the upper one),
 * `tooLong` (the gap is used up).
 */
export type SortKeyErrorKind = 'invalid' | 'order' | 'tooLong'

/** An error of keyBetween(); `kind` tells the cases apart (errors.Is in Go). */
export class SortKeyError extends Error {
  readonly kind: SortKeyErrorKind

  constructor(kind: SortKeyErrorKind, message: string) {
    super(message)
    this.name = 'SortKeyError'
    this.kind = kind
  }
}

// A branch that valid, ordered input cannot reach. Not a SortKeyError: if it
// ever shows up, this module has a bug, and a caller must not mistake it for
// a full gap.
function invariant(message: string): Error {
  return new Error(`sortKey: internal invariant violated: ${message}`)
}

/** Whether key is a valid sort key (fracindex.Validate). */
export function isValidSortKey(key: string): boolean {
  return validationError(key) === null
}

// Why key is invalid, or null if it is valid.
function validationError(key: string): string | null {
  if (key.length < MIN_LENGTH || key.length > SORT_KEY_MAX_LENGTH) {
    return `length ${key.length} is not between ${MIN_LENGTH} and ${SORT_KEY_MAX_LENGTH}`
  }
  for (const char of key) {
    if (!DIGITS.includes(char)) {
      return `"${key}" contains a character outside [0-9A-Za-z]`
    }
  }
  const intPart = integerPart(key)
  if (intPart === null) {
    return `"${key}" has an invalid head or is shorter than its integer part`
  }
  if (intPart === SMALLEST_INTEGER && key.length === intPart.length) {
    return `"${key}" is the smallest integer`
  }
  if (key.endsWith(ZERO) && key.length > intPart.length) {
    return `"${key}" has a fraction ending in "${ZERO}"`
  }
  return null
}

/**
 * Whether the server accepts key from a client: a valid key whose head is
 * between MIN_SORT_KEY_HEAD and MAX_SORT_KEY_HEAD (checkSortKey in
 * backend/internal/item/service.go). Any other key is refused with
 * ITEM_SORT_KEY_INVALID, so the store does not send it.
 */
export function isAcceptedClientKey(key: string): boolean {
  if (!isValidSortKey(key)) return false
  const head = key[0]!
  return head >= MIN_SORT_KEY_HEAD && head <= MAX_SORT_KEY_HEAD
}

/**
 * A key that sorts after a and before b. A null a means "from the start", a
 * null b "to the end": keyBetween(last, null) appends, keyBetween(null, null)
 * is the first key of an empty list.
 *
 * Throws a SortKeyError: `invalid` if a or b is not valid, `order` if a is
 * not less than b, `tooLong` if the gap is used up.
 */
export function keyBetween(a: string | null, b: string | null): string {
  for (const bound of [a, b]) {
    if (bound === null) continue
    const problem = validationError(bound)
    if (problem) throw new SortKeyError('invalid', `invalid sort key: ${problem}`)
  }
  if (a !== null && b !== null && a >= b) {
    throw new SortKeyError('order', `sort key a must be less than b: "${a}" >= "${b}"`)
  }
  const key = between(a ?? '', b ?? '')
  if (key.length > SORT_KEY_MAX_LENGTH) {
    throw new SortKeyError('tooLong', `sort key too long: no room between "${a}" and "${b}"`)
  }
  return key
}

// keyBetween for valid, ordered input; '' is an open end.
function between(a: string, b: string): string {
  if (a === '' && b === '') {
    return 'a' + ZERO
  }

  if (a === '') {
    const intB = integerPart(b)!
    const fracB = b.slice(intB.length)
    if (intB === SMALLEST_INTEGER) {
      // No smaller integer: make room in the fraction.
      return intB + midpoint('', fracB)
    }
    if (intB < b) {
      // b has a fraction, so its integer part alone comes before it.
      return intB
    }
    const prev = decrementInteger(intB)
    if (prev === null) {
      // Unreachable: the smallest integer is handled above.
      throw invariant(`cannot decrement "${intB}"`)
    }
    if (prev === SMALLEST_INTEGER) {
      // The smallest integer alone is no valid key (the reference
      // implementation returns it anyway); add a fraction.
      return prev + midpoint('', '')
    }
    return prev
  }

  if (b === '') {
    const intA = integerPart(a)!
    const fracA = a.slice(intA.length)
    const next = incrementInteger(intA)
    // a is in the largest integer: make room in the fraction.
    return next ?? intA + midpoint(fracA, '')
  }

  const intA = integerPart(a)!
  const fracA = a.slice(intA.length)
  const intB = integerPart(b)!
  const fracB = b.slice(intB.length)
  if (intA === intB) {
    return intA + midpoint(fracA, fracB)
  }
  const next = incrementInteger(intA)
  if (next === null) {
    // Unreachable: a < b, so intA cannot be the largest integer here.
    throw invariant(`cannot increment "${intA}"`)
  }
  if (next < b) {
    return next
  }
  return intA + midpoint(fracA, '')
}

// The integer part of key, whose length the head tells, or null if the head
// is invalid or the key is shorter than its integer part.
function integerPart(key: string): string | null {
  const n = integerLength(key[0] ?? '')
  if (n === null || n > key.length) return null
  return key.slice(0, n)
}

// The length of an integer part with the given head, or null for an invalid
// head.
function integerLength(head: string): number | null {
  if (head >= 'a' && head <= 'z' && head.length === 1) {
    return head.charCodeAt(0) - 'a'.charCodeAt(0) + MIN_LENGTH
  }
  if (head >= 'A' && head <= 'Z' && head.length === 1) {
    return 'Z'.charCodeAt(0) - head.charCodeAt(0) + MIN_LENGTH
  }
  return null
}

// A fraction between the fractions a and b. An empty a is zero, an empty b
// is one (the end); a fraction is never empty otherwise because it never
// ends in '0'. It expects a < b.
function midpoint(a: string, b: string): string {
  if (b !== '') {
    // Skip the common prefix; a is padded with zeros as it may be shorter.
    // b cannot end within the prefix, because a < b.
    let n = 0
    while (n < b.length && digitAt(a, n) === b[n]) n++
    if (n > 0) {
      return b.slice(0, n) + midpoint(a.slice(n), b.slice(n))
    }
  }
  // The first digits differ.
  const digitA = a === '' ? 0 : DIGITS.indexOf(a[0]!)
  const digitB = b === '' ? BASE : DIGITS.indexOf(b[0]!)
  if (digitB - digitA > 1) {
    // Rounds half up, like Math.round in the reference implementation.
    return DIGITS[Math.floor((digitA + digitB + 1) / 2)]!
  }
  // The first digits are neighbours.
  if (b.length > 1) {
    // b without its tail is still greater than a and shorter.
    return b.slice(0, 1)
  }
  // Keep the first digit of a and find room after it: between "49" and "5"
  // lies "4" + midpoint("9", end), which becomes "495".
  return DIGITS[digitA]! + midpoint(a.slice(1), '')
}

// The digit of s at i, or zero after its end.
function digitAt(s: string, i: number): string {
  return i < s.length ? s[i]! : ZERO
}

// The next integer part, or null for the largest one ("z" followed by 26 'z').
function incrementInteger(x: string): string | null {
  const head = x[0]!
  const digs = x.slice(1).split('')
  let carry = true
  for (let i = digs.length - 1; carry && i >= 0; i--) {
    const d = DIGITS.indexOf(digs[i]!) + 1
    if (d === BASE) {
      digs[i] = ZERO
    } else {
      digs[i] = DIGITS[d]!
      carry = false
    }
  }
  if (!carry) {
    return head + digs.join('')
  }
  // All digits rolled over: the next head, with one digit more or less.
  if (head === 'Z') return 'a' + ZERO
  if (head === 'z') return null
  const next = String.fromCharCode(head.charCodeAt(0) + 1)
  if (next > 'a') {
    digs.push(ZERO)
  } else {
    digs.pop()
  }
  return next + digs.join('')
}

// The previous integer part, or null for the smallest one ("A" followed by
// 26 '0').
function decrementInteger(x: string): string | null {
  const head = x[0]!
  const digs = x.slice(1).split('')
  let borrow = true
  for (let i = digs.length - 1; borrow && i >= 0; i--) {
    const d = DIGITS.indexOf(digs[i]!) - 1
    if (d < 0) {
      digs[i] = LAST_DIGIT
    } else {
      digs[i] = DIGITS[d]!
      borrow = false
    }
  }
  if (!borrow) {
    return head + digs.join('')
  }
  // All digits rolled under: the previous head, with one digit more or less.
  if (head === 'a') return 'Z' + LAST_DIGIT
  if (head === 'A') return null
  const prev = String.fromCharCode(head.charCodeAt(0) - 1)
  if (prev < 'Z') {
    digs.push(LAST_DIGIT)
  } else {
    digs.pop()
  }
  return prev + digs.join('')
}
