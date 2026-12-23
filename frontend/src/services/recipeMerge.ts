// What putting a recipe on a shopping list does to it (#461, A15 of #285):
// which items are new, which open items grow and which are on it already.
// Two steps, because the user may change the needs in between: needsOf adds
// up the recipe, mergeNeeds compares that with the list.
//
// Pure: no store, no clock, no randomness. The store gives the new items
// their IDs and sort keys, and one clock to the whole batch (ADR 0017).

import type { IngredientUnit, Item, Recipe, RecipeIngredientInput, Unit } from '@/types/api'

import { type LineFormat, noteRange } from './ingredientLine'
import { isItemNoteTooLong, ITEM_QUANTITY_MAX, QUANTITY_DECIMALS } from './itemForm'
import { decimalSeparatorFor, type DecimalSeparator } from './quickAdd'
import { trimSpace } from './recipeContent'
import {
  type AmountPart,
  exactQuantity,
  isWhole,
  readQuantityText,
  roundAboveZero,
  SCALED_DECIMALS,
  scaledQuantityText,
  scaledSum,
  scaledSumText,
  scaleQuantity,
  type WrittenQuantity,
} from './recipeScale'
import { suggestionHistoryKey } from './suggestions'

/** What a need takes from an ingredient; its limits are those of the server. */
export type NeedIngredient = Pick<
  RecipeIngredientInput,
  'name' | 'quantity' | 'unit' | 'note' | 'optional'
>

/** The servings a recipe was written for and the ones to buy for. */
export interface Servings {
  from: number
  to: number
}

/** One thing to buy: the same ingredient added up over the recipe. */
export interface Need {
  name: string
  /** Only if every ingredient in it is. */
  optional: boolean
  /** May be above the limit of an item; mergeNeeds answers `tooLarge` then. */
  quantity: number | null
  /** null without a quantity, or for a count without a unit. */
  unit: Unit | null
  /** Amounts in units no item has: "1 EL", "2 Dosen", "1 Dose + 2 EL". */
  rest: string | null
  /** `rest` has cans or bunches: an open item of the name does not cover it. */
  restIsBought: boolean
  /** No quantity, and `rest` is nothing but pinches: "1 Prise". */
  onlyPinches: boolean
}

/** What merging reads of an open item. */
export type MergeItem = Pick<Item, 'id' | 'name' | 'quantity' | 'unit' | 'note' | 'recipeId'>

/**
 * The recipe the notes name. A private one too: everyone in the household of
 * the list reads its title there.
 */
export type MergeRecipe = Pick<Recipe, 'id' | 'title'>

/** What the notes need from the current language. */
export interface MergeText extends LineFormat {
  /** "200 g für Lasagne". */
  share(amount: string, title: string): string
}

/** The fields of an item to create. */
export type NewItemFields = Pick<Item, 'name' | 'quantity' | 'unit' | 'note'>

/** What happens to one need on the list. */
export type MergeRow = { need: Need } & (
  | {
      kind: 'create'
      item: NewItemFields
      /** An open item of the same name that it could not be added to. */
      beside: string | null
    }
  | {
      kind: 'update'
      itemId: string
      /** The new total, in the unit of the item (or the next larger one). */
      quantity: number
      unit: Unit | null
      /** null leaves the note alone; `from` is the note that was seen. */
      note: { from: string | null; to: string } | null
      /** The item to create if this one is gone when the batch arrives. */
      fallback: NewItemFields
    }
  /** On the list already; `item` is for a user who wants it anyway. */
  | { kind: 'covered'; itemId: string; item: NewItemFields }
  /** More than an item can say, even in the next larger unit. */
  | { kind: 'tooLarge' }
)

/** A row that can go on the list (addBatch in stores/items.ts). */
export type AddableRow = Exclude<MergeRow, { kind: 'tooLarge' }>

// How the amounts of a recipe are read and written: a range in a note with
// the decimal sign of the recipe's language, the texts in the app's.
interface RecipeFormat extends LineFormat {
  recipeSeparator: DecimalSeparator
}

interface Amount {
  quantity: number
  unit: Unit | null
}

