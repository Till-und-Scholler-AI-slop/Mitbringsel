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
const WHITESPACE_RE = /\s/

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
  /**
   * The part of `suggestion.name` that decided the ranking, as UTF-16
   * indices (end exclusive). Absent if it cannot be mapped back safely.
   */
  match?: MatchRange
}

/** A range in the original text: UTF-16 indices, `end` exclusive. */
export interface MatchRange {
  start: number
  end: number
}

/** Normalized text with, per normalized UTF-16 unit, its range in the original. */
export interface NormalizedWithMap {
  text: string
  starts: number[]
  ends: number[]
}

/** A name split around its highlighted match. */
export interface HighlightParts {
  before: string
  hit: string
  after: string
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

/**
 * Normalizes one non-whitespace code point exactly like `normalizeForSearch`
 * does inside a string. Context-dependent case mappings (Greek final sigma)
 * can differ; callers compare the joined result with `normalizeForSearch`.
 */
function normalizeCodePoint(codePoint: string, locale: string): string {
  return codePoint
    .toLocaleLowerCase(locale)
    .replace(/ß/g, 'ss')
    .normalize('NFD')
    .replace(COMBINING_MARKS_RE, '')
}

/**
 * Like `normalizeForSearch`, but also records for every normalized UTF-16
 * unit the range of the original code point it came from. Used to map a
 * match in the normalized name back onto the name the user sees.
 */
export function normalizeWithMap(text: string, locale = 'de'): NormalizedWithMap {
  let out = ''
  const starts: number[] = []
  const ends: number[] = []
  // A whitespace run becomes one space, emitted only once a later
  // non-whitespace code point follows (trims leading and trailing runs).
  let pendingSpace: MatchRange | null = null
  let offset = 0

  for (const codePoint of text) {
    const start = offset
    const end = offset + codePoint.length
    offset = end

    if (WHITESPACE_RE.test(codePoint)) {
      if (out !== '' && pendingSpace === null) {
        pendingSpace = { start, end }
      }
      continue
    }
    if (pendingSpace !== null) {
      out += ' '
      starts.push(pendingSpace.start)
      ends.push(pendingSpace.end)
      pendingSpace = null
    }
    const normalized = normalizeCodePoint(codePoint, locale)
    for (let i = 0; i < normalized.length; i++) {
      starts.push(start)
      ends.push(end)
    }
    out += normalized
  }

  return { text: out, starts, ends }
}

/**
 * Maps a match at `normalizedIndex` (length `normalizedLength`) in
 * `normalizeForSearch(name)` back onto `name`. Following code points that
 * normalize to nothing (combining marks of decomposed input) are included;
 * a partly matched `ß` is included whole. Returns `undefined` if the
 * per-code-point normalization does not reproduce `normalizedName`
 * (`normalizeForSearch(name)`, passed in when the caller has it cached).
 */
export function matchRange(
  name: string,
  normalizedIndex: number,
  normalizedLength: number,
  locale = 'de',
  normalizedName = normalizeForSearch(name, locale),
): MatchRange | undefined {
  const map = normalizeWithMap(name, locale)
  if (map.text !== normalizedName) {
    return undefined
  }
  const last = normalizedIndex + normalizedLength - 1
  if (normalizedIndex < 0 || normalizedLength <= 0 || last >= map.text.length) {
    return undefined
  }
  const start = map.starts[normalizedIndex]!
  let end = map.ends[last]!

  // Extend over code points that emit nothing, e.g. U+0308 after "a".
  for (const codePoint of name.slice(end)) {
    if (WHITESPACE_RE.test(codePoint) || normalizeCodePoint(codePoint, locale) !== '') {
      break
    }
    end += codePoint.length
  }
  return { start, end }
}

/** Splits `name` around `match`, or returns null if there is nothing to highlight. */
export function splitHighlight(name: string, match?: MatchRange): HighlightParts | null {
  if (!match || match.start < 0 || match.end > name.length || match.start >= match.end) {
    return null
  }
  return {
    before: name.slice(0, match.start),
    hit: name.slice(match.start, match.end),
    after: name.slice(match.end),
  }
}

interface MatchResult {
  tier: MatchTier
  /** Index in the normalized name of the occurrence that decided the tier. */
  index: number
}

function classifyMatch(normalizedName: string, normalizedQuery: string): MatchResult | null {
  if (normalizedName.startsWith(normalizedQuery)) {
    return { tier: MatchTier.Prefix, index: 0 }
  }
  const first = normalizedName.indexOf(normalizedQuery)
  if (first === -1) {
    return null
  }
  let idx = first
  while (idx !== -1) {
    const prev = normalizedName[idx - 1]
    if (prev !== undefined && !WORD_CHAR_RE.test(prev)) {
      return { tier: MatchTier.WordStart, index: idx }
    }
    idx = normalizedName.indexOf(normalizedQuery, idx + 1)
  }
  return { tier: MatchTier.Substring, index: first }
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
    matchIndex: number
    score: number
    lastUsedMs: number
  }

  const candidates: Candidate[] = []
  for (const suggestion of suggestions) {
    const normalizedName = cachedNormalizedName(suggestion, locale)
    const matched = classifyMatch(normalizedName, normalizedQuery)
    if (matched === null) {
      continue
    }
    const lastUsedMs = Date.parse(suggestion.lastUsedAt)
    candidates.push({
      suggestion,
      onList: openKeys.has(suggestionHistoryKey(suggestion.name)),
      tier: matched.tier,
      matchIndex: matched.index,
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

  // Map the match back onto the original name only for the shown results.
  return candidates.slice(0, limit).map(({ suggestion, onList, matchIndex }) => {
    const match = matchRange(
      suggestion.name,
      matchIndex,
      normalizedQuery.length,
      locale,
      cachedNormalizedName(suggestion, locale),
    )
    return match ? { suggestion, onList, match } : { suggestion, onList }
  })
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
