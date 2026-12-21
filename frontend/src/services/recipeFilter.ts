// The filter of the recipe collection (#285, PLAN "Rezepte-Bereich",
// "Regeln (testbar)"): the filter value, which entries pass it, the active
// chips, the suggestions when nothing passes, and the filter in the URL
// query. Pure functions: no Vue, no i18n. Chips and suggestions are values
// (group key and value, minutes, term); the components translate them.
//
// The classification groups and their values are those of the editor
// (CLASSIFY_GROUPS); the filter has no list of its own. A view is meant to
// call it like this:
//
//   const filter = computed(() => filterFromQuery(route.query))
//   const matches = computed(() => matcherFor(filter.value))
//   const results = computed(() =>
//     searchEntries(sorted.value, q).filter((r) => matches.value(r.entry)),
//   )
//   const chips = computed(() => activeChips(filter.value))
//   // On a change: the route's query without FILTER_QUERY_KEYS, plus
//   // filterToQuery(next), with router.replace.

import { fold, type CollectionEntry } from './recipeCollection'
import { CLASSIFY_GROUPS, type ClassifyGroup, type ClassifyKey } from './recipeClassify'
import { trimSpace } from './recipeContent'

/** The steps of the time filter, "up to n minutes". */
export const TIME_STEPS = [20, 30, 45, 60] as const
export type TimeStep = (typeof TIME_STEPS)[number]

/** At most this many ingredient terms, in both lists together. */
export const INGREDIENT_TERMS_MAX = 10
/** At most this many characters per ingredient term, after trimming. */
export const INGREDIENT_TERM_MAX_LENGTH = 50
/** At most this many suggestions when nothing passes the filter. */
export const FILTER_SUGGESTIONS_MAX = 2

/** A value of the classification group `K`, e.g. 'vegan' of 'diets'. */
export type FilterValue<K extends ClassifyKey> = Extract<
  ClassifyGroup,
  { key: K }
>['values'][number]

/**
 * What the filter asks for. In every classification group any number of
 * values can be chosen, in the order of the group; empty means "any".
 * Read-only all the way down: a changed filter is a new value (from
 * toggleFilterValue, addIngredientTerm, withoutChip), never one changed in
 * place.
 */
export type RecipeFilter = { readonly [K in ClassifyKey]: readonly FilterValue<K>[] } & {
  /** Up to this many minutes; null for any time. */
  readonly time: TimeStep | null
  /** Terms that must be in an ingredient name ("Muss rein"). */
  readonly include: readonly string[]
  /** Terms that must not be in any ingredient name ("Darf nicht rein"). */
  readonly exclude: readonly string[]
}

export type IngredientList = 'include' | 'exclude'

/** The filter that lets every recipe through. */
export function emptyFilter(): RecipeFilter {
  return {
    diets: [],
    course: [],
    difficulty: [],
    seasons: [],
    cuisine: [],
    time: null,
    include: [],
    exclude: [],
  }
}

function groupValues(key: ClassifyKey): readonly string[] {
  return CLASSIFY_GROUPS.find((g) => g.key === key)!.values
}

// The chosen values of a group, as plain strings.
function chosen(filter: RecipeFilter, key: ClassifyKey): readonly string[] {
  return filter[key]
}

// `filter` with `values` chosen in `key`, in the order of the group.
function withValues(
  filter: RecipeFilter,
  key: ClassifyKey,
  values: readonly string[],
): RecipeFilter {
  const ordered = groupValues(key).filter((v) => values.includes(v))
  return { ...filter, [key]: ordered }
}

/**
 * Chooses `value` in the group `key`, or takes it back if it is chosen.
 * Unlike in the editor, "vegan" does not choose "vegetarian": the filter
 * asks for what is chosen. Returns a new filter.
 */
export function toggleFilterValue<K extends ClassifyKey>(
  filter: RecipeFilter,
  key: K,
  value: FilterValue<K>,
): RecipeFilter {
  const current = chosen(filter, key)
  const next = current.includes(value) ? current.filter((v) => v !== value) : [...current, value]
  return withValues(filter, key, next)
}

const otherList: Record<IngredientList, IngredientList> = { include: 'exclude', exclude: 'include' }

/** Whether `list` holds `term` already, compared as addIngredientTerm does. */
export function hasIngredientTerm(
  filter: RecipeFilter,
  list: IngredientList,
  term: string,
): boolean {
  const key = fold(trimSpace(term))
  return key !== '' && filter[list].some((t) => fold(t) === key)
}

/**
 * Adds `term` (trimmed) to `list`. A term lives in only one list: if the
 * other one has it (folded, so "Käse" is "kase"), it moves. Returns the
 * filter itself, unchanged, for a blank term, one longer than
 * INGREDIENT_TERM_MAX_LENGTH, one the list has already, or a new term when
 * both lists hold INGREDIENT_TERMS_MAX together.
 */