// Units that measure the same thing convert into each other by their size.
// Pieces and packs are counted, so one buys whole ones.
interface Measure {
  kind: 'mass' | 'volume' | 'piece' | 'pack'
  size: number
  counted: boolean
}
const MEASURES: Record<Unit, Measure> = {
  g: { kind: 'mass', size: 1, counted: false },
  kg: { kind: 'mass', size: 1000, counted: false },
  ml: { kind: 'volume', size: 1, counted: false },
  l: { kind: 'volume', size: 1000, counted: false },
  piece: { kind: 'piece', size: 1, counted: true },
  pack: { kind: 'pack', size: 1, counted: true },
}
const LARGER_UNIT: Partial<Record<Unit, Unit>> = { g: 'kg', ml: 'l' }

// Units of a recipe that no item has but that one buys: "2 Dosen" are not
// covered by the tomatoes on the list. The others (EL, Prise, Zehe …) are a
// little of what one has or buys anyway.
const BOUGHT_UNITS: ReadonlySet<IngredientUnit> = new Set<IngredientUnit>(['can', 'bunch'])

const AMOUNT_SEPARATOR = ' + '
// One line: the row of an item shows a line break only as a space.
const NOTE_SEPARATOR = ' · '

/**
 * What to buy for `servings.to`, in the order of the recipe: ingredients of
 * the same name added up, whatever their notes say, with g and kg (ml and l)
 * as one amount. Of a range the end counts, as the recipe shows it. Pieces
 * and packs are rounded up after adding up, everything else reads as in the
 * recipe. What does not add up ("100 g" and "2" onions) gives two needs;
 * spoons and ingredients without an amount join the first one.
 *
 * `recipeLocale` is the language of the recipe, in which its ranges are
 * read; `format` is that of the app, for the texts.
 */
export function needsOf(
  ingredients: readonly NeedIngredient[],
  servings: Servings,
  format: LineFormat,
  recipeLocale: Recipe['locale'],
): Need[] {
  const recipeFormat = { ...format, recipeSeparator: decimalSeparatorFor(recipeLocale) }
  return [...groupBy(ingredients, (i) => suggestionHistoryKey(i.name)).values()].flatMap((same) =>
    needsOfName(same, servings, recipeFormat),
  )
}

/**
 * What each need does to the list, one row per need in the same order. A
 * need is added to the first open item (`openItems` in the order of the
 * list) of the same name that has a quantity in a matching unit, but never
 * two needs to one item. Every item and note in the rows fits the limits of
 * the server, which would refuse the whole batch otherwise.
 */
export function mergeNeeds(
  needs: readonly Need[],
  openItems: readonly MergeItem[],
  recipe: MergeRecipe,
  text: MergeText,
): MergeRow[] {
  const itemsByName = groupBy(openItems, (item) => suggestionHistoryKey(item.name))
  // needsOf gives no two needs that fit the same item, but a unit changed by
  // hand can. A batch may name an item only once.
  const taken = new Set<string>()
  return needs.map((need) => {
    const sameName = itemsByName.get(suggestionHistoryKey(need.name)) ?? []
    const row = mergeNeed(need, sameName, taken, recipe, text)
    if (row.kind === 'update') taken.add(row.itemId)
    return row
  })
}

function mergeNeed(
  need: Need,
  sameName: readonly MergeItem[],
  taken: ReadonlySet<string>,
  recipe: MergeRecipe,
  text: MergeText,
): MergeRow {
  const first = sameName[0]
  if (need.quantity === null) {
    const item = newItem(need, null)
    if (first && !need.restIsBought) return { need, kind: 'covered', itemId: first.id, item }
    return { need, kind: 'create', item, beside: first?.name ?? null }
  }

  const amount = withinLimit({ quantity: need.quantity, unit: need.unit })
  if (!amount) return { need, kind: 'tooLarge' }
  const item = newItem(need, amount)
  for (const open of sameName) {
    if (open.quantity === null || taken.has(open.id)) continue
    if (measureOf(open.unit).kind !== measureOf(amount.unit).kind) continue
    const total = withinLimit(addAmounts({ quantity: open.quantity, unit: open.unit }, amount))
    // Only the sum is too large: a new item next to it.
    if (!total) break
    const note = noteWithShare(open, need, amount, recipe, text)
    return { need, kind: 'update', itemId: open.id, ...total, note, fallback: item }
  }
  return { need, kind: 'create', item, beside: first?.name ?? null }
}

