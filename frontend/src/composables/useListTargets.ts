import { computed, ref, watch, type ComputedRef } from 'vue'

import { listToOpen } from '@/services/lastList'
import { recentTargets } from '@/services/recentTargets'
import { fold } from '@/services/recipeCollection'
import { useGroupsStore } from '@/stores/groups'
import { useItemsStore } from '@/stores/items'
import { useListsStore } from '@/stores/lists'
import type { Group, List } from '@/types/api'

import { useOpenCounts } from './useOpenCounts'

/** A list a recipe can go on, with its household. */
export interface ListTarget {
  list: List
  group: Group
  /** The number of open items, or null while the store does not know them. */
  open: number | null
}

/** A household whose lists are not there: still loading, or that failed. */
export interface MissingLists {
  group: Group
  failed: boolean
}

/**
 * - `loading`: it is not known yet which list to preselect.
 * - `error`: there is no list to show, and something failed to load.
 * - `no-group`: the user is in no household.
 * - `no-list`: no household has an active list.
 * - `ready`: there are targets. Stays while there are any, also when a new
 *   household comes in and its lists are still loading.
 */
export type ListTargetsState = 'loading' | 'error' | 'no-group' | 'no-list' | 'ready'

export interface ListTargets {
  state: ComputedRef<ListTargetsState>
  /** The active lists of all households, in the order of the start page. */
  targets: ComputedRef<ListTarget[]>
  /** The targets the last recipes went to, newest first. */
  recent: ComputedRef<ListTarget[]>
  /** The households `targets` says nothing about, as their lists are not there. */
  missing: ComputedRef<MissingLists[]>
  /**
   * The ID of the list to start with, or null while there is none. Ask once
   * when the sheet opens: the list never changes on its own afterwards, or
   * the recipe might end up in the wrong household.
   */
  preselect(): string | null
  /** Call it when the sheet opens, and to try again. */
  load(): void
}

/**
 * The lists a recipe can go on (#460). The households and their lists are
 * usually there from the preload, but that only runs once the live
 * connection stands: started offline right on a recipe, nobody has read them
 * from the device yet. So load() loads what is missing, and the lists of
 * households that only come in later.
 */
export function useListTargets(): ListTargets {
  const groups = useGroupsStore()
  const lists = useListsStore()
  const items = useItemsStore()
  const { listsSettled } = useOpenCounts()

  // localStorage is not reactive, so load() reads it again.
  const recentIds = ref(recentTargets())
  const wanted = ref(false)

  const targets = computed<ListTarget[]>(() =>
    groups.groups.flatMap((group) =>
      lists.activeLists(group.id).map((list) => ({
        list,
        group,
        open: items.knows(list.id) ? items.openItems(list.id).length : null,
      })),
    ),
  )

  const recent = computed(() =>
    recentIds.value.flatMap((id) => targets.value.find(({ list }) => list.id === id) ?? []),
  )

  // Lists from the device count before the server answers, as everywhere. A
  // household stored without lists only once loading failed (#610).
  const missing = computed<MissingLists[]>(() =>
    groups.groups
      .filter(({ id }) => lists.listsOf(id).length === 0 && !listsSettled(id))
      .map((group) => ({ group, failed: lists.statusOf(group.id) === 'error' })),
  )

  const allSettled = computed(() => missing.value.every(({ failed }) => failed))

  // Whether preselect() would still say the same once everything is loaded.
  function canPreselect(): boolean {
    const lastUsed = recentIds.value[0]
    return allSettled.value || (lastUsed !== undefined && recent.value[0]?.list.id === lastUsed)
  }

  const state = computed<ListTargetsState>((previous) => {
    if (targets.value.length > 0) {
      return previous === 'ready' || canPreselect() ? 'ready' : 'loading'
    }
    if (groups.status === 'idle' || groups.status === 'loading') return 'loading'
    if (groups.groups.length === 0) return groups.status === 'error' ? 'error' : 'no-group'
    if (!allSettled.value) return 'loading'
    return missing.value.length > 0 ? 'error' : 'no-list'
  })

  function preselect(): string | null {
    if (state.value !== 'ready') return null
    const lastUsed = recent.value[0]
    if (lastUsed) return lastUsed.list.id
    // The very first time: the list opened last in the first household.
    const groupId = targets.value[0]!.group.id
    return listToOpen(groupId, lists.activeLists(groupId))?.id ?? null
  }

  function loadLists() {
    for (const { id } of groups.groups) {
      const status = lists.statusOf(id)
      if (status === 'idle' || status === 'error') void lists.load(id)
    }
  }

  function load() {
    wanted.value = true
    recentIds.value = recentTargets()
    if (groups.status === 'idle' || groups.status === 'error') void groups.load()
    loadLists()
  }

  // Households read from the device or joined after load(). Only new ones: a
  // failed household is tried again by the user, not in a loop.
  watch(
    () => (wanted.value ? groups.groups.filter(({ id }) => lists.statusOf(id) === 'idle') : []),
    (added) => {
      for (const { id } of added) void lists.load(id)
    },
  )

  return { state, targets, recent, missing, preselect, load }
}

/**
 * The targets that match the search: every word of it is in the name of the
 * list or of its household, without regard to case and accents. An empty
 * search matches all.
 */
export function searchTargets(targets: readonly ListTarget[], query: string): ListTarget[] {
  const words = fold(query).split(' ')
  return targets.filter(({ list, group }) => {
    const names = [fold(list.name), fold(group.name)]
    return words.every((word) => names.some((name) => name.includes(word)))
  })
}
