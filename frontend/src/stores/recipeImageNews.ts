import { shallowRef } from 'vue'
import { defineStore } from 'pinia'

import type { ImageResult } from './recipeImages'

/** How sending the image of the recipe on the screen ended. */
export interface RecipeImageNews {
  id: string
  result: ImageResult
}

/**
 * Hands the outcome of sending an image from the app (useRecipeImageResults,
 * which decides where it is told) to the page of the recipe
 * (useWaitingImage, which takes it). A store and not an event: after saving,
 * the outcome can be there before the editor has made way for that page.
 */
export const useRecipeImageNewsStore = defineStore('recipeImageNews', () => {
  const news = shallowRef<RecipeImageNews | null>(null)

  function put(id: string, result: ImageResult) {
    news.value = { id, result }
  }

  /** The news about this recipe, once. */
  function take(id: string): ImageResult | null {
    if (news.value?.id !== id) return null
    const { result } = news.value
    news.value = null
    return result
  }

  return { news, put, take }
})
