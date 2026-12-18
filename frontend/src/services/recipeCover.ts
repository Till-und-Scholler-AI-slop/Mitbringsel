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

/**
 * Two letters of the title: the first character in upper case and the next
 * one in lower case, white space left out ("Linsencurry" → "Li"). Empty for
 * a blank title.
 */
export function coverLetters(title: string): string {
  const chars = Array.from(graphemes.segment(trimSpace(title)), (s) => s.segment).filter(
    (c) => trimSpace(c) !== '',
  )
  const [first = '', second = ''] = chars
  return first.toLocaleUpperCase() + second.toLocaleLowerCase()
}

/** The cover color of a recipe, the same for the same ID on every device. */
export function coverColor(recipeId: string): CoverColor {
  let sum = 0
  for (let i = 0; i < recipeId.length; i++) sum += recipeId.charCodeAt(i)
  return COVER_COLORS[sum % COVER_COLORS.length]!
}
