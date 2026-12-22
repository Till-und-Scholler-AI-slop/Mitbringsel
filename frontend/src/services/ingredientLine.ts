// One ingredient as a line of text and back, as the recipe editor shows it
// in its field: "2 EL Öl", "1½ Dosen Kokosmilch", "1 Ingwer, daumengroß",
// "1 Limette, optional". Typing a line adds the ingredient; tapping an
// ingredient puts its line back into the field to correct it.
//
// The rules follow the parser of the editor prototype (design boards
// "rezepte-weg3b-*", #285): a leading quantity (whole, decimal, 1/2,
// 1 1/2, ½ ¼ ¾, a range "2-3" or "1½-2½"), then a unit word, the name, a
// note after the first comma and the word "optional" anywhere. It reads
// German and English unit words in both languages. Lines it gets wrong are
// corrected by hand; there is no guessing beyond these rules.

import type { IngredientUnit, RecipeIngredientInput } from '@/types/api'

import { ITEM_QUANTITY_MAX, QUANTITY_DECIMALS } from './itemForm'
import type { DecimalSeparator } from './quickAdd'
import { trimSpace } from './recipeContent'

/** Longest ingredient name the server takes (characters after trimming). */
export const INGREDIENT_NAME_MAX = 100
/** Longest ingredient note the server takes (characters after trimming). */
export const INGREDIENT_NOTE_MAX = 200

/** The fields of an ingredient that a line says; `step` and `section` are not part of it. */
export type IngredientLineFields = Required<
  Pick<RecipeIngredientInput, 'name' | 'quantity' | 'unit' | 'note' | 'optional'>
>

/** What writing a line needs from the current language. */
export interface LineFormat {
  decimalSeparator: DecimalSeparator
  /**
   * The unit's word, singular for a count of 1 and plural for 2: "Dose",
   * "Dosen". Fits vue-i18n's `t(key, count)`; quantityText picks the count.
   */
  unitWord(unit: IngredientUnit, count: 1 | 2): string
}

// The word written for an optional ingredient. The same in German and
// English, so it is not translated.
const OPTIONAL_WORD = 'optional'

// Unit words in German and English, lower case, singular and plural. Every
// word of `ingredientUnits` in the locale files must be here, so a written
// line reads back (a test checks it). A Map, so "constructor" is no unit.
const UNIT_WORDS = new Map<string, IngredientUnit>([
  ...words('piece', 'stück', 'stueck', 'stk', 'piece', 'pieces', 'pc', 'pcs'),
  ...words('g', 'g', 'gr', 'gramm', 'gram', 'grams'),
  ...words('kg', 'kg', 'kilo', 'kilogramm', 'kilogram', 'kilograms'),
  ...words('ml', 'ml', 'milliliter', 'milliliters', 'millilitre', 'millilitres'),
  ...words('l', 'l', 'liter', 'liters', 'litre', 'litres'),
  ...words('pack', 'packung', 'packungen', 'pck', 'pkg', 'päckchen', 'pack', 'packs'),
  ...words('tsp', 'tl', 'teelöffel', 'tsp', 'teaspoon', 'teaspoons'),
  ...words('tbsp', 'el', 'esslöffel', 'tbsp', 'tablespoon', 'tablespoons'),
  ...words('pinch', 'prise', 'prisen', 'pinch', 'pinches'),
  ...words('bunch', 'bund', 'bunch', 'bunches'),
  ...words('can', 'dose', 'dosen', 'can', 'cans', 'tin', 'tins'),
  ...words('clove', 'zehe', 'zehen', 'clove', 'cloves'),
  ...words('slice', 'scheibe', 'scheiben', 'slice', 'slices'),
])

function words(unit: IngredientUnit, ...all: string[]): [string, IngredientUnit][] {
  return all.map((w) => [w, unit])
}

/** The unit of a word in German or English, in any case, or undefined. */
export function unitOfWord(word: string): IngredientUnit | undefined {
  return UNIT_WORDS.get(word.toLowerCase())
}

const GLYPHS: Record<string, number> = { '½': 0.5, '¼': 0.25, '¾': 0.75 }
// The glyph a fractional part is written with; other parts stay decimals.
const GLYPH_OF = new Map<number, string>([
  [0.5, '½'],
  [0.25, '¼'],
  [0.75, '¾'],
])

