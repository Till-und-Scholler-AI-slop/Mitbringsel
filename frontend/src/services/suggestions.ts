import { parseQuickAdd, type DecimalSeparator } from '@/services/quickAdd'
import type { ItemSuggestion, Unit } from '@/types/api'

/** Minimum query length (after normalization) before showing suggestions. */
export const MIN_SUGGESTION_QUERY_LENGTH = 1

/** Maximum number of suggestions shown in autocomplete dropdowns. */
export const MAX_SUGGESTIONS_SHOWN = 5

/** Recency decay half-life in days for ranking suggestions within a match tier. */
export const RECENCY_DECAY_DAYS = 60

const MS_PER_DAY = 86_400_000
const COMBINING_MARKS_RE = /[\u0300-\u036f]/g
const WORD_CHAR_RE = /[\p{L}\p{N}]/u

/** Match priority tier (lower is better). */
const enum MatchTier {
  Prefix = 0,
  WordStart = 1,
  Substring = 2,
}

export interface RankedSuggestion {
  suggestion: ItemSuggestion
  /** True if an open item with the same normalized name is already on the active list. */
  onList: boolean
}

export interface MatchSuggestionsOptions {
  /** BCP 47 locale for case folding and alphabetical tie-breaking (default: 'de'). */
  locale?: string
  /** Names of currently open items on the active list, used to mark and demote duplicates. */
  openItemNames?: Iterable<string>
  /** Maximum number of results to return (default: MAX_SUGGESTIONS_SHOWN). */
  limit?: number
  /** Reference timestamp in ms for recency decay (default: Date.now()). */
  now?: number
}

export interface QuickAddSuggestionQuery {
  /** The item name fragment to match suggestions against (empty if nothing to search). */
  query: string
  /** Quantity typed by the user, if recognized and not kept as a plain name. */
  typedQuantity?: number
  /** Unit typed by the user, if recognized and not kept as a plain name. */
  typedUnit?: Unit
}

export interface ResolvedQuickAddSelection {
  name: string
  quantity: number | null
  unit: Unit | null
}

/**
 * Canonical identity key of a suggestion name, mirroring PostgreSQL's
 * `item_history_key(name)`: trim, collapse whitespace, NFC, lowercase.
 * Keeps diacritics distinct so optimistic updates match backend keys.
 *
 * Limitation: JS `toLowerCase()` uses full Unicode case mapping while
 * PostgreSQL's `lower(... COLLATE pg_c_utf8)` uses simple mapping, and
 * `\s`/`trim()` may differ on exotic whitespace (e.g. NBSP, U+FEFF). This
 * matches for German and standard Latin (`ß`, `ẞ`, umlauts); rare scripts
 * (e.g. Turkish `İ`, Greek final `Σ`) may briefly show duplicates until the
 * next server refresh.
 */
export function suggestionHistoryKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').normalize('NFC').toLowerCase()
}

/**
 * Fault-tolerant search normalization: collapses whitespace, folds case for
 * `locale`, maps `ß` to `ss`, and strips combining diacritical marks (NFD).
 */
export function normalizeForSearch(text: string, locale = 'de'): string {
  return text
    .trim()
    .replace(/\s+/g, ' ')
    .toLocaleLowerCase(locale)
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(COMBINING_MARKS_RE, '')
}

// Cache normalized suggestion names per immutable ItemSuggestion object and
// locale so repeated keystrokes do not re-normalize up to 500 names each time.
const normalizedNameCache = new WeakMap<ItemSuggestion, Map<string, string>>()

function cachedNormalizedName(suggestion: ItemSuggestion, locale: string): string {
  let byLocale = normalizedNameCache.get(suggestion)
  const cached = byLocale?.get(locale)
  if (cached !== undefined) {
    return cached
  }
  const normalized = normalizeForSearch(suggestion.name, locale)
  if (!byLocale) {
    byLocale = new Map()
    normalizedNameCache.set(suggestion, byLocale)
  }
  byLocale.set(locale, normalized)
  return normalized
}

/**
 * Computes the ranking score within a match tier:
 * `useCount / (1 + daysSinceLastUse / RECENCY_DECAY_DAYS)`.
 */
export function suggestionScore(
  suggestion: Pick<ItemSuggestion, 'useCount' | 'lastUsedAt'>,
  now = Date.now(),
): number {
  const lastUsedMs = Date.parse(suggestion.lastUsedAt)
  const daysSinceLastUse = Number.isFinite(lastUsedMs)
    ? Math.max(0, (now - lastUsedMs) / MS_PER_DAY)
    : 0
  return suggestion.useCount / (1 + daysSinceLastUse / RECENCY_DECAY_DAYS)
}

