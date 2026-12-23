import { computed, watch } from 'vue'

import { useOnlineStatus } from '@/composables/useOnlineStatus'
import type { RecipeOrigin } from '@/services/recipeOrigin'
import { useRecipesStore } from '@/stores/recipes'
import type { Item } from '@/types/api'

/**
 * Which recipe each of the open `items` of a list comes from (issue #527).
 * One look-up per recipe and list, not per row, and rows keep the same object
 * while its name stays the same. If a recipe is unknown here, the store asks
 * the server once for all of them (findTitles); never per item.
 */
export function useRecipeOrigins(items: () => readonly Item[]) {
  const recipes = useRecipesStore()
  const { online } = useOnlineStatus()

  // Offline after a start nothing else reads the names of this device.
  void recipes.loadLocal()

  const origins = computed<Map<string, RecipeOrigin | null>>((previous) => {
    const found = new Map<string, RecipeOrigin | null>()
    for (const { recipeId } of items()) {
      if (!recipeId || found.has(recipeId)) continue
      const origin = recipes.originOf(recipeId)
      const before = previous?.get(recipeId)
      found.set(recipeId, before && before.title === origin?.title ? before : origin)
    }
    return found
  })

  const unknown = computed(() =>
    [...origins.value].filter(([, origin]) => origin?.title === null).map(([id]) => id),
  )
  watch(
    [unknown, online],
    ([ids, isOnline]) => {
      if (isOnline && ids.length > 0) void recipes.findTitles(ids)
    },
    { immediate: true },
  )

  function originOf(item: Item): RecipeOrigin | null {
    return (item.recipeId && origins.value.get(item.recipeId)) || null
  }

  return { originOf }
}
