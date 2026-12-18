// What a recipe without a picture shows where the picture goes: a colored
// area with two letters of its title (design boards "rezepte-weg3b-*",
// #285). The picture field comes later at the same place.
//
// The color comes from the recipe's ID, not from its title as in the
// prototype, so it does not change while the title is typed. The colors
// are keys; the component maps them to design tokens, so dark mode works.

import { trimSpace } from './recipeContent'

/** The colors of the cover, in the order of the prototype. */
export const COVER_COLORS = ['mint', 'lilac', 'lemon', 'sky', 'melon'] as const
export type CoverColor = (typeof COVER_COLORS)[number]

// Splits into what a reader sees as one character, so an emoji made of
// several code points stays whole.
const graphemes = new Intl.Segmenter(undefined, { granularity: 'grapheme' })

// A character that starts with a letter of any script ("Ä", "Б", "ラ").
const letter = /^\p{L}/u

/**
 * Two letters of the title: the first character in upper case and the next
 * one in lower case, white space left out ("Linsencurry" → "Li"). Leading
 * characters that are not letters (emoji, digits, punctuation) are skipped,
 * so "🍲 Suppe" gives "Su" like any other recipe; a title without a letter
 * keeps them ("🍕" → "🍕"). Empty for a blank title.
 */
export function coverLetters(title: string): string {
  const chars = Array.from(graphemes.segment(trimSpace(title)), (s) => s.segment).filter(
    (c) => trimSpace(c) !== '',
  )
  const firstLetter = chars.findIndex((c) => letter.test(c))
  const [first = '', second = ''] = firstLetter > 0 ? chars.slice(firstLetter) : chars
  return first.toLocaleUpperCase() + second.toLocaleLowerCase()
}

/** The cover color of a recipe, the same for the same ID on every device. */
export function coverColor(recipeId: string): CoverColor {
  let sum = 0
  for (let i = 0; i < recipeId.length; i++) sum += recipeId.charCodeAt(i)
  return COVER_COLORS[sum % COVER_COLORS.length]!
}
