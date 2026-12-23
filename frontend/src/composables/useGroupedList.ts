import { computed, ref, watch } from 'vue'

import { isGrouped, rememberGrouped } from '@/services/groupedLists'

/**
 * Whether the open list is shown grouped by category; setting it also
 * remembers it for this device. The view holds it, as the list and the item
 * form both depend on it.
 *
 * What is remembered is read whenever a list opens. Another tab that switches
 * the same list does not change this one: rows must not regroup while someone
 * looks at them. The tab that switched last decides what opens next time.
 */
export function useGroupedList(listId: () => string | undefined) {
  const shown = ref(false)
  watch(
    listId,
    (id) => {
      shown.value = id !== undefined && isGrouped(id)
    },
    { immediate: true },
  )

  return computed({
    get: () => shown.value,
    set(grouped) {
      shown.value = grouped
      const id = listId()
      if (id !== undefined) rememberGrouped(id, grouped)
    },
  })
}