// A plain number: digits, optionally with one decimal or thousands sign.
const PLAIN = String.raw`\d+(?:[.,]\d+)?`
// A quantity: "1 1/2", "1/2", "2,5", "1½", "1 ½" or "½".
const AMOUNT = String.raw`\d+\s+\d+/\d+|\d+/\d+|${PLAIN}(?:\s*[½¼¾])?|[½¼¾]`
// A leading quantity, then optionally a range "- 3" or "- 2½". Group 1 is
// the quantity, group 2 the end of the range.
const QUANTITY = new RegExp(String.raw`^(${AMOUNT})(?:\s*[-–]\s*(${AMOUNT}))?`)
// The same with only a plain number at the end, for lines whose fraction
// belongs to the name: "2-3 1/2-Liter-Flaschen Wasser".
const QUANTITY_PLAIN_END = new RegExp(String.raw`^(${AMOUNT})(?:\s*[-–]\s*(${PLAIN}))?`)
// A note that starts with a range, as parseIngredientLine writes it: "2–3"
// alone or "2–3, geschält". Not "2–3 cm dick", which says something else,
// nor "2–3,5 cm dick": its comma belongs to the number. Group 3 is the note
// after the range.
const RANGE_NOTE = new RegExp(
  String.raw`^(${AMOUNT})\s*[-–]\s*(${AMOUNT})\s*(?:,(?!\d)(.*))?$`,
  's',
)
// What makes a quantity a fraction: "1/2", "1 1/2", "1½".
const FRACTION_SIGN = /[/½¼¾]/
// A unit word right after the quantity, with an optional dot ("Pck.").
const UNIT = /^(\p{L}+)\.?(?=\s|$)/u
// "optional" as a word, also in brackets.
const OPTIONAL = /\(?\boptional\b\)?/i
// The first comma that is not part of a number starts the note.
const NOTE_COMMA = /,(?!\d)/

/**
 * Reads one line into an ingredient, or null if the line names none: empty,
 * only a quantity or a note, or a heading such as "Für den Teig:" (the
 * steps already group the ingredients, so headings are left out).
 *
 * A quantity without a unit word counts pieces. A quantity of 0 or above
 * the limit is no quantity: the line stays the name as written. A range
 * "2-3" keeps the first value and puts "2–3" in front of the note. It may
 * end in a fraction ("1½-2½") if that is more than its start (endsRange).
 */
export function parseIngredientLine(
  raw: string,
  decimalSeparator: DecimalSeparator,
): IngredientLineFields | null {
  // NFC, so a unit word typed in decomposed form ("Teelöffel" as o + ¨)
  // matches. Without NUL, which the server refuses in any text. Trimmed
  // like the server, so a line of only U+0085 is empty here too.
  let s = trimSpace(raw.normalize('NFC').replaceAll('\0', ''))
  if (s === '' || s.endsWith(':')) return null

  let optional = false
  s = s.replace(OPTIONAL, () => {
    optional = true
    return ''
  })
  s = trimSpace(trimEnd(s.replace(/\s{2,}/g, ' ')))

  let note = ''
  const comma = NOTE_COMMA.exec(s)
  if (comma) {
    note = trimSpace(s.slice(comma.index + 1))
    s = trimSpace(s.slice(0, comma.index))
  }

  const lead = readQuantity(s, decimalSeparator)
  let quantity: number | null = null
  let unit: IngredientUnit | null = null
  let name = s
  if (lead) {
    quantity = lead.quantity
    unit = lead.unit
    name = lead.rest
    if (lead.range) note = note ? `${lead.range}, ${note}` : lead.range
  }

  name = trimSpace(name)
  note = trimSpace(note)
  if (name === '') return null
  return { name, quantity, unit, note: note === '' ? null : note, optional }
}

// `s` without commas and white space at the end ("2 Eier, optional" leaves
// "2 Eier, "). A loop, not /[,\s]+$/, which takes quadratic time on a long
// run of commas inside a pasted line.
function trimEnd(s: string): string {
  let end = s.length
  while (end > 0 && /[,\s\u0085]/.test(s[end - 1]!)) end--
  return s.slice(0, end)
}

interface LeadingQuantity {
  quantity: number
  unit: IngredientUnit
  /** "2–3" for a range, else empty. */
  range: string
  /** The text after the quantity and unit. */
  rest: string
}

// The quantity and unit at the start of `s`, or null if it has none that
// fits. A range that cannot end in the fraction after it is read again up
// to the plain number, so "2-3 1/2-Liter-Flaschen" is 2–3 bottles.
function readQuantity(s: string, sep: DecimalSeparator): LeadingQuantity | null {
  return readQuantityAs(QUANTITY, s, sep) ?? readQuantityAs(QUANTITY_PLAIN_END, s, sep)
}