export function addIngredientTerm(
  filter: RecipeFilter,
  list: IngredientList,
  term: string,
): RecipeFilter {
  const trimmed = trimSpace(term)
  const key = fold(trimmed)
  if (key === '' || trimmed.length > INGREDIENT_TERM_MAX_LENGTH) return filter
  if (hasIngredientTerm(filter, list, trimmed)) return filter
  const other = otherList[list]
  const rest = filter[other].filter((t) => fold(t) !== key)
  const moves = rest.length < filter[other].length
  if (!moves && filter.include.length + filter.exclude.length >= INGREDIENT_TERMS_MAX) return filter
  return { ...filter, [other]: rest, [list]: [...filter[list], trimmed] }
}

// ---- Matching ----

// Letters and digits; a term matches where the character before is neither.
const WORD_CHAR = /[\p{L}\p{N}]/u

// Whether the folded `term` starts a word somewhere in the folded `name`.
function startsWord(name: string, term: string): boolean {
  for (let at = name.indexOf(term); at >= 0; at = name.indexOf(term, at + 1)) {
    if (at === 0 || !WORD_CHAR.test(name[at - 1]!)) return true
  }
  return false
}

// Whether a recipe with these values in a group passes the group's filter.
function passesGroup(key: ClassifyKey, wanted: readonly string[], has: readonly string[]): boolean {
  if (wanted.length === 0) return true
  // Diets: every chosen one. A recipe without a season is for all year.
  if (key === 'diets') return wanted.every((v) => has.includes(v))
  if (key === 'seasons' && has.length === 0) return true
  // Else one of the chosen is enough; without a value, the recipe drops out.
  return wanted.some((v) => has.includes(v))
}

function valuesOf(entry: CollectionEntry, key: ClassifyKey): readonly string[] {
  const field = entry[key]
  if (Array.isArray(field)) return field
  return field ? [field] : []
}

/** Whether an entry passes a filter; see matcherFor. */
export type FilterMatcher = (entry: CollectionEntry) => boolean

/**
 * The test of `filter` for one entry after another: the terms are folded
 * once, when the matcher is built, not per entry. Build it once per filter
 * and run it over the list; the matcher keeps the filter as it was then.
 *
 * An entry passes when it passes every group ("and" between them). Diets: every
 * chosen one; course, difficulty, cuisine: one of the chosen, a recipe
 * without one drops out; seasons: one of the chosen, a recipe without a
 * season always passes; time: a duration up to the step, a recipe without
 * one drops out. Ingredients: every "must be in" term and no "must not be
 * in" term starts a word in an ingredient name, folded ("Ei" matches
 * "Eier" and "Eigelb", not "Reis").
 */
export function matcherFor(filter: RecipeFilter): FilterMatcher {
  const groups = CLASSIFY_GROUPS.map(({ key }) => ({ key, wanted: [...chosen(filter, key)] }))
  const time = filter.time
  const include = filter.include.map(fold).filter((t) => t !== '')
  const exclude = filter.exclude.map(fold).filter((t) => t !== '')
  return (entry) => {
    for (const { key, wanted } of groups) {
      if (!passesGroup(key, wanted, valuesOf(entry, key))) return false
    }
    if (time !== null && (entry.durationMinutes ?? Infinity) > time) return false
    const names = entry.folded.ingredients
    const inNames = (term: string) => names.some((name) => startsWord(name, term))
    return include.every(inNames) && !exclude.some(inNames)
  }
}

// ---- Chips and suggestions ----

/** One active filter, as a chip. */
export type FilterChip =
  | { kind: 'classification'; key: ClassifyKey; value: string }
  | { kind: 'time'; minutes: TimeStep }
  | { kind: IngredientList; term: string }

/** A group of the filter sheet: a classification group or the time. */
export type FilterGroupKey = ClassifyKey | 'time'

/**
 * The groups in the order of the filter sheet (board
 * "rezepte-bereich3-filter-sheet"): the time comes after the course, the
 * rest in the order of the editor. The ingredients follow them.
 */
export const FILTER_GROUPS: readonly FilterGroupKey[] = [
  'diets',
  'course',
  'time',
  'difficulty',
  'seasons',
  'cuisine',
]

/**
 * The active filters in the fixed order of the sheet (FILTER_GROUPS), then
 * "must be in" and "must not be in". Their number is the number on the
 * filter button.
 */
export function activeChips(filter: RecipeFilter): FilterChip[] {
  const chips: FilterChip[] = FILTER_GROUPS.flatMap((key): FilterChip[] => {
    if (key === 'time') return filter.time === null ? [] : [{ kind: 'time', minutes: filter.time }]
    return chosen(filter, key).map((value) => ({ kind: 'classification', key, value }))
  })
  for (const term of filter.include) chips.push({ kind: 'include', term })
  for (const term of filter.exclude) chips.push({ kind: 'exclude', term })
  return chips
}

/** The time `step` chosen, or taken back if it is chosen. Returns a new filter. */
export function toggleFilterTime(filter: RecipeFilter, step: TimeStep): RecipeFilter {
  return { ...filter, time: filter.time === step ? null : step }
}

