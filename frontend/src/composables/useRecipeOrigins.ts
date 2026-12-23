import { computed, watch } from 'vue'

import { useOnlineStatus } from '@/composables/useOnlineStatus'
import type { RecipeOrigin } from '@/services/recipeOrigin'
import { useRecipesStore } from '@/stores/recipes'
import type { Item } from '@/types/api'

/**
 * Which recipe each of the open `items` of a list comes from (issue #527).
 * One look-up per recipe and list, not per row, and rows keep the same object
 * while its name stays the same. The store hears of all these recipes and
 * asks the server once for the unknown ones together (findTitles); never per
 * item.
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
      const same = before && before.title === origin?.title && before.pending === origin?.pending
      found.set(recipeId, same ? before : origin)
    }
    return found
  })

  watch(
    [origins, online],
    ([found, isOnline]) => {
      if (isOnline && found.size > 0) void recipes.findTitles([...found.keys()])
    },
    { immediate: true },
  )

  function originOf(item: Item): RecipeOrigin | null {
    return (item.recipeId && origins.value.get(item.recipeId)) || null
  }

  return { originOf }
}
