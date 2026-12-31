// The quantities of a recipe for another number of servings than it was
// written for (#285, A8), rounded to what one can measure in a kitchen. For
// reading a recipe and for putting it on a list (recipeMerge.ts); the recipe
// itself is never saved with them.
//
// The thirds of a scaled quantity are written here and not in formatQuantity,
// which only sees the rounded number: 0.33 is no third, 1 / 3 is one.
//
// A single eighth is "⅛" where a recipe is read (scaledAmount, rangeText) and
// "0,125" in the notes on the shopping list (scaledQuantityText): the app adds
// up only amounts that it would write the same way today (readQuantityText),
// so another spelling would leave the notes there are behind.

import type { IngredientUnit, Recipe, RecipeIngredientInput } from '@/types/api'

import {
  EIGHTH,
  EIGHTH_GLYPH,
  formatQuantity,
  type LineFormat,
  noteRange,
  unitOfWord,
  withUnitWord,
} from './ingredientLine'
import { QUANTITY_DECIMALS } from './itemForm'
import { decimalSeparatorFor } from './quickAdd'

/** Decimals of a scaled quantity. */
export const SCALED_DECIMALS = 2
// Grams and millilitres are whole numbers from this quantity on: no kitchen
// scale shows 333.33 g.
const WHOLE_FROM = 10
const WHOLE_UNITS: ReadonlySet<IngredientUnit> = new Set<IngredientUnit>(['g', 'ml'])
// What one counts: a scaled range of these has whole numbers ("3–5 Äpfel",
// not "3⅓–5"). Without a unit it is counted too.
const COUNTED_UNITS: ReadonlySet<IngredientUnit> = new Set<IngredientUnit>([
  'piece',
  'clove',
  'slice',
  'can',
  'pack',
  'bunch',
  'pinch',
])
// "1/3" is stored as 0.333, so this close to a third is a third. The same for
// an eighth: ¾ of a stored 0.167 is one.
const FRACTION_TOLERANCE = 0.5 / 10 ** QUANTITY_DECIMALS
// Digits that count before rounding. Fewer than a double has, which drops
// its noise: 1.005 * 100 is 100.49999999999999.
const SIGNIFICANT_DIGITS = 12

/**
 * The quantity for `to` servings of a recipe written for `from`, rounded: g
 * and ml from 10 on to whole numbers, everything else to 2 decimals, but
 * never down to 0. The same servings give the quantity as entered, no
 * quantity stays null.
 */
export function scaleQuantity(
  quantity: number | null | undefined,
  unit: IngredientUnit | null | undefined,
  from: number,
  to: number,
): number | null {
  if (quantity === null || quantity === undefined) return null
  if (from === to) return quantity
  const exact = scaleExactly(quantity, from, to)
  return roundAboveZero(exact, isWhole(exact, unit) ? 0 : SCALED_DECIMALS)
}

/**
 * The text of an ingredient's quantity for `to` servings, like quantityText
 * ("1½ Dosen", "2 EL", "3") and with thirds: "⅓ Dose", "1⅔ Dosen". With the
 * same servings it reads as entered, a stored 0.333 as the "⅓" it was typed
 * as; "" without a quantity. For the shopping list and its notes, where an
 * eighth stays "0,125"; a recipe is read with scaledAmount.
 */
export function scaledQuantityText(
  ingredient: Pick<RecipeIngredientInput, 'quantity' | 'unit'>,
  from: number,
  to: number,
  format: LineFormat,
): string {
  const { quantity, unit } = ingredient
  if (quantity === null || quantity === undefined) return ''
  const { number, value } = scaledNumber(quantity, unit, from, to, format)
  return withUnitWord(number, value, unit, format)
}

// A number as scaledQuantityText writes it: whole digits, then decimals or a
// glyph, then the word of the unit.
const WRITTEN_QUANTITY = /^(\d*)(?:[.,](\d+)|([½¼¾⅓⅔]))?(?: (.+))?$/
const GLYPH_VALUES: Record<string, number> = {
  '½': 1 / 2,
  '¼': 1 / 4,
  '¾': 3 / 4,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
}

/** An amount as a text says it; without a unit it is a count. */
export interface WrittenQuantity {
  quantity: number
  unit: IngredientUnit | null
}

/**
 * The amount of a text that scaledQuantityText wrote in this language, or
 * null for every other text, however close: "1 Dosen", "0,5 kg" (written
 * "½ kg"), "2–3", "1 cup".
 */
