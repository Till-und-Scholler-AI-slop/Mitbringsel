// The rules of the sheet "Auf die Liste" (#460, A14 of #285): which
// ingredients start selected, what an amount changed by hand does, and what
// goes on the list in the end. What each ingredient does to the list comes
// from recipeMerge.ts.
//
// Pure, and always over all ingredients: a row holds the new total of an
// item, not what is added to it. A row kept from before would write an old
// total over what someone else changed meanwhile. So compute the rows from
// the open items of this moment, also when adding them, and store only the
// choices of the user.

import type { Unit } from '@/types/api'

import { ITEM_QUANTITY_MAX } from './itemForm'
import {
  type AddableRow,
  type MergeItem,
  mergeNeeds,
  type MergeRecipe,
  type MergeRow,
  type MergeText,
  type Need,
} from './recipeMerge'
import { suggestionHistoryKey } from './suggestions'

/** An amount the user set in the sheet instead of the one of the recipe. */
export interface HandAmount {
  /** Above 0, as parseQuantity gives it; anything else does not count. */
  quantity: number
  /**
   * The unit it was entered in. A need above the limit changes from g to kg
   * with the servings, and 500 g must not become 500 kg then.
   */
  unit: Unit | null
  /** The servings it was entered for; it stays when they change. */
  servings: number
}

/** What the user decided in the sheet, by the key of the row. */
export interface SheetChoices {
  /**
   * Only the rows the user selected or deselected; the others follow the
   * preselection. Changing the amount of a row selects it, so set both.
   */
  chosen: ReadonlyMap<string, boolean>
  amounts: ReadonlyMap<string, HandAmount>
}

/** One ingredient in the sheet. */
export interface SheetRow {
  /** The same for every number of servings and every list. */
  key: string
  /** As the recipe says. */
  need: Need
  /** The need with the amount changed by hand, if there is one. */
  wanted: Need
  /** What `wanted` does to the list; null if the list is not known yet. */
  result: MergeRow | null
  chosen: boolean
  /** Why it is not preselected, apart from being on the list already. */
  startsOff: 'optional' | 'staple' | null
  /** The recipe has a quantity, so it can be changed. */
  editable: boolean
  /** The amount is another one than in the recipe. */
  changed: boolean
}

// What one usually has at home, in the languages of the app. Only the whole
// name counts: "Paprika" and "bell pepper" are none.
const STAPLES: ReadonlySet<string> = new Set([
  'salz',
  'meersalz',
  'pfeffer',
  'schwarzer pfeffer',
  'salz und pfeffer',
  'salt',
  'sea salt',
  'pepper',
  'black pepper',
  'salt and pepper',
])

// Grams and millilitres go in steps of 10, from 100 on in steps of 50.
const FINE_UNITS: ReadonlySet<Unit | null> = new Set<Unit | null>(['g', 'ml'])
const FINE_STEP = 10
const COARSE_STEP = 50
const COARSE_FROM = 100

/**
 * The rows of the sheet, one per need in the same order. `openItems` are
 * those of the chosen list right now, in its order, or null as long as the
 * store does not know the list (`knows` in stores/items.ts): an empty array
 * would make everything new and add nothing up.
 */
export function sheetRows(
  needs: readonly Need[],
  openItems: readonly MergeItem[] | null,
  choices: SheetChoices,
  recipe: MergeRecipe,
  text: MergeText,
): SheetRow[] {
  const keys = keysOf(needs)
  const wanted = needs.map((need, i) => withHandAmount(need, choices.amounts.get(keys[i]!)))
  const results = openItems && mergeNeeds(wanted, openItems, recipe, text)
  return needs.map((need, i) => {
    const row = {
      key: keys[i]!,
      need,
      wanted: wanted[i]!,
      result: results?.[i] ?? null,
      startsOff: startsOff(need),
      editable: isEditable(need),
      changed: wanted[i]!.quantity !== need.quantity || wanted[i]!.unit !== need.unit,
    }
    return { ...row, chosen: isChosen(row, choices) }
  })
}

/** What goes on the list, for addBatch in stores/items.ts. Never keep it. */
export function chosenRows(rows: readonly SheetRow[]): AddableRow[] {
  return rows.flatMap(({ chosen, result }) =>
    chosen && result && result.kind !== 'tooLarge' ? [result] : [],
  )
}

/**
 * The selection after a tap on "Alle": nothing if anything was selected,
 * otherwise everything. A row that is too large stays off (sheetRows) until
 * its amount fits.
 */
export function toggleAll(rows: readonly SheetRow[]): Map<string, boolean> {
  const chosen = !rows.some((row) => row.chosen)
  return new Map(rows.map((row) => [row.key, chosen]))
}

/**
 * The amount after a tap on − or +: the next multiple of the step, so 120 g
 * go to 100 or 150. Minus stops at the last step above 0, as leaving an
 * ingredient out means deselecting it; plus stops at the limit of an item.
 */
export function stepAmount(quantity: number, unit: Unit | null, direction: -1 | 1): number {
  const step = stepFor(quantity, unit)
  if (direction === 1) {
    const next = (Math.floor(quantity / step) + 1) * step
    return Math.max(quantity, Math.min(next, ITEM_QUANTITY_MAX))
  }
  const next = Math.max((Math.ceil(quantity / step) - 1) * step, step)
  // Below the first step already (5 g): minus must not raise it.
  return Math.min(quantity, next, ITEM_QUANTITY_MAX)
}

function stepFor(quantity: number, unit: Unit | null): number {
  if (!FINE_UNITS.has(unit)) return 1
  return quantity < COARSE_FROM ? FINE_STEP : COARSE_STEP
}

// The name of each need and its position among those of the same name:
// "Zwiebeln" in pieces and in grams are two needs. needsOf groups them by the
// kind of unit, whatever the servings are, so the keys stay the same.
function keysOf(needs: readonly Need[]): string[] {
  const counts = new Map<string, number>()
  return needs.map((need) => {
    const name = suggestionHistoryKey(need.name)
    const position = counts.get(name) ?? 0
    counts.set(name, position + 1)
    return `${position}:${name}`
  })
}

// By the recipe and not by the amount in the field. "2 Dosen" have no
// quantity an item can say: a 3 typed there would become 3 pieces.
function isEditable(need: Need): boolean {
  return need.quantity !== null
}

function withHandAmount(need: Need, hand: HandAmount | undefined): Need {
  // The server refuses the whole batch for a quantity of 0.
  if (!hand || !isEditable(need) || !(hand.quantity > 0)) return need
  return { ...need, quantity: hand.quantity, unit: hand.unit }
}

function startsOff(need: Need): SheetRow['startsOff'] {
  if (need.optional) return 'optional'
  const isStaple = need.onlyPinches || STAPLES.has(suggestionHistoryKey(need.name))
  return isStaple ? 'staple' : null
}

function isChosen(row: Omit<SheetRow, 'chosen'>, choices: SheetChoices): boolean {
  if (row.result?.kind === 'tooLarge') return false
  return (
    choices.chosen.get(row.key) ??
    (row.changed || (row.startsOff === null && row.result?.kind !== 'covered'))
  )
}