// The need as an item of its own. Its note says nothing about the recipe:
// all of the item is for it, which its recipeId says.
function newItem(need: Need, amount: Amount | null): NewItemFields {
  return {
    name: need.name,
    quantity: amount?.quantity ?? null,
    unit: amount?.unit ?? null,
    note: need.rest && amount ? restEntry(need.rest) : need.rest,
  }
}

// The note of an item with the share of the recipe; null to leave it alone.
function noteWithShare(
  item: MergeItem,
  need: Need,
  amount: Amount,
  recipe: MergeRecipe,
  text: MergeText,
): { from: string | null; to: string } | null {
  let to: string
  if (item.recipeId === recipe.id) {
    // All of it is for this recipe already: the quantity says how much, and
    // only the rest needs words, as in newItem.
    if (need.rest === null) return null
    to = addToNote(item.note, need.rest, restEntry, text)
  } else {
    // For the same servings: the need is scaled already.
    const added = joinAmounts([scaledQuantityText(amount, 1, 1, text), need.rest])
    to = isOneEntry(recipe.title)
      ? addToNote(item.note, added, (sum) => text.share(sum, recipe.title), text)
      : appendToNote(item.note, text.share(added, recipe.title))
  }
  return isItemNoteTooLong(to) ? null : { from: item.note, to }
}

// How the note of an item made by a recipe says what its quantity leaves out.
function restEntry(rest: string): string {
  return `${AMOUNT_SEPARATOR.trimStart()}${rest}`
}

// Whether a share with this title is one entry of the note, also next to
// others. "für" and " + " in a title do no harm: an amount never contains
// "für", so a share has only one place where the title can start.
function isOneEntry(title: string): boolean {
  return !` ${title} `.includes(NOTE_SEPARATOR)
}

// The note with `added` in it: added up with the entries that `write` wrote,
// at the place of the first of them, or else at the end. A note may be
// written by hand, so an entry counts only if the app would write exactly
// this text for the amount read from it. Every other one stays as it is.
function addToNote(
  note: string | null,
  added: string,
  write: (amounts: string) => string,
  format: LineFormat,
): string {
  const addedParts = readAmounts(added, format)
  if (!note || !addedParts) return appendToNote(note, write(added))

  const frame = write('')
  const kept: string[] = []
  const found: WrittenQuantity[] = []
  let place: number | null = null
  for (const entry of note.split(NOTE_SEPARATOR)) {
    const amounts = entry.replace(frame, '')
    const parts = write(amounts) === entry ? readAmounts(amounts, format) : null
    if (parts && kindOf(parts) === kindOf(addedParts)) {
      place ??= kept.length
      found.push(...parts)
    } else {
      kept.push(entry)
    }
  }
  const sum = amountsText([...found, ...addedParts], format)
  kept.splice(place ?? kept.length, 0, write(sum))
  return kept.join(NOTE_SEPARATOR)
}

function appendToNote(note: string | null, entry: string): string {
  return note ? `${note}${NOTE_SEPARATOR}${entry}` : entry
}

// The amounts of a text such as "150 g + 1 EL", or null if amountsText would
// not write it like this: "1 EL + 150 g", "100 g + 2", "1 EL + 1 EL".
function readAmounts(text: string, format: LineFormat): WrittenQuantity[] | null {
  const parts = text.split(AMOUNT_SEPARATOR).map((part) => readQuantityText(part, format))
  if (!parts.every((part) => part !== null)) return null
  return amountsText(parts, format) === text ? parts : null
}

// What the amounts of an entry measure, null for a rest of only spoons. The
// one an item can say comes first.
function kindOf([first]: readonly WrittenQuantity[]): Measure['kind'] | null {
  return first && hasItemUnit(first) ? measureOf(first.unit).kind : null
}

