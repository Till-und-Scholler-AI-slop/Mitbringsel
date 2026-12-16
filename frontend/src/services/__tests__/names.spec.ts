import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  DISPLAY_NAME_MAX_LENGTH,
  GROUP_NAME_MAX_LENGTH,
  LIST_NAME_MAX_LENGTH,
  nameLength,
  normalizeDisplayName,
  validateDisplayName,
  validateName,
  type DisplayNameProblem,
} from '../names'

describe('nameLength', () => {
  it('trims surrounding whitespace and counts an emoji as one character', () => {
    expect(nameLength('  🛒🍎  ')).toBe(2)
    expect(nameLength('   ')).toBe(0)
  })
})

describe('validateName', () => {
  it.each([
    ['Wocheneinkauf', LIST_NAME_MAX_LENGTH, null],
    ['WG Kaiserstraße', GROUP_NAME_MAX_LENGTH, null],
    ['', LIST_NAME_MAX_LENGTH, 'empty'],
    ['   ', GROUP_NAME_MAX_LENGTH, 'empty'],
    ['  a  ', LIST_NAME_MAX_LENGTH, null],
    ['a'.repeat(LIST_NAME_MAX_LENGTH), LIST_NAME_MAX_LENGTH, null],
    ['a'.repeat(LIST_NAME_MAX_LENGTH + 1), LIST_NAME_MAX_LENGTH, 'tooLong'],
    ['x'.repeat(GROUP_NAME_MAX_LENGTH), GROUP_NAME_MAX_LENGTH, null],
    ['x'.repeat(GROUP_NAME_MAX_LENGTH + 1), GROUP_NAME_MAX_LENGTH, 'tooLong'],
    // Counted in characters, not in UTF-16 units: an emoji is one character.
    ['🛒'.repeat(LIST_NAME_MAX_LENGTH), LIST_NAME_MAX_LENGTH, null],
    ['🛒'.repeat(LIST_NAME_MAX_LENGTH + 1), LIST_NAME_MAX_LENGTH, 'tooLong'],
    ['😀'.repeat(GROUP_NAME_MAX_LENGTH), GROUP_NAME_MAX_LENGTH, null],
  ])('checks %j against max %i', (name, max, want) => {
    expect(validateName(name, max)).toBe(want)
  })

  it('does not count the whitespace around the name', () => {
    expect(validateName(` ${'a'.repeat(LIST_NAME_MAX_LENGTH)} `, LIST_NAME_MAX_LENGTH)).toBeNull()
    expect(validateName(` ${'x'.repeat(GROUP_NAME_MAX_LENGTH)} `, GROUP_NAME_MAX_LENGTH)).toBeNull()
  })
})

interface DisplayNameCases {
  valid: { name: string; in: string; repeat?: number; want: string }[]
  invalid: { name: string; in: string; repeat?: number; error: DisplayNameProblem }[]
}

// The cases shared with backend/internal/user/display_name_test.go, so both
// sides check names the same way. Read at run time, not imported: the
// Docker build type-checks the tests with only frontend/ in its context.
const displayNameCases: DisplayNameCases = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../api/testdata/display_name.json'), 'utf8'),
)

describe('validateDisplayName (shared cases)', () => {
  it.each(displayNameCases.valid)('accepts $name', ({ in: raw, repeat = 1, want }) => {
    const name = raw.repeat(repeat)
    expect(validateDisplayName(name)).toBeNull()
    expect(normalizeDisplayName(name)).toBe(want.repeat(repeat))
  })

  it.each(displayNameCases.invalid)('refuses $name', ({ in: raw, repeat = 1, error }) => {
    expect(validateDisplayName(raw.repeat(repeat))).toBe(error)
  })
})

describe('normalizeDisplayName', () => {
  it('composes to NFC before counting, like the stored name', () => {
    const decomposed = 'e\u0301'
    expect(normalizeDisplayName(`Ame\u0301lie`)).toBe('Am\u00e9lie')
    expect(validateDisplayName(decomposed.repeat(DISPLAY_NAME_MAX_LENGTH))).toBeNull()
    expect(validateDisplayName(decomposed.repeat(DISPLAY_NAME_MAX_LENGTH + 1))).toBe('tooLong')
  })

  it('keeps a byte order mark instead of trimming it away', () => {
    // String.prototype.trim() would remove it; the backend rejects it.
    expect(normalizeDisplayName('\uFEFFAnna ')).toBe('\uFEFFAnna')
  })
})
