// The recipe collection as tiles (#285, PLAN "Rezepte-Bereich"): the
// entries of the three areas, built from the own recipes and drafts of the
// recipes store, the summaries of the collection (GET /me/recipes) and the
// copies of saved recipes on this device; search in titles and ingredient
// names with the part to highlight; the sorts. Pure functions: no Vue, no
// i18n. They return keys and values, the components translate them.
//
// A view is meant to call them like this:
//
//   const areas = computed(() =>
//     collectionAreas({
//       mine: store.mine,
//       collection: store.collection,
//       savedCopies: offline ? store.savedOnDevice : null,
//       draftChanges,
//     }),
//   )
//   const sorted = computed(() => sortEntries(areas.value[area], sort, locale))
//   const matches = computed(() => matcherFor(filter))
//   const results = computed(() =>
//     searchEntries(sorted.value, q).filter((r) => matches.value(r.entry)),
//   )
//   // In the tile, only for a result that is rendered:
//   const range = r.hit && hitRange(r.entry, r.hit, q)
//
// The folded texts are computed once per entry when the areas are built,
// not on every keystroke. The search only looks in them; mapping a hit back
// onto the original text folds it again, so only a rendered tile does that
// (hitRange). Search and filter keep the order they are given, so sorting
// only runs when the sort or the entries change.

import { trimSpace, type RecipeDraft } from './recipeContent'
import type { SavedCopy } from './savedRecipes'
import { matchRange, normalizeForSearch, type MatchRange } from './suggestions'
import type { MineEntry } from '@/stores/recipes'
import type {
  Recipe,
  RecipeCourse,
  RecipeCuisine,
  RecipeDiet,
  RecipeDifficulty,
  RecipeImage,
  RecipeSeason,
  RecipeSummary,
  RecipeVisibility,
} from '@/types/api'

export type { MatchRange } from './suggestions'

/** The areas in the order of the bar. */
export const RECIPE_AREAS = ['mine', 'households', 'saved'] as const
export type RecipeArea = (typeof RECIPE_AREAS)[number]

/** One tile: what it shows, and what search, sort and filter read. */
export interface CollectionEntry {
  id: string
  /** An own recipe or draft. */
  mine: boolean
  /** Shows the mark "draft" instead of the visibility: a draft that changes something. */
  draft: boolean
  /** A draft never saved: the tile opens the editor, not the read page. */
  opensEditor: boolean
  /** Trimmed; empty for a draft without a title (the tile says "untitled"). */
  title: string
  servings: number
  durationMinutes: number | null
  visibility: RecipeVisibility
  /** null without one: the tile shows the cover. */
  image: RecipeImage | null
  /** null for a draft never saved. */
  author: Recipe['author'] | null
  /** The author of the original of an own copy ("nach Sophie"), else null. */
  copiedFrom: string | null
  saved: boolean
  /**
   * When the user bookmarked it ("Gemerkt", RecipeSummary.savedAt); null if
   * not bookmarked. Not the time a recipe was saved in the editor
   * (savedAt() of relativeTime.ts).
   */
  bookmarkedAt: string | null
  /** For a draft never saved: when the draft started. */
  createdAt: string
  course: RecipeCourse | null
  diets: RecipeDiet[]
  difficulty: RecipeDifficulty | null
  seasons: RecipeSeason[]
  cuisine: RecipeCuisine | null
  ingredientNames: string[]
  /** title and ingredientNames folded (see fold), for search and filter. */
  folded: { title: string; ingredients: string[] }
}

export type CollectionAreas = Record<RecipeArea, CollectionEntry[]>

export interface CollectionSources {
  /** The own recipes and drafts (recipes store, `mine`). */
  mine: readonly MineEntry[]
  /** The summaries of the collection (GET /me/recipes); empty until loaded. */
  collection: readonly RecipeSummary[]
  /**
   * The copies of saved recipes on this device (recipes store,
   * `savedOnDevice`), if "saved" is to show these: offline, and until the
   * collection is known. Without them it comes from the collection.
   */
  savedCopies?: readonly SavedCopy[] | null
  /**
   * Whether a draft changes its saved recipe (`draftChanges` of
   * recipeEditor.ts); passed in, so tests can use a fake.
   */
  draftChanges: (draft: RecipeDraft, recipe: Recipe | null) => boolean
}

