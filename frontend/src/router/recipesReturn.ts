import type { Router } from 'vue-router'

import { currentHistoryEntry } from './historyEntry'
import { backOrReplace, entryBefore } from './historyNav'

// Where an editor's entry keeps the area that is two entries before it.
const AREA_KEY = 'recipesArea'

/** Where the recipes area one came from is in the history. */
interface RecipesBefore {
  /** Its address, with search and filters. */
  to: string
  steps: 1 | 2
}

/**
 * Lets an editor opened from the page of a recipe know the area before that
 * page (#463): the browser only tells the entry before the current one. The
 * editor's own entry keeps it, so it survives a reload.
 */
export function installRecipesReturn(router: Router): void {
  let area: string | null = null

  // Only a push still finds the entry of the recipe current here. After back
  // and forward the browser is at the editor's entry already, which has it.
  router.beforeEach((to, from) => {
    const opensEditor = from.name === 'recipe' && to.name === 'recipe-edit'
    const atRecipe = router.options.history.state?.current === from.fullPath
    area = opensEditor && atRecipe ? entryBefore(router, 'recipes') : null
    return true
  })

  router.afterEach((to, from, failure) => {
    if (failure || area === null) return
    // An editor in place of the recipe has the area right before it.
    if (router.options.history.state?.back !== from.fullPath) return
    currentHistoryEntry().write(AREA_KEY, area)
  })
}

/**
 * The recipes area before the current entry: right before it, or before the
 * page of the recipe an editor was opened from; null if there is none (a
 * page opened directly or from elsewhere).
 */
export function recipesBefore(router: Router): RecipesBefore | null {
  const back = entryBefore(router, 'recipes')
  if (back !== null) return { to: back, steps: 1 }
  // Saving puts a recipe in place of the editor, which then keeps the note:
  // its way back is the one of any recipe.
  if (router.currentRoute.value.name !== 'recipe-edit') return null
  const area = currentHistoryEntry().read(AREA_KEY)
  return typeof area === 'string' ? { to: area, steps: 2 } : null
}

/** The address "to the recipes" leads to: the area one came from, else "Meine". */
export function recipesAddress(router: Router): string {
  return recipesBefore(router)?.to ?? router.resolve({ name: 'recipes' }).fullPath
}

/**
 * Goes to the recipes at `address`: back if that is where one came from, past
 * the page of the recipe too, else in place of the current entry. So no page
 * stands twice in the history and back does not open what was left.
 */
export function backToRecipes(router: Router, address = recipesAddress(router)): Promise<unknown> {
  const before = recipesBefore(router)
  if (before?.steps === 2 && before.to === address) {
    // Like backOrReplace: settles at once, the browser navigates later.
    router.go(-2)
    return Promise.resolve()
  }
  return backOrReplace(router, address)
}
