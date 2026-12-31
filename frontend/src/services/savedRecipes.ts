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
  /**
   * How recent this is, by the clock of the device: when the server was asked
   * for it, or when the user saved it here (isNewer).
   */
  asOf?: number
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
 * Whether the device learned of this place only after the server was asked
 * (`askedTime`), e.g. in another tab: that older answer neither removes nor
 * replaces it. A time in the future comes from a clock that was set back since.
 * It says nothing, or a copy could stay until the clock gets there.
 */
export function isNewer({ asOf }: SavedPlace, askedTime: number): boolean {
  return asOf !== undefined && asOf > askedTime && asOf <= Date.now()
}

/**
 * The places after the server, asked at `askedTime`, named every recipe the
 * user saved and may read (`wanted`). All others go, unless they are newer.
 * What can change without a new serverSeq comes from `wanted`. An outdated
 * text stays until the new one is loaded.
 */
export function reconciled(
  places: readonly SavedPlace[],
  wanted: WantedCopy[],
  askedTime: number,
): SavedPlace[] {
  const held = new Map(places.map((place) => [place.id, place]))
  const named = wanted.map(({ id, savedAt, author, image, imageSeq }): SavedPlace => {
    const place = held.get(id)
    if (!place) return { id, savedAt, asOf: askedTime, recipe: null }
    return {
      ...place,
      savedAt,
      recipe: place.recipe && { ...place.recipe, author, image, imageSeq },
    }
  })
  const ids = new Set(wanted.map(({ id }) => id))
  return [...named, ...places.filter((place) => !ids.has(place.id) && isNewer(place, askedTime))]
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

/**
 * The places of these recipes, loaded with a request sent at `askedTime`:
 * each takes its text, unless it has a newer one. One without a place has none
 * in the answer either (SavedPlace).
 */
export function renewed(
  places: readonly SavedPlace[],
  loaded: Recipe[],
  askedTime: number,
): SavedPlace[] {
  const held = new Map(places.map((place) => [place.id, place]))
  return loaded.flatMap((recipe) => {
    const place = held.get(recipe.id)
    if (!place) return []
    return place.recipe && isNewer(place, askedTime)
      ? [place]
      : [{ ...place, asOf: askedTime, recipe: asCopy(recipe) }]
  })
}