/**
 * A text as search and filter compare it: lower case, without accents,
 * `ß` as `ss`, white space trimmed and collapsed ("Käse" → "kase"). The
 * normalization of the item suggestions; German and English fold the same.
 * It decomposes with NFD, not NFKD: ligatures and letters like "Ǆ" stay as
 * they are, so "souffle" does not find "Souﬄé" (no hit, no wrong
 * highlight). Shared with suggestions.ts, so it is not changed here alone.
 */
export function fold(text: string): string {
  return normalizeForSearch(text)
}

function folded(title: string, ingredientNames: string[]): CollectionEntry['folded'] {
  return { title: fold(title), ingredients: ingredientNames.map(fold) }
}

// An own entry: the draft if it changes something, else the saved recipe.
function ownEntry(
  { id, recipe, draft }: MineEntry,
  draftChanges: CollectionSources['draftChanges'],
): CollectionEntry | null {
  if (draft && draftChanges(draft, recipe)) {
    const c = draft.content
    const title = trimSpace(c.title) || recipe?.title || ''
    const ingredientNames = c.ingredients.map((i) => i.name)
    return {
      id,
      mine: true,
      draft: true,
      opensEditor: recipe === null,
      title,
      servings: c.servings,
      durationMinutes: c.durationMinutes ?? null,
      visibility: c.visibility,
      image: recipe?.image ?? null,
      author: recipe?.author ?? null,
      copiedFrom: recipe?.copiedFrom?.authorName ?? null,
      saved: false,
      bookmarkedAt: null,
      createdAt: recipe?.createdAt ?? draft.createdAt,
      course: c.course ?? null,
      diets: c.diets ?? [],
      difficulty: c.difficulty ?? null,
      seasons: c.seasons ?? [],
      cuisine: c.cuisine ?? null,
      ingredientNames,
      folded: folded(title, ingredientNames),
    }
  }
  return recipe && recipeEntry(recipe, { mine: true, bookmarkedAt: null })
}

// A recipe this device holds in full: an own one, or the copy of a saved one.
function recipeEntry(
  recipe: Recipe,
  { mine, bookmarkedAt }: Pick<CollectionEntry, 'mine' | 'bookmarkedAt'>,
): CollectionEntry {
  const ingredientNames = recipe.ingredients.map((i) => i.name)
  return {
    id: recipe.id,
    mine,
    draft: false,
    opensEditor: false,
    title: recipe.title,
    servings: recipe.servings,
    durationMinutes: recipe.durationMinutes,
    visibility: recipe.visibility,
    image: recipe.image,
    author: recipe.author,
    copiedFrom: recipe.copiedFrom?.authorName ?? null,
    saved: recipe.saved,
    bookmarkedAt,
    createdAt: recipe.createdAt,
    course: recipe.course,
    diets: recipe.diets,
    difficulty: recipe.difficulty,
    seasons: recipe.seasons,
    cuisine: recipe.cuisine,
    ingredientNames,
    folded: folded(recipe.title, ingredientNames),
  }
}

function summaryEntry(s: RecipeSummary): CollectionEntry {
  return {
    id: s.id,
    mine: false,
    draft: false,
    opensEditor: false,
    title: s.title,
    servings: s.servings,
    durationMinutes: s.durationMinutes,
    visibility: s.visibility,
    image: s.image,
    author: s.author,
    // The summary does not name the original; only own copies show it.
    copiedFrom: null,
    saved: s.saved,
    bookmarkedAt: s.savedAt,
    createdAt: s.createdAt,
    course: s.course,
    diets: s.diets,
    difficulty: s.difficulty,
    seasons: s.seasons,
    cuisine: s.cuisine,
    ingredientNames: s.ingredientNames,
    folded: folded(s.title, s.ingredientNames),
  }
}