/**
 * The query of `filter` as one string, the same for equal filters: to tell
 * whether two filters are the same, e.g. the address and its echo.
 */
export function filterKey(filter: RecipeFilter): string {
  return new URLSearchParams(
    Object.entries(filterToQuery(filter)).flatMap(([key, value]) =>
      (Array.isArray(value) ? value : [value]).map((v) => [key, v]),
    ),
  ).toString()
}

/** `filter` without the filter of `chip`. */
export function withoutChip(filter: RecipeFilter, chip: FilterChip): RecipeFilter {
  switch (chip.kind) {
    case 'classification':
      return withValues(
        filter,
        chip.key,
        chosen(filter, chip.key).filter((v) => v !== chip.value),
      )
    case 'time':
      return { ...filter, time: null }
    default:
      return { ...filter, [chip.kind]: filter[chip.kind].filter((t) => t !== chip.term) }
  }
}

export interface FilterSuggestion {
  /** The filter to drop ("Ohne Filter „Vegan“"). */
  chip: FilterChip
  /** How many entries pass without it. */
  count: number
}

/**
 * When nothing passes: the active filters whose removal alone brings hits,
 * at most FILTER_SUGGESTIONS_MAX, most hits first, a tie in chip order.
 * `entries` are those of the area that match the search.
 */
export function filterSuggestions(
  entries: readonly CollectionEntry[],
  filter: RecipeFilter,
): FilterSuggestion[] {
  return activeChips(filter)
    .map((chip) => {
      const without = withoutChip(filter, chip)
      return { chip, count: entries.filter(matcherFor(without)).length }
    })
    .filter((s) => s.count > 0)
    .sort((a, b) => b.count - a.count) // stable: a tie keeps chip order
    .slice(0, FILTER_SUGGESTIONS_MAX)
}

// ---- URL query ----

// The query key of each classification group (singular, as in the plan's
// example `diet=vegan,glutenFree`).
const GROUP_PARAM: Record<ClassifyKey, string> = {
  diets: 'diet',
  course: 'course',
  difficulty: 'difficulty',
  seasons: 'season',
  cuisine: 'cuisine',
}
const TIME_PARAM = 'time'
const TERM_PARAM: Record<IngredientList, string> = { include: 'incl', exclude: 'excl' }
// Values of a group are joined by commas; terms may hold a comma, so each
// term is a key of its own (`incl=a&incl=b`).
const VALUE_SEPARATOR = ','

/** The query keys the filter uses, to replace them in a route's query. */
export const FILTER_QUERY_KEYS: readonly string[] = [
  ...CLASSIFY_GROUPS.map((g) => GROUP_PARAM[g.key]),
  TIME_PARAM,
  TERM_PARAM.include,
  TERM_PARAM.exclude,
]

/** A route query as vue-router gives it (LocationQuery) or takes it. */
export type FilterQuery = Record<string, string | null | (string | null)[] | undefined>

/**
 * The filter as query values, only for what is chosen: groups as one
 * comma-separated value, the time as a number, terms one value per term
 * (a single term as a string, as the router reads it back).
 */
export function filterToQuery(filter: RecipeFilter): Record<string, string | string[]> {
  const query: Record<string, string | string[]> = {}
  for (const { key } of CLASSIFY_GROUPS) {
    const values = chosen(filter, key)
    if (values.length > 0) query[GROUP_PARAM[key]] = values.join(VALUE_SEPARATOR)
  }
  if (filter.time !== null) query[TIME_PARAM] = String(filter.time)
  for (const list of ['include', 'exclude'] as const) {
    const terms = filter[list]
    if (terms.length > 0) query[TERM_PARAM[list]] = terms.length === 1 ? terms[0]! : [...terms]
  }
  return query
}

function valuesIn(query: FilterQuery, param: string): string[] {
  const value = query[param]
  const list = Array.isArray(value) ? value : [value]
  return list.filter((v): v is string => typeof v === 'string')
}

/**
 * The filter in `query`; other keys are ignored. Unknown values, a time
 * not on the steps and terms that addIngredientTerm refuses drop silently;
 * a term in both lists stays in "must not be in". What filterToQuery
 * wrote reads back the same.
 */
export function filterFromQuery(query: FilterQuery): RecipeFilter {
  let filter = emptyFilter()
  for (const { key } of CLASSIFY_GROUPS) {
    const values = valuesIn(query, GROUP_PARAM[key]).flatMap((v) => v.split(VALUE_SEPARATOR))
    filter = withValues(filter, key, values)
  }
  // Exactly as written ("45"), not " 45" or "45.0".
  const times = valuesIn(query, TIME_PARAM)
  filter = { ...filter, time: TIME_STEPS.find((step) => times.includes(String(step))) ?? null }
  for (const list of ['include', 'exclude'] as const) {
    for (const term of valuesIn(query, TERM_PARAM[list])) {
      filter = addIngredientTerm(filter, list, term)
    }
  }
  return filter
}
