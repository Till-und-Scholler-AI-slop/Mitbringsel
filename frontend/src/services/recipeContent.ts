// The content of a recipe (RecipeContent in api/openapi.yaml) as the editor
// and the recipes store handle it: an empty one to start from, the one of a
// stored recipe, and the same clean-up the server does before it stores one
// (normalizeContent in backend/internal/recipe/validate.go). Both sides read
// the cases in api/testdata/recipe_content.json, so they clean up the same
// way; that lets the store tell whether a draft and a stored recipe say the
// same (sameContent), e.g. after an answer got lost on the way.
//
// It only cleans up, it does not check limits: the server answers an error
// code for those, and the editor shows it.
//
// RecipeDraft is the content being edited on this device, kept until it is
// saved or thrown away (docs/sync/client-recipes.md).

import type {
  Recipe,
  RecipeContent,
  RecipeDiet,
  RecipeImage,
  RecipeIngredientInput,
  RecipeSeason,
} from '@/types/api'

/** Where the server has an image. */
export interface ImageSource {
  recipeId: string
  imageId: string
}

/** The image of a copied recipe. */
export interface CopiedImage {
  /** The image of the original, as the user saw it. */
  original: ImageSource
  /** The image the copy gets: the same size and crop with an ID of its own. */
  image: RecipeImage
}

/**
 * A recipe being written or changed on this device and not saved yet. At
 * most one per recipe: its `id` is the recipe's ID, also for a new recipe
 * that the server does not know yet.
 */
export interface RecipeDraft {
  /** The recipe's ID; a new recipe gets a UUIDv7 when the draft starts. */
  id: string
  /** The serverSeq the change started from; null for a recipe never saved. */
  baseSeq: number | null
  /**
   * The recipe this one is a copy of ("Kopieren und anpassen"), sent when it
   * is created. Drafts stored before copying existed do not have it.
   */
  copiedFromId?: string
  /**
   * The image of that recipe, which the copy takes along: only what it is
   * called, never a file (ADR 0018). It counts until the copy is saved for
   * the first time; what the user changes about it is a change like any
   * other (`imageChange`).
   */
  copiedImage?: CopiedImage
  /**
   * The change of the image that belongs to this draft (ImageChange.key);
   * left out while the draft leaves the image as it is. The recipes store
   * sets it from the images on this device (stores/recipeImages.ts), which
   * alone know. Never stored with the draft: a draft read from the device
   * does not have it.
   */
  imageChange?: string
  content: RecipeContent
  /**
   * Free state of the editor (e.g. the step the user was at). The store
   * keeps it as it is; it must survive a JSON round trip.
   */
  editor: unknown
  createdAt: string
  updatedAt: string
}

/** Servings of a new recipe, as drawn in the editor design. */
export const DEFAULT_SERVINGS = 4

// The fixed order the server stores diets and seasons in (diets and seasons
// in backend/internal/recipe/recipe.go). A Record, so a new value in the
// contract fails the type check until it gets its place here.
const DIET_ORDER: Record<RecipeDiet, number> = {
  vegetarian: 0,
  vegan: 1,
  glutenFree: 2,
  lactoseFree: 3,
}
const SEASON_ORDER: Record<RecipeSeason, number> = {
  spring: 0,
  summer: 1,
  autumn: 2,
  winter: 3,
}

// The white space Go's strings.TrimSpace removes (unicode.IsSpace). String
// trim() differs in two characters: it keeps U+0085 (NEL) and removes U+FEFF
// (BOM). The same characters as the server, so sameContent does not see a
// difference where the server stored none.
// All of them are single UTF-16 units.
const SPACE = new Set(
  '\t\n\v\f\r \u0085\u00a0\u1680\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u2028\u2029\u202f\u205f\u3000',
)