// readQuantity with one of the two patterns. Null for no number, a number
// glued to a word that is no unit ("7Up"), a quantity out of range or an
// end that makes no range.
function readQuantityAs(pattern: RegExp, s: string, sep: DecimalSeparator): LeadingQuantity | null {
  const m = pattern.exec(s)
  if (!m) return null
  const quantity = valueOf(m[1]!, sep)
  if (quantity === null || quantity <= 0 || quantity > ITEM_QUANTITY_MAX) return null
  if (m[2] && !endsRange(quantity, m[2], sep)) return null

  const after = s.slice(m[0].length)
  const spaced = after.trimStart()
  const unitMatch = UNIT.exec(spaced)
  const unit = unitMatch ? unitOfWord(unitMatch[1]!) : undefined
  // Only a unit may follow the number without a space: "250g", not "7Up".
  if (after !== '' && after === spaced && unit === undefined) return null

  const range = m[2] ? `${m[1]!.trim()}–${m[2]}` : ''
  if (unit === undefined) return { quantity, unit: 'piece', range, rest: spaced }
  const rest = spaced.slice(unitMatch![0].length).trim()
  // "1 Prise" alone: the unit word is the name.
  if (rest === '') return { quantity, unit: 'piece', range, rest: unitMatch![1]! }
  return { quantity, unit, range, rest }
}

// Whether a range from `start` can end in `end`. A fraction must be more
// than the start: "1-1/2 cups" and "2-3/4 cups" are 1½ and 2¾ cups in
// American recipes, not a range down to ½ or ¾. A plain number always can.
function endsRange(start: number, end: string, sep: DecimalSeparator): boolean {
  if (!FRACTION_SIGN.test(end)) return true
  const value = valueOf(end, sep)
  return value !== null && value > start
}

// The value of a quantity as the regex QUANTITY matched it, rounded to the
// decimals an item takes, so every ingredient fits on a shopping list.
function valueOf(text: string, sep: DecimalSeparator): number | null {
  const t = text.trim()
  let value: number | null
  let m = /^(\d+)\s+(\d+)\/(\d+)$/.exec(t)
  if (m) {
    value = Number(m[1]) + Number(m[2]) / Number(m[3])
  } else if ((m = /^(\d+)\/(\d+)$/.exec(t))) {
    value = Number(m[1]) / Number(m[2])
  } else if ((m = /^(.*?)\s*([½¼¾])$/.exec(t))) {
    const whole = m[1] === '' ? 0 : plainValue(m[1]!, sep)
    value = whole === null ? null : whole + GLYPHS[m[2]!]!
  } else {
    value = plainValue(t, sep)
  }
  if (value === null || !Number.isFinite(value)) return null
  const factor = 10 ** QUANTITY_DECIMALS
  return Math.round(value * factor) / factor
}

// A plain number. The language's decimal sign is a decimal sign. The other
// sign is one too ("2.5" in German), unless exactly three digits follow
// and the number before it does not start with 0: then it groups thousands
// as in the other language ("1.000 g" in German, "1,000 g" in English).
// "0.250 kg" is a quarter kilo in both languages.
function plainValue(text: string, sep: DecimalSeparator): number | null {
  const other = sep === ',' ? '.' : ','
  let t = text
  if (t.includes(other)) {
    t = /^[1-9]\d{0,2}[.,]\d{3}$/.test(t) ? t.replace(other, '') : t.replace(other, '.')
  }
  if (sep === ',') t = t.replace(',', '.')
  const value = Number(t)
  return Number.isNaN(value) ? null : value
}

/** The range a note starts with, see noteRange. */
export interface NoteRange {
  /** The end of the range; its start is the quantity. */
  end: number
  /** The note without the range, or null if it says nothing else. */
  rest: string | null
}

/**
 * The range "2–3" that parseIngredientLine put in front of the note, or
 * null if the note does not start with one or its start is not the
 * quantity (then it says something else).
 *
 * `recipeSeparator` is the decimal sign of the recipe's language, not of
 * the app's: "1–1,250" is up to 1¼ in a German recipe and up to 1250 in an
 * English one, whoever reads it. If the start does not fit the quantity
 * that way, the range was written with the sign of the other language.
 */
export function noteRange(
  note: string | null | undefined,
  quantity: number,
  recipeSeparator: DecimalSeparator,
): NoteRange | null {
  const m = RANGE_NOTE.exec(note ?? '')
  if (!m) return null
  const other = recipeSeparator === ',' ? '.' : ','
  for (const sep of [recipeSeparator, other] as const) {
    const end = valueOf(m[2]!, sep)
    if (valueOf(m[1]!, sep) === quantity && end && endsRange(quantity, m[2]!, sep)) {
      return { end, rest: trimSpace(m[3] ?? '') || null }
    }
  }
  return null
}