/**
 * The entries of each area, unsorted: "mine" holds the own recipes and
 * drafts of the store (one tile per recipe, the draft if it changes
 * something), "households" the summaries of household members that are not
 * the user's own, "saved" the saved summaries, or the copies on this device
 * if given (savedCopies). A recipe can be in "households" and "saved" at once.
 */
export function collectionAreas(sources: CollectionSources): CollectionAreas {
  const mine = sources.mine.flatMap((e) => ownEntry(e, sources.draftChanges) ?? [])
  const households: CollectionEntry[] = []
  const { savedCopies } = sources
  const saved = (savedCopies ?? []).map(({ recipe, savedAt }) =>
    recipeEntry(recipe, { mine: false, bookmarkedAt: savedAt }),
  )
  for (const s of sources.collection) {
    const inHouseholds = s.relations.includes('household') && !s.relations.includes('mine')
    const inSaved = !savedCopies && s.relations.includes('saved')
    if (!inHouseholds && !inSaved) continue
    const e = summaryEntry(s)
    if (inHouseholds) households.push(e)
    if (inSaved) saved.push(e)
  }
  return { mine, households, saved }
}

/** How many entries each area holds, without search and filter ("mine" with its drafts). */
export function areaCounts(areas: CollectionAreas): Record<RecipeArea, number> {
  return {
    mine: areas.mine.length,
    households: areas.households.length,
    saved: areas.saved.length,
  }
}

// ---- Search ----

/**
 * Where a search found an entry: in the title, or else in the first
 * matching ingredient (`index` into ingredientNames). `at` is where the
 * folded query starts in the folded text (CollectionEntry.folded), not in
 * the original; hitRange maps it back for the tile that shows it.
 */
export type SearchHit =
  { field: 'title'; at: number } | { field: 'ingredient'; index: number; at: number }

export interface SearchResult {
  entry: CollectionEntry
  /** null without a search. */
  hit: SearchHit | null
}

// `query` is folded.
function hitOf(entry: CollectionEntry, query: string): SearchHit | null {
  const inTitle = entry.folded.title.indexOf(query)
  if (inTitle >= 0) return { field: 'title', at: inTitle }
  for (const [index, name] of entry.folded.ingredients.entries()) {
    const at = name.indexOf(query)
    if (at >= 0) return { field: 'ingredient', index, at }
  }
  return null
}

/**
 * The entries whose title or an ingredient name contains `query` anywhere,
 * folded (case, accents and `ß` do not count), in the order given. A blank
 * query is no search: every entry, without a hit. A query that folds to
 * nothing (only combining marks) finds nothing.
 */
export function searchEntries(entries: readonly CollectionEntry[], query: string): SearchResult[] {
  if (trimSpace(query) === '') return entries.map((entry) => ({ entry, hit: null }))
  const q = fold(query)
  if (q === '') return []
  return entries.flatMap((entry) => {
    const hit = hitOf(entry, q)
    return hit ? [{ entry, hit }] : []
  })
}

/**
 * The part of the original title or ingredient name to highlight for
 * `hit`, which searchEntries found for `query` in `entry`: mapped back per
 * character, so "ß" and decomposed letters are marked whole. undefined in
 * the rare case it cannot be mapped back (e.g. a Greek final sigma); the
 * tile then shows the text without highlight. It folds the text again,
 * character by character: call it for a rendered tile, not for every hit.
 */
export function hitRange(
  entry: CollectionEntry,
  hit: SearchHit,
  query: string,
): MatchRange | undefined {
  const [text, foldedText] =
    hit.field === 'title'
      ? [entry.title, entry.folded.title]
      : [entry.ingredientNames[hit.index], entry.folded.ingredients[hit.index]]
  if (text === undefined || foldedText === undefined) return undefined
  // matchRange folds with the default locale too, so it reproduces
  // CollectionEntry.folded.
  return matchRange(text, hit.at, fold(query).length, undefined, foldedText)
}