// Amounts of one kind added up and written as a need says them: what an item
// can say first, then one per other unit.
function amountsText(parts: readonly WrittenQuantity[], format: LineFormat): string {
  const measured = parts.filter(hasItemUnit)
  const others = parts.filter((part) => !hasItemUnit(part))
  // Scaled already, and there are no ranges, whose language would matter.
  const once = { from: 1, to: 1 }
  const recipeFormat = { ...format, recipeSeparator: format.decimalSeparator }
  const texts = [restOf(others, once, recipeFormat)]
  if (measured.length > 0) {
    const unit = smallestUnit(measured)
    // Not rounded up: 1½ pieces entered by hand stay 1½.
    const sum = { quantity: measuredTotal(measured, unit, once, recipeFormat), unit }
    texts.unshift(scaledQuantityText(withinLimit(sum) ?? sum, 1, 1, format))
  }
  return joinAmounts(texts)
}

// The needs of one name: one per kind of amount, in the order of the recipe.
function needsOfName(
  same: readonly NeedIngredient[],
  servings: Servings,
  format: RecipeFormat,
): Need[] {
  const bought = groupBy(
    same.filter((i) => buyingKind(i) !== null),
    buyingKind,
  )
  const little = same.filter((i) => buyingKind(i) === null)
  const [first = [], ...others] = bought.values()
  return [[...first, ...little], ...others].map((parts) => ({
    name: trimSpace(same[0]!.name),
    optional: parts.every((i) => i.optional ?? false),
    ...totalOf(parts.filter(hasItemUnit), servings, format),
    rest: restOf(
      parts.filter((i) => !hasItemUnit(i)),
      servings,
      format,
    ),
    restIsBought: parts.some((i) => buyingKind(i) === 'other'),
    onlyPinches: areOnlyPinches(parts),
  }))
}

// What adds up to one need: a kind of measure, or everything one buys in
// units no item has. null for what does not need an item of its own.
function buyingKind(ingredient: NeedIngredient): Measure['kind'] | 'other' | null {
  if (hasItemUnit(ingredient)) return measureOf(ingredient.unit).kind
  return ingredient.unit && BOUGHT_UNITS.has(ingredient.unit) ? 'other' : null
}

// Whether there is an amount and all of them are pinches. An ingredient
// without an amount next to them ("Zucker") changes nothing.
function areOnlyPinches(parts: readonly NeedIngredient[]): boolean {
  const amounts = parts.filter((i) => typeof i.quantity === 'number')
  return amounts.length > 0 && amounts.every((i) => i.unit === 'pinch')
}

// What adding up reads of an ingredient.
type IngredientAmount = Pick<NeedIngredient, 'quantity' | 'unit' | 'note'>
type MeasuredIngredient = IngredientAmount & { quantity: number; unit?: Unit | null }

// Whether an item can say the amount. Without a unit it is a count.
function hasItemUnit<T extends IngredientAmount>(
  ingredient: T,
): ingredient is T & MeasuredIngredient {
  const { quantity, unit } = ingredient
  return typeof quantity === 'number' && (!unit || unit in MEASURES)
}

function totalOf(
  parts: readonly MeasuredIngredient[],
  servings: Servings,
  format: RecipeFormat,
): Pick<Need, 'quantity' | 'unit'> {
  if (parts.length === 0) return { quantity: null, unit: null }
  // The smallest unit of them, so scaling rounds no 5 g away next to 1 kg.
  const unit = smallestUnit(parts)
  const quantity = measureOf(unit).counted
    ? countedTotal(parts, unit, servings, format)
    : measuredTotal(parts, unit, servings, format)
  return withinLimit({ quantity, unit }) ?? { quantity, unit }
}

function smallestUnit(parts: readonly MeasuredIngredient[]): Unit | null {
  return parts
    .map((i) => i.unit ?? null)
    .reduce((a, b) => (measureOf(b).size < measureOf(a).size ? b : a))
}