function classifyMatch(normalizedName: string, normalizedQuery: string): MatchTier | null {
  if (normalizedName.startsWith(normalizedQuery)) {
    return MatchTier.Prefix
  }
  let idx = normalizedName.indexOf(normalizedQuery)
  if (idx === -1) {
    return null
  }
  while (idx !== -1) {
    const prev = normalizedName[idx - 1]
    if (prev !== undefined && !WORD_CHAR_RE.test(prev)) {
      return MatchTier.WordStart
    }
    idx = normalizedName.indexOf(normalizedQuery, idx + 1)
  }
  return MatchTier.Substring
}

/**
 * Matches and ranks household item suggestions for a user query.
 *
 * Ordering:
 * 1. Items not yet open on the active list before items already on the list.
 * 2. Match tier: name prefix -> word start -> substring (German compounds).
 * 3. Score descending (frequency decayed by recency).
 * 4. `lastUsedAt` descending.
 * 5. `name.localeCompare` ascending.
 */
export function matchSuggestions(
  suggestions: readonly ItemSuggestion[],
  query: string,
  options: MatchSuggestionsOptions = {},
): RankedSuggestion[] {
  const locale = options.locale ?? 'de'
  const limit = options.limit ?? MAX_SUGGESTIONS_SHOWN
  const now = options.now ?? Date.now()

  if (limit <= 0) {
    return []
  }

  const normalizedQuery = normalizeForSearch(query, locale)
  if (normalizedQuery.length < MIN_SUGGESTION_QUERY_LENGTH) {
    return []
  }

  const openKeys = new Set<string>()
  if (options.openItemNames) {
    for (const name of options.openItemNames) {
      const key = suggestionHistoryKey(name)
      if (key !== '') {
        openKeys.add(key)
      }
    }
  }

  interface Candidate {
    suggestion: ItemSuggestion
    onList: boolean
    tier: MatchTier
    score: number
    lastUsedMs: number
  }

  const candidates: Candidate[] = []
  for (const suggestion of suggestions) {
    const normalizedName = cachedNormalizedName(suggestion, locale)
    const tier = classifyMatch(normalizedName, normalizedQuery)
    if (tier === null) {
      continue
    }
    const lastUsedMs = Date.parse(suggestion.lastUsedAt)
    candidates.push({
      suggestion,
      onList: openKeys.has(suggestionHistoryKey(suggestion.name)),
      tier,
      score: suggestionScore(suggestion, now),
      lastUsedMs: Number.isFinite(lastUsedMs) ? lastUsedMs : 0,
    })
  }

  candidates.sort((a, b) => {
    if (a.onList !== b.onList) {
      return a.onList ? 1 : -1
    }
    if (a.tier !== b.tier) {
      return a.tier - b.tier
    }
    if (a.score !== b.score) {
      return b.score - a.score
    }
    if (a.lastUsedMs !== b.lastUsedMs) {
      return b.lastUsedMs - a.lastUsedMs
    }
    return a.suggestion.name.localeCompare(b.suggestion.name, locale)
  })

  return candidates.slice(0, limit).map(({ suggestion, onList }) => ({ suggestion, onList }))
}

/**
 * Derives the suggestion search query and any user-typed quantity/unit from
 * the raw QuickAddBar input. When `keptAsName` is true, the whole trimmed
 * input is searched as a plain name and no typed quantity/unit is extracted.
 */
export function deriveQuickAddQuery(
  input: string,
  decimalSeparator: DecimalSeparator = ',',
  keptAsName = false,
): QuickAddSuggestionQuery {
  const trimmed = input.trim()
  if (trimmed === '') {
    return { query: '' }
  }
  if (keptAsName) {
    return { query: trimmed }
  }
  const parsed = parseQuickAdd(trimmed, decimalSeparator)
  if (parsed.quantity === undefined) {
    return { query: parsed.name }
  }
  return parsed.unit !== undefined
    ? { query: parsed.name, typedQuantity: parsed.quantity, typedUnit: parsed.unit }
    : { query: parsed.name, typedQuantity: parsed.quantity }
}

/**
 * Combines a chosen suggestion with any user-typed quantity/unit from
 * QuickAddBar: user-typed values always win; otherwise the suggestion's
 * remembered quantity/unit are used (clearing unit if quantity is null).
 */
export function resolveQuickAddSelection(
  suggestion: Pick<ItemSuggestion, 'name' | 'quantity' | 'unit'>,
  query: Pick<QuickAddSuggestionQuery, 'typedQuantity' | 'typedUnit'>,
): ResolvedQuickAddSelection {
  if (query.typedQuantity !== undefined) {
    return {
      name: suggestion.name,
      quantity: query.typedQuantity,
      unit: query.typedUnit ?? null,
    }
  }
  return {
    name: suggestion.name,
    quantity: suggestion.quantity,
    unit: suggestion.quantity !== null ? suggestion.unit : null,
  }
}
