import type { Recipe, RecipeImageState } from '@/types/api'

// The recipes of others the user saved ("Merken"), as this device keeps them
// to open them offline (#652, addendum to ADR 0016). Pure functions, because
// the same rules apply to the device and, where it has no database, to the
// memory of the tab.

/** A saved recipe as this device keeps it. */
export interface SavedCopy {
  id: string
  /** When the user saved it. */
  savedAt: string
  recipe: Recipe
}

/**
 * The place of a saved recipe on this device. `recipe` is null until it is
 * loaded. The empty place says that the device still waits for it: a loaded
 * recipe only goes where there is a place (renewed), so one that was removed
 * meanwhile, also by another tab, does not come back with a late answer.
 */
export type SavedPlace = Omit<SavedCopy, 'recipe'> & { recipe: Recipe | null }

/** What the server says about a saved recipe without its text (RecipeSummary). */
export interface WantedCopy extends RecipeImageState {
  id: string
  serverSeq: number
  savedAt: string
  author: Recipe['author']
}

/**
 * The recipe as the device keeps it: without the recipe it was copied from.
 * That names a third person, and the page of someone else's recipe does not
 * show it.
 */
export function asCopy(recipe: Recipe): Recipe {
  return { ...recipe, saved: true, copiedFrom: null }
}

/**
 * The places after the server named every recipe the user saved and may read
 * (`wanted`). All others go. What can change without a new serverSeq comes
 * from `wanted`. An outdated text stays until the new one is loaded.
 */
export function reconciled(places: readonly SavedPlace[], wanted: WantedCopy[]): SavedPlace[] {
  const held = new Map(places.map((place) => [place.id, place.recipe]))
  return wanted.map(({ id, savedAt, author, image, imageSeq }) => {
    const recipe = held.get(id)
    return { id, savedAt, recipe: recipe ? { ...recipe, author, image, imageSeq } : null }
  })
}

/**
 * The IDs of `wanted` whose text has to be loaded, last saved first. Any
 * other serverSeq counts, not only a greater one: nobody changes a copy here,
 * and after a restore of its database the server may name a smaller one.
 */
export function missingFrom(places: readonly SavedPlace[], wanted: WantedCopy[]): string[] {
  const held = new Map(places.map(({ id, recipe }) => [id, recipe?.serverSeq]))
  return wanted
    .filter(({ id, serverSeq }) => held.get(id) !== serverSeq)
    .sort((a, b) => Date.parse(b.savedAt) - Date.parse(a.savedAt))
    .map(({ id }) => id)
}

/** The copies that take their place with these loaded recipes; the others have none (SavedPlace). */
export function renewed(places: readonly SavedPlace[], loaded: Recipe[]): SavedCopy[] {
  const savedAt = new Map(places.map((place) => [place.id, place.savedAt]))
  return loaded.flatMap((recipe) => {
    const at = savedAt.get(recipe.id)
    return at === undefined ? [] : [{ id: recipe.id, savedAt: at, recipe: asCopy(recipe) }]
  })
}
