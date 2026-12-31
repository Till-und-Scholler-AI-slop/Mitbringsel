// One ingredient as a line of text and back, as the recipe editor shows it
// in its field: "2 EL Öl", "1½ Dosen Kokosmilch", "1 Ingwer, daumengroß",
// "1 Limette, optional". Typing a line adds the ingredient; tapping an
// ingredient puts its line back into the field to correct it.
//
// The rules follow the parser of the editor prototype (design boards
// "rezepte-weg3b-*", #285): a leading quantity (whole, decimal, 1/2,
// 1 1/2, ½ ⅓ ⅛, a range "2-3" or "1½-2½"), then a unit word, the name, a
// note after the first comma and the word "optional" anywhere. It reads
// German and English unit words in both languages. Of the notations of
// recipe pages it knows "ca. 200 g", "2 Zwiebel(n)" and, in English,
// "1-1/2 cups" (#457). Lines it gets wrong are corrected by hand; there is
// no guessing beyond these rules.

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
  ...words('pack', 'packung', 'packungen', 'päckchen', 'pack', 'packs'),
  ...words('pack', 'pck', 'pkg', 'pkt', 'packg', 'pckg'),
  ...words('tsp', 'tl', 'teelöffel', 'tsp', 'teaspoon', 'teaspoons'),
  ...words('tbsp', 'el', 'esslöffel', 'tbsp', 'tablespoon', 'tablespoons'),
  ...words('pinch', 'prise', 'prisen', 'pr', 'pinch', 'pinches'),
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

const GLYPHS: Record<string, number> = {
  '½': 1 / 2,
  '¼': 1 / 4,
  '¾': 3 / 4,
  '⅓': 1 / 3,
  '⅔': 2 / 3,
  '⅛': 1 / 8,
  '⅜': 3 / 8,
  '⅝': 5 / 8,
  '⅞': 7 / 8,
}
const GLYPH = `[${Object.keys(GLYPHS).join('')}]`
// The glyph a fractional part is written with; other parts stay decimals. The
// thirds are as valueOf rounds them, so a glyph reads back as the same number.
const GLYPH_OF = new Map<number, string>([
  [0.5, '½'],
  [0.25, '¼'],
  [0.75, '¾'],
  [0.333, '⅓'],
  [0.667, '⅔'],
])
// Written only alone, not "1⅛", and only in the recipe: by the editor
// (quantityText), the recipe view and the slip (recipeScale.ts). In the notes
// on the shopping list it stays "0,125", so formatQuantity leaves it out.
export const EIGHTH = 0.125
export const EIGHTH_GLYPH = '⅛'

// A plain number: digits, optionally with one decimal or thousands sign.
const PLAIN = String.raw`\d+(?:[.,]\d+)?`
// A quantity: "1 1/2", "1/2", "2,5", "1½", "1 ½" or "½".
const AMOUNT = String.raw`\d+\s+\d+/\d+|\d+/\d+|${PLAIN}(?:\s*${GLYPH})?|${GLYPH}`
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
const FRACTION_SIGN = new RegExp(`/|${GLYPH}`)
// A quantity that ends in a glyph: "½", "1½", "1 ½".
const GLYPH_AMOUNT = new RegExp(String.raw`^(.*?)\s*(${GLYPH})$`)
// American for 1½: "1-1/2 cups", "1-½ cups", without spaces and before a
// proper fraction (joinMixedNumber). Not where the number is only a part of
// what the line says: "1-1/2 to 2 cups", "1-1/2 inch piece ginger".
const MIXED_NUMBER = new RegExp(
  String.raw`^([1-9]\d*)[-–](?=(?:(\d+)/(\d+)|${GLYPH})(?!\d|\s+(?:to\s+\d|inch)))`,
)
// "ca." in front of a quantity, in German and English.
const ABOUT =
  /^((?:ca|approx|ungef)\.?|circa|zirka|etwa|ungefähr|approximately|about|around)\s*(?=\S)/i
