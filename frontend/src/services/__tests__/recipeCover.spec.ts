import { describe, expect, it } from 'vitest'

import { COVER_COLORS, coverColor, coverLetters } from '../recipeCover'

describe('coverLetters', () => {
  it.each([
    { title: 'Linsencurry', want: 'Li' },
    { title: '  ofen-Gemüse', want: 'Of' },
    { title: 'ÄPFEL', want: 'Äp' },
    { title: 'X', want: 'X' },
    { title: 'Ei mit Speck', want: 'Ei' },
    { title: '1 Topf Pasta', want: '1t' },
    { title: '🍋 Kuchen', want: '🍋k' },
    { title: '👩‍🍳 Omas Kuchen', want: '👩‍🍳o' },
    { title: '', want: '' },
    { title: ' 　', want: '' },
  ])('"$title" gives "$want"', ({ title, want }) => {
    expect(coverLetters(title)).toBe(want)
  })
})

describe('coverColor', () => {
  it('stays the same for the same recipe', () => {
    const id = '019b2f6e-1c2d-7a3b-8c4d-5e6f7a8b9c0d'

    expect(coverColor(id)).toBe(coverColor(id))
  })

  it('uses every color', () => {
    const ids = Array.from(
      { length: 50 },
      (_, i) => `019b2f6e-1c2d-7a3b-8c4d-${String(i).padStart(12, '0')}`,
    )

    expect(new Set(ids.map(coverColor))).toEqual(new Set(COVER_COLORS))
  })
})
