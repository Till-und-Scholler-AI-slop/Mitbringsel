import { describe, expect, it } from 'vitest'

import { GROUP_NAME_MAX_LENGTH, LIST_NAME_MAX_LENGTH, nameLength, validateName } from '../names'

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