export interface AreaHits {
  area: RecipeArea
  count: number
}

/**
 * The other areas that have hits for the same search and filter (`keep`,
 * e.g. `matcherFor(filter)`), in the order of the bar; areas without hits
 * are left out. It only counts: no ranges are mapped back. Offline the view
 * drops the areas it cannot reach.
 */
export function otherAreasWithHits(
  areas: CollectionAreas,
  current: RecipeArea,
  query: string,
  keep: (entry: CollectionEntry) => boolean = () => true,
): AreaHits[] {
  return RECIPE_AREAS.filter((area) => area !== current).flatMap((area) => {
    const count = searchEntries(areas[area], query).filter((r) => keep(r.entry)).length
    return count > 0 ? [{ area, count }] : []
  })
}

// ---- Sort ----

export const RECIPE_SORTS = ['newest', 'lastSaved', 'title', 'fastest'] as const
export type RecipeSort = (typeof RECIPE_SORTS)[number]

const SORTS_OF_SAVED: readonly RecipeSort[] = ['lastSaved', 'title', 'fastest']
const SORTS_OF_OTHERS: readonly RecipeSort[] = ['newest', 'title', 'fastest']

/** The sorts the menu offers in `area`; the first is the default. */
export function sortOptions(area: RecipeArea): readonly RecipeSort[] {
  return area === 'saved' ? SORTS_OF_SAVED : SORTS_OF_OTHERS
}

/** The sort `stored` (e.g. read from localStorage) if `area` offers it, else its default. */
export function sortFor(area: RecipeArea, stored: unknown): RecipeSort {
  const options = sortOptions(area)
  return options.find((s) => s === stored) ?? options[0]!
}

const collators = new Map<string, Intl.Collator>()

function collatorFor(locale: string): Intl.Collator {
  let collator = collators.get(locale)
  if (!collator) {
    collator = new Intl.Collator(locale, { numeric: true })
    collators.set(locale, collator)
  }
  return collator
}

type Compare = (a: CollectionEntry, b: CollectionEntry) => number

// Later first; an entry without a time after every one with.
function laterFirst(time: (e: CollectionEntry) => string | null): Compare {
  return (a, b) => {
    const ta = time(a)
    const tb = time(b)
    if (ta === null || tb === null) return (ta === null ? 1 : 0) - (tb === null ? 1 : 0)
    return Date.parse(tb) - Date.parse(ta)
  }
}

const ORDER: Record<RecipeSort, Compare> = {
  // A draft never saved on top, then the newest.
  newest: (a, b) =>
    Number(b.opensEditor) - Number(a.opensEditor) || laterFirst((e) => e.createdAt)(a, b),
  lastSaved: laterFirst((e) => e.bookmarkedAt),
  // A draft without a title ("untitled") last, as a recipe without a
  // duration in "fastest"; the rest by the title below.
  title: (a, b) => Number(a.title === '') - Number(b.title === ''),
  // Shortest first, without a duration at the end. Two without one give
  // Infinity - Infinity = NaN, which `|| 0` turns into a tie.
  fastest: (a, b) => (a.durationMinutes ?? Infinity) - (b.durationMinutes ?? Infinity) || 0,
}

/**
 * The entries in the order of `sort`, as a new list: "newest" by
 * createdAt (drafts never saved on top), "lastSaved" by bookmarkedAt, "title"
 * alphabetically in `locale` with numbers as numbers, "fastest" by
 * durationMinutes. Entries without the time, title or duration go last; a
 * tie is decided by the title, then by the ID.
 */
export function sortEntries(
  entries: readonly CollectionEntry[],
  sort: RecipeSort,
  locale: string,
): CollectionEntry[] {
  const collator = collatorFor(locale)
  const first = ORDER[sort]
  return [...entries].sort(
    (a, b) =>
      first(a, b) || collator.compare(a.title, b.title) || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
  )
}
