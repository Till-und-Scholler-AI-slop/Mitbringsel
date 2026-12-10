import { ITEM_QUANTITY_MAX, QUANTITY_DECIMALS } from '@/services/itemForm'
import type { Unit } from '@/types/api'

export type DecimalSeparator = '.' | ','

export interface ParsedQuickAdd {
  name: string
  quantity?: number
  unit?: Unit
}

// Lookup map for recognized unit tokens (NFC-normalized, lowercased).
// A Map avoids matching Object.prototype keys like "constructor".
const UNIT_ALIASES = new Map<string, Unit>([
  // piece
  ['stück', 'piece'],
  ['stueck', 'piece'],
  ['stk', 'piece'],
  ['stk.', 'piece'],
  ['st', 'piece'],
  ['st.', 'piece'],
  ['piece', 'piece'],
  ['pieces', 'piece'],
  ['pc', 'piece'],
  ['pcs', 'piece'],
  ['pcs.', 'piece'],
  // g
  ['g', 'g'],
  ['gramm', 'g'],
  ['gram', 'g'],
  ['grams', 'g'],
  // kg
  ['kg', 'kg'],
  ['kilo', 'kg'],
  ['kilogramm', 'kg'],
  ['kilogram', 'kg'],
  ['kilograms', 'kg'],
  // ml
  ['ml', 'ml'],
  ['milliliter', 'ml'],
  ['milliliters', 'ml'],
  ['millilitre', 'ml'],
  ['millilitres', 'ml'],
  // l
  ['l', 'l'],
  ['liter', 'l'],
  ['liters', 'l'],
  ['litre', 'l'],
  ['litres', 'l'],
  // pack
  ['packung', 'pack'],
  ['packungen', 'pack'],
  ['pck', 'pack'],
  ['pck.', 'pack'],
  ['pckg', 'pack'],
  ['pckg.', 'pack'],
  ['pack', 'pack'],
  ['packs', 'pack'],
  ['pkg', 'pack'],
  ['pkg.', 'pack'],
])

const MULTIPLIER_TOKENS = new Set(['x', '×'])

// Leading positive decimal number using either ',' or '.' (built dynamically per separator),
// followed by mandatory whitespace and a non-empty remainder.
const NUMBER_PATTERN: Record<DecimalSeparator, RegExp> = {
  ',': /^(\d+(?:,\d+)?|,\d+)\s+(.+)$/,
  '.': /^(\d+(?:\.\d+)?|\.\d+)\s+(.+)$/,
}

function normalizeToken(token: string): string {
  return token.normalize('NFC').toLowerCase()
}

/** Returns the decimal separator of a BCP 47 / vue-i18n locale (',' or '.'). */
export function decimalSeparatorFor(locale: string): DecimalSeparator {
  const part = new Intl.NumberFormat(locale).formatToParts(1.1).find((p) => p.type === 'decimal')
  return part?.value === ',' ? ',' : '.'
}

function parseLeadingQuantity(raw: string, decimalSeparator: DecimalSeparator): number | null {
  const normalized = decimalSeparator === ',' ? raw.replace(',', '.') : raw
  const dotIndex = normalized.indexOf('.')
  if (dotIndex !== -1 && normalized.length - dotIndex - 1 > QUANTITY_DECIMALS) {
    return null
  }
  const value = Number(normalized)
  if (!Number.isFinite(value) || value <= 0 || value > ITEM_QUANTITY_MAX) {
    return null
  }
  return value
}

/**
 * Extracts an optional leading quantity and unit from a quick-add input string.
 * Requires whitespace after the number ("7Up" stays a plain name), respects
 * the locale's decimal separator, and falls back to `{ name: trimmed }` if the
 * quantity is out of range or no item name remains.
 */
export function parseQuickAdd(
  input: string,
  decimalSeparator: DecimalSeparator = ',',
): ParsedQuickAdd {
  const trimmed = input.trim()
  if (trimmed === '') return { name: '' }

  const match = NUMBER_PATTERN[decimalSeparator].exec(trimmed)
  if (!match) return { name: trimmed }

  const rawNumber = match[1]!
  const rest = match[2]!.trim()
  const quantity = parseLeadingQuantity(rawNumber, decimalSeparator)
  if (quantity === null) return { name: trimmed }

  const tokenMatch = /^(\S+)\s+(.+)$/.exec(rest)
  if (!tokenMatch) {
    // While typing "500 g" or "2 x" before the item name, keep as plain text
    // so we never split off a unit with an empty name.
    const normalizedRest = normalizeToken(rest)
    if (UNIT_ALIASES.has(normalizedRest) || MULTIPLIER_TOKENS.has(normalizedRest)) {
      return { name: trimmed }
    }
    return { name: rest, quantity }
  }

  const firstToken = normalizeToken(tokenMatch[1]!)
  const afterToken = tokenMatch[2]!.trim()

  const unit = UNIT_ALIASES.get(firstToken)
  if (unit) {
    return { name: afterToken, quantity, unit }
  }

  if (MULTIPLIER_TOKENS.has(firstToken)) {
    return { name: afterToken, quantity }
  }

  return { name: rest, quantity }
}