/** The text without the white space Go's strings.TrimSpace removes at both ends. */
export function trimSpace(s: string): string {
  // A loop, not a regex: /\s+$/ takes quadratic time on a long run of
  // spaces in the middle of a line.
  let start = 0
  let end = s.length
  while (start < end && SPACE.has(s[start]!)) start++
  while (end > start && SPACE.has(s[end - 1]!)) end--
  return s.slice(start, end)
}

/** Trimmed text, or null if nothing is left. */
export function optionalText(s: string | null | undefined): string | null {
  if (s === null || s === undefined) return null
  const t = trimSpace(s)
  return t === '' ? null : t
}

// The values of `values` without duplicates, in the order of `order`.
function inOrder<T extends string>(values: readonly T[], order: Record<T, number>): T[] {
  return [...new Set(values)].filter((v) => v in order).sort((a, b) => order[a] - order[b])
}

/**
 * The content of a new recipe: no title yet, DEFAULT_SERVINGS, visible to
 * the user's households (concept N3), every optional field empty.
 */
export function emptyRecipeContent(): RecipeContent {
  return {
    title: '',
    servings: DEFAULT_SERVINGS,
    visibility: 'households',
    description: null,
    durationMinutes: null,
    sourceUrl: null,
    course: null,
    diets: [],
    difficulty: null,
    seasons: [],
    cuisine: null,
    ingredients: [],
    steps: [],
  }
}

/** What the author can edit of a stored recipe, as the editor starts from it. */
export function contentOf(recipe: Recipe): RecipeContent {
  return {
    title: recipe.title,
    servings: recipe.servings,
    visibility: recipe.visibility,
    description: recipe.description,
    durationMinutes: recipe.durationMinutes,
    sourceUrl: recipe.sourceUrl,
    course: recipe.course,
    diets: [...recipe.diets],
    difficulty: recipe.difficulty,
    seasons: [...recipe.seasons],
    cuisine: recipe.cuisine,
    ingredients: recipe.ingredients.map((i) => ({ ...i })),
    steps: [...recipe.steps],
  }
}

function normalizeIngredient(i: RecipeIngredientInput): Required<RecipeIngredientInput> {
  return {
    name: trimSpace(i.name),
    quantity: i.quantity ?? null,
    unit: i.unit ?? null,
    note: optionalText(i.note),
    optional: i.optional ?? false,
    section: optionalText(i.section),
    step: i.step ?? null,
  }
}

/**
 * The content cleaned up like the server does before storing it: text
 * trimmed, blank optional text null, every field present (null or []),
 * diets and seasons without duplicates in a fixed order, `vegan` adds
 * `vegetarian`. The keys are always in the same order. The input stays
 * unchanged.
 */
export function normalizeRecipeContent(c: RecipeContent): Required<RecipeContent> {
  const diets = c.diets ?? []
  return {
    title: trimSpace(c.title),
    servings: c.servings,
    visibility: c.visibility,
    description: optionalText(c.description),
    durationMinutes: c.durationMinutes ?? null,
    sourceUrl: optionalText(c.sourceUrl),
    course: c.course ?? null,
    // Assumption of the concept (#285, An4), as on the server: "vegan"
    // includes "vegetarian".
    diets: inOrder(diets.includes('vegan') ? [...diets, 'vegetarian'] : diets, DIET_ORDER),
    difficulty: c.difficulty ?? null,
    seasons: inOrder(c.seasons ?? [], SEASON_ORDER),
    cuisine: c.cuisine ?? null,
    ingredients: c.ingredients.map(normalizeIngredient),
    steps: (c.steps ?? []).map(trimSpace),
  }
}

/**
 * Whether saving `content` would leave `recipe` as it is: both say the same
 * after the server's clean-up.
 */
export function sameContent(recipe: Recipe, content: RecipeContent): boolean {
  // normalizeRecipeContent builds every key in a fixed order, so equal
  // contents give equal JSON.
  return (
    JSON.stringify(normalizeRecipeContent(contentOf(recipe))) ===
    JSON.stringify(normalizeRecipeContent(content))
  )
}
