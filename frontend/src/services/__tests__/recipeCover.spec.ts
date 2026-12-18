import { describe, expect, it } from 'vitest'

import { COVER_COLORS, coverColor, coverLetters } from '../recipeCover'

describe('coverLetters', () => {
  it.each([
    { title: 'Linsencurry', want: 'Li' },
    { title: '  ofen-Gemüse', want: 'Of' },
    { title: 'ÄPFEL', want: 'Äp' },
    { title: 'X', want: 'X' },
    { title: 'Ei mit Speck', want: 'Ei' },
    { title: 'Öl und Essig', want: 'Öl' },
    { title: 'apfelmus', want: 'Ap' },
    { title: 'Борщ', want: 'Бо' },
    // Leading characters that are not letters are skipped.
    { title: '🍲 Suppe mit Linsen', want: 'Su' },
    { title: '1 Topf Pasta', want: 'To' },
    { title: '🍋 Kuchen', want: 'Ku' },
    { title: '👩‍🍳 Omas Kuchen', want: 'Om' },
    { title: '👍🏽 Lecker', want: 'Le' },
    { title: '❤️ Herzkekse', want: 'He' },
    { title: '🇮🇹 Pasta', want: 'Pa' },
    { title: '5-Minuten-Brot', want: 'Mi' },
    { title: '1. Versuch', want: 'Ve' },
    { title: '„Falscher Hase“', want: 'Fa' },
    { title: '(Veganes) Chili', want: 'Ve' },
    { title: '100 % 🍫 Schokolade', want: 'Sc' },
    { title: '🍲 äpfel', want: 'Äp' },
    { title: '🍜 Борщ', want: 'Бо' },
    { title: '1 x', want: 'X' },
    { title: '🍲 Ö', want: 'Ö' },
    // Without any letter the name keeps the old result.
    { title: '🍕', want: '🍕' },
    { title: '🍕🍕', want: '🍕🍕' },
    { title: '2024', want: '20' },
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