// A unit word right after the quantity, also with an ending that is left
// open ("Zehe/n", "Prise(n)") and an optional dot ("Pck.").
const UNIT = /^(\p{L}+(?:\(\p{L}{1,2}\)|\/\p{L}{1,2})?)\.?(?=\s|$)/u
// The ending of a word that pages leave open, because they do not know the
// quantity: "Zwiebel(n)", "Ei(er)", "Zehe/n". Only two letters of the word
// are part of the match, so a long line stays fast.
const OPEN_ENDING = /(\p{L}{2})(?:\((n|en|e|er|s|es)\)|\/(n|en|e|er|s|es))(?=[.,;)]?(?:\s|$))/gu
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
 * "ca." in front of the quantity goes into the note too, after a range.
 */
export function parseIngredientLine(
  raw: string,
  decimalSeparator: DecimalSeparator,
): IngredientLineFields | null {
  // NFC, so a unit word typed in decomposed form ("Teelöffel" as o + ¨)
  // matches. Without NUL, which the server refuses in any text. "1⁄2" with
  // the fraction slash U+2044 is "1/2". Trimmed like the server, so a line
  // of only U+0085 is empty here too.
  let s = trimSpace(raw.normalize('NFC').replaceAll('\0', '').replaceAll('\u2044', '/'))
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

  const about = ABOUT.exec(s)
  const lead = readQuantity(about ? s.slice(about[0].length) : s, decimalSeparator)
  let quantity: number | null = null
  let unit: IngredientUnit | null = null
  let name = s
  if (lead) {
    quantity = lead.quantity
    unit = lead.unit
    name = lead.rest
    // The range first, where noteRange looks for it.
    note = [lead.range, about?.[1]!.toLowerCase(), note].filter(Boolean).join(', ')
  }

  name = trimSpace(closeEndings(name, !lead?.isSingle))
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

// `s` with the open endings of its words written out: "Zwiebel(n)" is
// "Zwiebeln", for a single one "Zwiebel".
function closeEndings(s: string, plural: boolean): string {
  return s.replace(
    OPEN_ENDING,
    (_, word: string, inBrackets?: string, afterSlash?: string) =>
      word + (plural ? (inBrackets ?? afterSlash) : ''),
  )
}

interface LeadingQuantity {
  quantity: number
  unit: IngredientUnit
  /** "2–3" for a range, else empty. */
  range: string
  /** The text after the quantity and unit. */
  rest: string
  /** It counts no more than one of `rest`: "1 Zwiebel", not "1 kg". */
  isSingle: boolean
}

// The quantity and unit at the start of `s`, or null if it has none that
// fits. A range that cannot end in the fraction after it is read again up
// to the plain number, so "2-3 1/2-Liter-Flaschen" is 2–3 bottles.
function readQuantity(s: string, sep: DecimalSeparator): LeadingQuantity | null {
  const text = joinMixedNumber(s, sep)
  return readQuantityAs(QUANTITY, text, sep) ?? readQuantityAs(QUANTITY_PLAIN_END, text, sep)
}

// `s` with a leading "1-1/2" as "1 1/2", only in English: in German it may
// be meant as a range, so the line stays the name (#457).
function joinMixedNumber(s: string, sep: DecimalSeparator): string {
  if (sep !== '.') return s
  return s.replace(MIXED_NUMBER, (all, whole: string, numerator?: string, denominator?: string) =>
    numerator && Number(numerator) >= Number(denominator) ? all : `${whole} `,
  )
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
  const unit = unitMatch ? unitOfWord(closeEndings(unitMatch[1]!, false)) : undefined
  // Only a unit may follow the number without a space: "250g", not "7Up".
  if (after !== '' && after === spaced && unit === undefined) return null

  const range = m[2] ? `${rangeEndText(m[1]!.trim(), sep)}–${rangeEndText(m[2], sep)}` : ''
  const atMostOne = quantity <= 1 && range === ''
  const pieces = { quantity, unit: 'piece' as const, range, isSingle: atMostOne }
  if (unit === undefined) return { ...pieces, rest: spaced }
  const rest = spaced.slice(unitMatch![0].length).trim()
  // "1 Prise" alone: the unit word is the name.
  if (rest === '') return { ...pieces, rest: unitMatch![1]! }
  return { quantity, unit, range, rest, isSingle: atMostOne && unit === 'piece' }
}

// One end of a range as the note keeps it: without grouping signs and
// without zeros at the end, so "500–1.000" is "500–1000" and "1–1,250" is
// "1–1,25". Those read the same in every language; the recipe's own need
// not fit the text, e.g. in a copy (#497).
function rangeEndText(text: string, sep: DecimalSeparator): string {
  return text.replace(/^\d+[.,]\d+/, (number) => {
    if (groupsThousands(number, sep)) return number.replace(/[.,]/, '')
    let end = number.length
    while (number[end - 1] === '0') end--
    if (/[.,]/.test(number[end - 1]!)) return number.slice(0, end - 1)
    const short = number.slice(0, end)
    // Not "1,1250" as "1,125", which another language takes for 1125.
    return LOOKS_GROUPED.test(short) ? number : short
  })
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
  } else if ((m = GLYPH_AMOUNT.exec(t))) {
    const whole = m[1] === '' ? 0 : plainValue(m[1]!, sep)
    value = whole === null ? null : whole + GLYPHS[m[2]!]!
  } else {
    value = plainValue(t, sep)
  }
  if (value === null || !Number.isFinite(value)) return null
  return roundToItem(value)
}

