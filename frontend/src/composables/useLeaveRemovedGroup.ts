import { computed, ref, watch, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useGroupsStore, type Departure } from '@/stores/groups'
import { useToastsStore } from '@/stores/toasts'

import { usePageReplace } from './usePageReplace'

// Departures a toast told about already. On desktop the household's list
// view stays mounted behind the manage window, and both leave when the
// household goes: one toast, not two. The store keeps one object per
// departure, so a later one (left again after rejoining) is new.
const announced = new WeakSet<Departure>()

/**
 * Leaves a screen of a household that disappears from the groups store
 * while it is open: the user was removed, the household was deleted, or a
 * reload no longer lists it. The start page shows what is left, and a toast
 * says why (design "toast-*"), unless the user did it themselves: then they
 * know, and the screen that started it moves on by itself.
 *
 * Only a household that was there and is gone counts. A URL with a household
 * the store does not know (yet) stays, so the screen can show "loading" or
 * "not found".
 *
 * Returns `leaving`: true from the moment the screen moves on until it
 * unmounts. Going back is asynchronous (the browser's popstate), so in
 * between the screen would show "not found" for a household that is gone;
 * the screen hides instead.
 */
export function useLeaveRemovedGroup(groupId: () => string): { leaving: Readonly<Ref<boolean>> } {
  const { t } = useI18n()
  const replacePage = usePageReplace()
  const groups = useGroupsStore()
  const toasts = useToastsStore()
  const group = computed(() => groups.byId(groupId()))
  const leaving = ref(false)

  watch([groupId, group], ([id, now], [idBefore, before]) => {
    if (id !== idBefore) leaving.value = false
    if (!before || now || id !== idBefore) return
    const departure = groups.departureOf(id)
    if (departure && departure.cause !== 'self' && !announced.has(departure)) {
      announced.add(departure)
      toasts.show({
        kind: 'info',
        text: t(`departed.${departure.cause}`, { name: departure.name }),
      })
    }
    leaving.value = true
    // replace: the back button must not lead to the household again.
    replacePage({ name: 'home' })
  })

  return { leaving }
}
