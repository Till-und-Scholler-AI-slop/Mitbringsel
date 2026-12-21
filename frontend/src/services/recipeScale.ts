// The quantities of a recipe for another number of servings than it was
// written for (#285, A8). Only for reading a recipe: the result is rounded
// to what one can measure in a kitchen and is never saved.
//
// ⅓ and ⅔ are written here and not in formatQuantity: the editor uses that
// one too, and its parser does not read them back.

import type { IngredientUnit, RecipeIngredientInput } from '@/types/api'

import { type LineFormat, quantityText, withUnitWord } from './ingredientLine'
import { QUANTITY_DECIMALS } from './itemForm'

// Decimals of a scaled quantity.
const SCALED_DECIMALS = 2
// Grams and millilitres are whole numbers from this quantity on: no kitchen
// scale shows 333.33 g.
const WHOLE_FROM = 10
const WHOLE_UNITS: ReadonlySet<IngredientUnit> = new Set<IngredientUnit>(['g', 'ml'])
// "1/3" is stored as 0.333, so this close to a third is a third.
const THIRD_TOLERANCE = 0.5 / 10 ** QUANTITY_DECIMALS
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
 * as; "" without a quantity.
 */
export function scaledQuantityText(
  ingredient: Pick<RecipeIngredientInput, 'quantity' | 'unit'>,
  from: number,
  to: number,
  format: LineFormat,
): string {
  const { quantity, unit } = ingredient
  if (quantity === null || quantity === undefined) return ''
  if (from === to) {
    // Rounded to what is shown first: the API takes more decimals, and
    // 0.0001 must not read "0" nor 0.3338 (shown as 0.334) "⅓".
    const entered = roundAboveZero(quantity, QUANTITY_DECIMALS)
    const thirds = countThirds(entered)
    if (thirds !== null) return thirdsText(thirds, unit, format)
    return quantityText({ quantity: entered, unit }, format)
  }

  // Looked for before rounding: 0.33 is no third, 1 / 3 is one.
  const exact = scaleExactly(quantity, from, to)
  const thirds = isWhole(exact, unit) ? null : countThirds(exact)
  if (thirds !== null) return thirdsText(thirds, unit, format)
  return quantityText({ quantity: scaleQuantity(quantity, unit, from, to), unit }, format)
}

// A number of thirds that is not whole, with its unit word: 4 is "1⅓ Dosen".
function thirdsText(
  thirds: number,
  unit: IngredientUnit | null | undefined,
  format: LineFormat,
): string {
  const whole = Math.floor(thirds / 3)
  const glyph = thirds % 3 === 1 ? '⅓' : '⅔'
  return withUnitWord(`${whole === 0 ? '' : whole}${glyph}`, thirds / 3, unit, format)
}

// The scaled quantity before rounding. A stored 0.333 counts as the third
// it was typed as, so three times as much is 1 and not 0.999.
function scaleExactly(quantity: number, from: number, to: number): number {
  const thirds = countThirds(quantity)
  return thirds === null ? (quantity * to) / from : (thirds * to) / (3 * from)
}

// How many thirds the value is (4 for 1⅓), or null if it does not end in ⅓
// or ⅔; whole numbers do not.
function countThirds(value: number): number | null {
  const thirds = Math.round(value * 3)
  if (thirds % 3 === 0) return null
  return Math.abs(value - thirds / 3) < THIRD_TOLERANCE ? thirds : null
}

function isWhole(quantity: number, unit: IngredientUnit | null | undefined): boolean {
  return !!unit && WHOLE_UNITS.has(unit) && quantity >= WHOLE_FROM
}

// Rounds a quantity above 0; what would become 0 is the smallest step
// instead (0.01 with 2 decimals).
function roundAboveZero(value: number, decimals: number): number {
  const factor = 10 ** decimals
  const steps = Math.round(Number((value * factor).toPrecision(SIGNIFICANT_DIGITS)))
  return Math.max(steps, 1) / factor
}