// A plain number. The language's decimal sign is a decimal sign. The other
// sign is one too ("2.5" in German), unless exactly three digits follow
// and the number before it does not start with 0: then it groups thousands
// as in the other language ("1.000 g" in German, "1,000 g" in English).
// "0.250 kg" is a quarter kilo in both languages.
function plainValue(text: string, sep: DecimalSeparator): number | null {
  const value = Number(
    groupsThousands(text, sep) ? text.replace(/[.,]/, '') : text.replace(',', '.'),
  )
  return Number.isNaN(value) ? null : value
}

// "1.000" or "1,000": thousands in one language, decimals in the other.
const LOOKS_GROUPED = /^[1-9]\d{0,2}[.,]\d{3}$/

// Whether the sign in a plain number groups thousands, see plainValue.
function groupsThousands(text: string, sep: DecimalSeparator): boolean {
  return !text.includes(sep) && LOOKS_GROUPED.test(text)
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

// `value` with the decimals an item takes.
function roundToItem(value: number): number {
  const factor = 10 ** QUANTITY_DECIMALS
  return Math.round(value * factor) / factor
}

/**
 * A quantity as a recipe writes it: halves, quarters and thirds as ½ ¼ ¾ ⅓ ⅔
 * ("1½"), otherwise with up to the decimals an item takes and the language's
 * decimal sign, without thousands separators.
 */
export function formatQuantity(quantity: number, decimalSeparator: DecimalSeparator): string {
  const rounded = roundToItem(quantity)
  const whole = Math.floor(rounded)
  const part = roundToItem(rounded - whole)
  const glyph = GLYPH_OF.get(part)
  if (glyph) return `${whole === 0 ? '' : whole}${glyph}`
  return String(rounded).replace('.', decimalSeparator)
}

/**
 * The quantity as the editor shows it, with its unit word ("2 EL", "1 Dose",
 * "½ Dose", "⅛ l"), the number alone for pieces and a quantity without a
 * unit, or "" without a quantity.
 */
export function quantityText(
  ingredient: Pick<RecipeIngredientInput, 'quantity' | 'unit'>,
  format: LineFormat,
): string {
  const { quantity, unit } = ingredient
  if (quantity === null || quantity === undefined) return ''
  const number =
    roundToItem(quantity) === EIGHTH
      ? EIGHTH_GLYPH
      : formatQuantity(quantity, format.decimalSeparator)
  return withUnitWord(number, quantity, unit, format)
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
const LIST_MARK = /^\s*(?:[-–•●◦▪‣*·]|\d{1,2}[.)])(?:\s+|$)/
// A check box in front of a pasted line, as recipe pages have them for
// ticking off ("▢ 250 g rote Linsen"), or "[ ]" in a note. No name starts
// with one, so it needs no space after it.
const CHECK_BOX = /^\s*(?:[▢□◻☐☑☒✓✔✅]\uFE0F?|\[[\sxX]?\])\s*/u

// Words that make a heading of a pasted line without ":" (isHeading).
const LIST_TITLES = new Set(['zutaten', 'ingredients'])
const HEADING_ARTICLES = new Set(['den', 'die', 'das', 'the'])
const HEADING_JOINTS = /\s+(?:und|oder|and|or|&|\+)\s+/i
// Words of an English "for the …": "cheese sauce".
const HEADING_WORDS_EN = 2

/**
 * Whether a pasted line without ":" is a heading: "Für die Béchamel", "For
 * the cheese sauce", "Zum Bestreuen", "Zutaten für 4 Personen", also with
 * something in brackets after it. Only what surely names no ingredient: a
 * second noun may be one ("Für die Form Butter"), and "Cashew-Sauce" could
 * be a heading or something to buy, so both are read as ingredients.
 */
function isHeading(line: string): boolean {
  const text = trimSpace(trimSpace(line).replace(/\([^()]*\)$/, ''))
  const [first = '', ...rest] = text.split(/\s+/)
  const word = first.toLowerCase()
  if (LIST_TITLES.has(word)) return rest.length === 0 || /^(?:für|for)$/i.test(rest[0]!)
  if (word === 'außerdem') return rest.length === 0
  if (word === 'zum' || word === 'zur') return rest.length === 1 && isWord(rest[0]!)
  if (word !== 'für' && word !== 'for') return false
  return rest
    .join(' ')
    .split(HEADING_JOINTS)
    .every((part) => namesOnePart(part.split(' '), word === 'for'))
}

// Whether the words after "Für" name one part of the recipe: "die Béchamel",
// "die helle Soße", "the cheese sauce", "Teig".
function namesOnePart(words: string[], english: boolean): boolean {
  if (!words.every(isWord)) return false
  const named = HEADING_ARTICLES.has(words[0]!.toLowerCase()) ? words.slice(1) : words
  if (named.length <= 1) return named.length === 1
  if (english) return named.length < words.length && named.length <= HEADING_WORDS_EN
  // German: adjectives, then the noun, which is the only word with a capital.
  return named.every((word, i) => /^\p{Lu}/u.test(word) === (i === named.length - 1))
}

function isWord(s: string): boolean {
  return /^\p{L}[\p{L}-]*$/u.test(s)
}

/** An ingredient read from pasted text and its line there, counted from 1. */
export interface NumberedIngredient {
  line: number
  fields: IngredientLineFields
}

/**
 * Reads pasted text, one ingredient per line, without list signs and check
 * boxes in front; lines without an ingredient (empty, headings, also without
 * ":") are skipped. Each keeps its line number, so a message can name the
 * line.
 */
export function readIngredientLines(
  text: string,
  decimalSeparator: DecimalSeparator,
): NumberedIngredient[] {
  const read: NumberedIngredient[] = []
  // NFC here too: a decomposed "Für" must be found as a heading.
  const lines = text.normalize('NFC').split(/\r?\n/)
  lines.forEach((raw, i) => {
    const line = raw.replace(LIST_MARK, '').replace(CHECK_BOX, '')
    const fields = isHeading(line) ? null : parseIngredientLine(line, decimalSeparator)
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