// Pieces or packs: whole ones, rounded up after adding up.
function countedTotal(
  parts: readonly MeasuredIngredient[],
  unit: Unit | null,
  servings: Servings,
  format: RecipeFormat,
): number {
  const amounts = parts.map((i) => enoughOf(i, format))
  const sum = scaledSum(amounts, unit, servings.from, servings.to)
  // Rounded first: 2.001 onions are 2, not 3.
  return Math.ceil(roundAboveZero(sum, SCALED_DECIMALS))
}

// A mass or volume in `unit`, the smallest one of the parts.
function measuredTotal(
  parts: readonly MeasuredIngredient[],
  unit: Unit | null,
  servings: Servings,
  format: RecipeFormat,
): number {
  const sum = parts.reduce((n, i) => {
    const quantity = exactQuantity(enoughOf(i, format).quantity)
    return n + convert({ quantity, unit: i.unit ?? null }, unit)
  }, 0)
  const scaled = scaleQuantity(sum, unit, servings.from, servings.to) ?? sum
  const mixed = parts.some((i) => measureOf(i.unit).size !== measureOf(unit).size)
  // A third of a litre and 50 ml are 383 ml, not 383.333.
  return mixed && isWhole(scaled, unit) ? roundAboveZero(scaled, 0) : round(scaled)
}

// The amounts in units no item has, one per unit: "1 Dose + 2 EL".
function restOf(
  parts: readonly IngredientAmount[],
  servings: Servings,
  format: RecipeFormat,
): string | null {
  const texts = [...groupBy(parts, (i) => i.unit ?? null)].map(([unit, same]) => {
    const amounts = same.flatMap((i) =>
      typeof i.quantity === 'number' ? [enoughOf({ ...i, quantity: i.quantity }, format)] : [],
    )
    if (amounts.length === 0) return null
    return scaledSumText(amounts, unit, servings.from, servings.to, format)
  })
  return joinAmounts(texts) || null
}

// The quantity of an ingredient, the end of a range such as "2–3".
function enoughOf(
  ingredient: Pick<NeedIngredient, 'note'> & { quantity: number },
  format: RecipeFormat,
): AmountPart {
  const { quantity, note } = ingredient
  const range = noteRange(note, quantity, format.recipeSeparator)
  return { quantity: Math.max(quantity, range?.end ?? 0), inRange: range !== null }
}

function joinAmounts(texts: readonly (string | null)[]): string {
  return texts.filter(Boolean).join(AMOUNT_SEPARATOR)
}

function measureOf(unit: Unit | null | undefined): Measure {
  return MEASURES[unit ?? 'piece']
}

// The quantity in another unit of the same kind.
function convert(amount: Amount, to: Unit | null): number {
  return (amount.quantity * measureOf(amount.unit).size) / measureOf(to).size
}

// Both amounts in the unit of the first. In one unit thirds add up as they
// were typed, as in the note: three times 0.667 kg are 2 kg. In two units
// they count as stored: ⅓ l adds 333 ml to an item in ml, not 333.333.
function addAmounts(a: Amount, b: Amount): Amount {
  const isOneUnit = measureOf(a.unit).size === measureOf(b.unit).size
  const sum = isOneUnit
    ? exactQuantity(a.quantity) + exactQuantity(b.quantity)
    : a.quantity + convert(b, a.unit)
  return { quantity: round(sum), unit: a.unit }
}

// The amount if an item can say it, if need be in kg or l; otherwise null.
function withinLimit(amount: Amount): Amount | null {
  if (amount.quantity <= ITEM_QUANTITY_MAX) return amount
  const unit = amount.unit && LARGER_UNIT[amount.unit]
  if (!unit) return null
  const quantity = round(convert(amount, unit))
  return quantity <= ITEM_QUANTITY_MAX ? { quantity, unit } : null
}

function round(quantity: number): number {
  return roundAboveZero(quantity, QUANTITY_DECIMALS)
}

// The values by key, in the order each key came first.
function groupBy<T, K>(values: Iterable<T>, keyOf: (value: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>()
  for (const value of values) {
    const key = keyOf(value)
    const group = groups.get(key)
    if (group) group.push(value)
    else groups.set(key, [value])
  }
  return groups
}