export function readQuantityText(text: string, format: LineFormat): WrittenQuantity | null {
  const m = WRITTEN_QUANTITY.exec(text)
  if (!m) return null
  const [, whole, decimals = '0', glyph, word] = m
  const unit = word === undefined ? null : unitOfWord(word)
  if (unit === undefined) return null
  const part = glyph === undefined ? 0 : GLYPH_VALUES[glyph]!
  const read = { quantity: Number(`${whole || 0}.${decimals}`) + part, unit }
  // The pattern is generous; writing the amount again is what decides.
  return scaledQuantityText(read, 1, 1, format) === text ? read : null
}

/** An amount to add up. */
export interface AmountPart {
  quantity: number
  /** It is an end of a range, which is only a rough amount (scaledAmount). */
  inRange: boolean
}

/**
 * Amounts of one unit added up for `to` servings, not rounded yet. Each
 * counts as the recipe shows it, so an end of a range is a whole number for
 * what one counts ("2–3 Dosen" for 7 instead of 5 servings adds 4 cans, not
 * 4.2). The others are added up as entered and only then scaled.
 */
export function scaledSum(
  parts: readonly AmountPart[],
  unit: IngredientUnit | null | undefined,
  from: number,
  to: number,
): number {
  let entered = 0
  let wholeEnds = 0
  for (const { quantity, inRange } of parts) {
    const exact = scaleExactly(quantity, from, to)
    if (from !== to && inRange && isWholeInRange(exact, unit)) {
      wholeEnds += roundAboveZero(exact, 0)
    } else {
      entered += exactQuantity(quantity)
    }
  }
  return scaleExactly(entered, from, to) + wholeEnds
}

/** The text of the scaledSum, rounded like a single amount: "3 EL". */
export function scaledSumText(
  parts: readonly AmountPart[],
  unit: IngredientUnit | null | undefined,
  from: number,
  to: number,
  format: LineFormat,
): string {
  const sum = scaledSum(parts, unit, from, to)
  const { number, value } =
    from === to ? enteredNumber(sum, format) : roundedNumber(sum, isWhole(sum, unit), format)
  return withUnitWord(number, value, unit, format)
}

/** What an ingredient reads for a number of servings. */
export interface ScaledAmount {
  /** "4 EL", for a range "4–6 EL", or "" without a quantity. */
  text: string
  /** The note without the range that `text` says, or null. */
  note: string | null
}

/**
 * The amount and the note of an ingredient for `to` servings. The editor
 * stores "2-3 Äpfel" as the quantity 2 with the note "2–3": here the range
 * takes the place of the quantity ("2–3", for twice the servings "4–6") and
 * leaves the note, so the two never contradict each other. A range is only
 * a rough amount, so its scaled ends are whole numbers for what one counts,
 * from 1 on: "3–5" and not "3⅓–5". A single amount keeps its thirds. An
 * eighth is "⅛", alone and as an end of a range.
 *
 * The range is read in the language of the recipe (`recipeLocale`) and
 * written in that of the app (`format`).
 */
export function scaledAmount(
  ingredient: Pick<RecipeIngredientInput, 'quantity' | 'unit' | 'note'>,
  from: number,
  to: number,
  format: LineFormat,
  recipeLocale: Recipe['locale'],
): ScaledAmount {
  const { quantity, unit } = ingredient
  const note = ingredient.note || null
  if (quantity === null || quantity === undefined) return { text: '', note }
  const range = noteRange(note, quantity, decimalSeparatorFor(recipeLocale))
  if (!range) {
    const { number, value } = recipeNumber(quantity, unit, from, to, format)
    return { text: withUnitWord(number, value, unit, format), note }
  }

  const start = recipeNumber(quantity, unit, from, to, format, isWholeInRange)
  const end = recipeNumber(range.end, unit, from, to, format, isWholeInRange)
  return { text: rangeOf(start, end, unit, format), note: range.rest }
}

/**
 * A range for the servings it was entered for, written like the one of
 * scaledAmount: "4–6 EL", "⅓–⅔ l", or "⅛ l" if both ends are the same.
 */
export function rangeText(
  start: number,
  end: number,
  unit: IngredientUnit | null | undefined,
  format: LineFormat,
): string {
  return rangeOf(
    recipeNumber(start, unit, 1, 1, format),
    recipeNumber(end, unit, 1, 1, format),
    unit,
    format,
  )
}

function rangeOf(
  start: ScaledNumber,
  end: ScaledNumber,
  unit: IngredientUnit | null | undefined,
  format: LineFormat,
): string {
  // Both may round to the same: "4", not "4–4".
  const number = start.number === end.number ? end.number : `${start.number}–${end.number}`
  return withUnitWord(number, end.value, unit, format)
}