/**
 * A quantity as the editor writes it: halves and quarters as ½ ¼ ¾ ("1½"),
 * otherwise with up to the decimals an item takes and the language's
 * decimal sign, without thousands separators.
 */
export function formatQuantity(quantity: number, decimalSeparator: DecimalSeparator): string {
  const factor = 10 ** QUANTITY_DECIMALS
  const rounded = Math.round(quantity * factor) / factor
  const whole = Math.floor(rounded)
  const part = Math.round((rounded - whole) * factor) / factor
  const glyph = GLYPH_OF.get(part)
  if (glyph) return `${whole === 0 ? '' : whole}${glyph}`
  return String(rounded).replace('.', decimalSeparator)
}

/**
 * The quantity with its unit word ("2 EL", "1 Dose", "½ Dose"), the number
 * alone for pieces and a quantity without a unit, or "" without a quantity.
 */
export function quantityText(
  ingredient: Pick<RecipeIngredientInput, 'quantity' | 'unit'>,
  format: LineFormat,
): string {
  const { quantity, unit } = ingredient
  if (quantity === null || quantity === undefined) return ''
  return withUnitWord(formatQuantity(quantity, format.decimalSeparator), quantity, unit, format)
}

/**
 * A written quantity with its unit word, or alone for pieces and without a
 * unit. `quantity` is the value of `number` and picks singular or plural.
 */
export function withUnitWord(
  number: string,
  quantity: number,
  unit: IngredientUnit | null | undefined,
  format: LineFormat,
): string {
  if (unit === null || unit === undefined || unit === 'piece') return number
  // Plural only above one, as in the design: "½ Dose", "1½ Dosen".
  return `${number} ${format.unitWord(unit, quantity > 1 ? 2 : 1)}`
}

/**
 * The line of an ingredient, which parseIngredientLine reads back to the
 * same ingredient: "1½ Dosen Kokosmilch, gekühlt, optional".
 */
export function ingredientLine(
  ingredient: Pick<RecipeIngredientInput, 'name' | 'quantity' | 'unit' | 'note' | 'optional'>,
  format: LineFormat,
): string {
  const parts = [[quantityText(ingredient, format), ingredient.name].filter(Boolean).join(' ')]
  if (ingredient.note) parts.push(ingredient.note)
  if (ingredient.optional) parts.push(OPTIONAL_WORD)
  return parts.join(', ')
}

// A list sign in front of a pasted line ("- ", "• ", "1. ", "2) "), as in a
// message or a web page. Only with a space after it, so "1.5 kg" stays a
// quantity; a line of only such a sign names no ingredient.
const LIST_MARK = /^\s*(?:[-–•*·]|\d{1,2}[.)])(?:\s+|$)/

/** An ingredient read from pasted text and its line there, counted from 1. */
export interface NumberedIngredient {
  line: number
  fields: IngredientLineFields
}

/**
 * Reads pasted text, one ingredient per line, without list signs in front;
 * lines without an ingredient (empty, headings) are skipped. Each keeps its
 * line number, so a message can name the line.
 */
export function readIngredientLines(
  text: string,
  decimalSeparator: DecimalSeparator,
): NumberedIngredient[] {
  const read: NumberedIngredient[] = []
  text.split(/\r?\n/).forEach((line, i) => {
    const fields = parseIngredientLine(line.replace(LIST_MARK, ''), decimalSeparator)
    if (fields) read.push({ line: i + 1, fields })
  })
  return read
}

/** The ingredients of pasted text, as readIngredientLines reads them. */
export function parseIngredientLines(
  text: string,
  decimalSeparator: DecimalSeparator,
): IngredientLineFields[] {
  return readIngredientLines(text, decimalSeparator).map((read) => read.fields)
}

/** Why the server would refuse this ingredient, or null if it fits. */
export type IngredientLineProblem = 'nameTooLong' | 'noteTooLong'

/**
 * Whether the ingredient of a line is too long for the server, so the
 * editor can refuse to add it and say why. Counts characters like the
 * server (an emoji counts once).
 */
export function ingredientLineProblem(
  ingredient: Pick<IngredientLineFields, 'name' | 'note'>,
): IngredientLineProblem | null {
  if (characters(ingredient.name) > INGREDIENT_NAME_MAX) return 'nameTooLong'
  if (ingredient.note !== null && characters(ingredient.note) > INGREDIENT_NOTE_MAX) {
    return 'noteTooLong'
  }
  return null
}

// Code points, as Go counts runes.
function characters(s: string): number {
  return Array.from(s).length
}
