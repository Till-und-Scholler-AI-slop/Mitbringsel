import { shallowRef } from 'vue'

import type { Recipe, RecipeSummary } from '@/types/api'

/** How many recipes of others the tab keeps after they were opened. */
export const OPENED_RECIPES_MAX = 10

interface Opened {
  recipe: Recipe
  /** When the server was last asked about it (clock of the store). */
  at: number
}

/**
 * The recipes of others that were opened last, saved or not, so the way back
 * to one works without a connection (#453, addendum #652 to ADR 0016). Only
 * in the memory of this tab: a reload forgets them. A part of the recipes
 * store (recipes.ts), which tells it what the server said.
 *
 * Like a copy on the device (savedRecipes.ts) one goes as soon as anything
 * says that it is not for this user any more: opening it finds it gone, the
 * collection does not name it, or the user left a household. In phase A the
 * collection names every recipe the user may read.
 */
export function createOpenedRecipes() {
  // The one not opened for the longest time first. Replaced as a whole.
  const held = shallowRef<ReadonlyMap<string, Opened>>(new Map())
  let clearedAt = 0
  let collection: { ids: ReadonlySet<string>; at: number } | null = null

  function reset() {
    held.value = new Map()
    clearedAt = 0
    collection = null
  }

  /** The server answered `recipe`, asked at `at`. */
  function add(recipe: Recipe, at: number) {
    const { id } = recipe
    // A late answer: something newer says that it is not readable.
    if (at < clearedAt || (collection && at < collection.at && !collection.ids.has(id))) return
    const others = [...held.value].filter(([other]) => other !== id)
    held.value = new Map([...others, [id, { recipe, at }] as const].slice(-OPENED_RECIPES_MAX))
  }

  /** Opened again, whatever the server says to it. */
  function touch(id: string) {
    const entry = held.value.get(id)
    if (!entry) return
    held.value = new Map([...[...held.value].filter(([other]) => other !== id), [id, entry]])
  }

  function remove(id: string) {
    if (held.value.has(id)) held.value = new Map([...held.value].filter(([other]) => other !== id))
  }

  /**
   * The collection, asked for at `at`: what it does not name goes. What can
   * change without a new version of the text comes from it. It says nothing
   * about a recipe the server was asked about later.
   */
  function adopt(summaries: RecipeSummary[], at: number) {
    const byId = new Map(summaries.map((s) => [s.id, s]))
    collection = { ids: new Set(byId.keys()), at }
    held.value = new Map(
      [...held.value].flatMap(([id, entry]): [string, Opened][] => {
        if (entry.at > at) return [[id, entry]]
        const summary = byId.get(id)
        if (!summary) return []
        const { author, image, imageSeq, saved } = summary
        return [[id, { recipe: { ...entry.recipe, author, image, imageSeq, saved }, at }]]
      }),
    )
  }

  /** The user set or took away the bookmark here. */
  function bookmark(id: string, saved: boolean, at: number) {
    const entry = held.value.get(id)
    if (!entry) return
    held.value = new Map(held.value).set(id, { recipe: { ...entry.recipe, saved }, at })
  }

  /** The user left a household: only the server knows what stays readable. */
  function clear(at: number) {
    held.value = new Map()
    clearedAt = at
  }

  return {
    get: (id: string): Recipe | null => held.value.get(id)?.recipe ?? null,
    add,
    touch,
    remove,
    adopt,
    bookmark,
    clear,
    reset,
  }
}