interface ScaledNumber {
  /** As written, without the unit: "1⅓". */
  number: string
  /** What `number` says; it picks singular or plural of the unit. */
  value: number
}

// The number as a recipe is read: like scaledNumber, but a single eighth is
// "⅛". Looked for before rounding, like the thirds: half of ¼ is one, 0.13 is
// none. "1⅛" stays "1,125", as in the editor.
function recipeNumber(...args: Parameters<typeof scaledNumber>): ScaledNumber {
  const [quantity, , from, to] = args
  const exact =
    from === to ? roundAboveZero(quantity, QUANTITY_DECIMALS) : scaleExactly(quantity, from, to)
  return Math.abs(exact - EIGHTH) < FRACTION_TOLERANCE
    ? { number: EIGHTH_GLYPH, value: EIGHTH }
    : scaledNumber(...args)
}

function scaledNumber(
  quantity: number,
  unit: IngredientUnit | null | undefined,
  from: number,
  to: number,
  format: LineFormat,
  roundsToWhole = isWhole,
): ScaledNumber {
  if (from === to) return enteredNumber(quantity, format)
  const exact = scaleExactly(quantity, from, to)
  return roundedNumber(exact, roundsToWhole(exact, unit), format)
}

// A quantity for the servings it was entered for. Rounded to what is shown
// first: the API takes more decimals, and 0.0001 must not read "0" nor
// 0.3338 (shown as 0.334) "⅓".
function enteredNumber(quantity: number, format: LineFormat): ScaledNumber {
  const entered = roundAboveZero(quantity, QUANTITY_DECIMALS)
  return written(entered, countThirds(entered), format)
}

// A scaled quantity that is not rounded yet.
function roundedNumber(exact: number, whole: boolean, format: LineFormat): ScaledNumber {
  // Thirds are looked for before rounding: 0.33 is no third, 1 / 3 is one.
  return written(
    roundAboveZero(exact, whole ? 0 : SCALED_DECIMALS),
    whole ? null : countThirds(exact),
    format,
  )
}

// `thirds` is a number of thirds that is not whole (4 reads "1⅓"), or null
// for a value written with ½ ¼ ¾ or decimals.
function written(value: number, thirds: number | null, format: LineFormat): ScaledNumber {
  if (thirds === null) return { number: formatQuantity(value, format.decimalSeparator), value }
  const whole = Math.floor(thirds / 3)
  const glyph = thirds % 3 === 1 ? '⅓' : '⅔'
  return { number: `${whole === 0 ? '' : whole}${glyph}`, value: thirds / 3 }
}

// The scaled quantity before rounding. A stored 0.333 counts as the third
// it was typed as, so three times as much is 1 and not 0.999.
function scaleExactly(quantity: number, from: number, to: number): number {
  const thirds = countThirds(quantity)
  return thirds === null ? (quantity * to) / from : (thirds * to) / (3 * from)
}

/**
 * The quantity that was typed: a stored 0.333 is ⅓ again. For adding up,
 * where three times 0.667 must be 2 and not 2.001.
 */
export function exactQuantity(quantity: number): number {
  const thirds = countThirds(quantity)
  return thirds === null ? quantity : thirds / 3
}

// How many thirds the value is (4 for 1⅓), or null if it does not end in ⅓
// or ⅔; whole numbers do not.
function countThirds(value: number): number | null {
  const thirds = Math.round(value * 3)
  if (thirds % 3 === 0) return null
  return Math.abs(value - thirds / 3) < FRACTION_TOLERANCE ? thirds : null
}

/** Whether so much of the unit is measured in whole numbers: g and ml from 10 on. */
export function isWhole(quantity: number, unit: IngredientUnit | null | undefined): boolean {
  return !!unit && WHOLE_UNITS.has(unit) && quantity >= WHOLE_FROM
}

// The same for an end of a range.
function isWholeInRange(quantity: number, unit: IngredientUnit | null | undefined): boolean {
  return isWhole(quantity, unit) || ((!unit || COUNTED_UNITS.has(unit)) && quantity >= 1)
}

/**
 * Rounds a quantity above 0; what would become 0 is the smallest step
 * instead (0.01 with 2 decimals).
 */
export function roundAboveZero(value: number, decimals: number): number {
  const factor = 10 ** decimals
  const steps = Math.round(Number((value * factor).toPrecision(SIGNIFICANT_DIGITS)))
  return Math.max(steps, 1) / factor
}
