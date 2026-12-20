import { computed, onScopeDispose, ref, watch, type Ref, type WritableComputedRef } from 'vue'
import {
  isNavigationFailure,
  NavigationFailureType,
  useRouter,
  type LocationQueryRaw,
  type NavigationFailure,
  type RouteLocationRaw,
} from 'vue-router'

import {
  RECIPE_SEARCH_QUERY_KEY,
  recipeAreaLocation,
  type RecipeArea,
} from '@/components/recipes/recipeAreas'
import { retargetOverlayBackground } from '@/router/overlayReturn'
import { sortFor, type RecipeSort } from '@/services/recipeCollection'
import { trimSpace } from '@/services/recipeContent'

import { useInBackground } from './useBackgroundScope'

/** The sort of each area, on this device (a preference, not the user's data). */
export const RECIPE_SORTS_STORAGE_KEY = 'mitbringsel.recipeSorts'

/** The search reaches the address this long after the last keystroke. */
export const SEARCH_ADDRESS_DELAY_MS = 300

type StoredSorts = Partial<Record<RecipeArea, unknown>>

// localStorage can throw (blocked site data, some private modes). Without it
// every area starts with its first sort.
function readSorts(): StoredSorts {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(RECIPE_SORTS_STORAGE_KEY) ?? '{}')
    return typeof parsed === 'object' && parsed !== null ? (parsed as StoredSorts) : {}
  } catch {
    return {}
  }
}

function writeSorts(sorts: StoredSorts) {
  try {
    localStorage.setItem(RECIPE_SORTS_STORAGE_KEY, JSON.stringify(sorts))
  } catch {
    // Not remembered; see readSorts().
  }
}

export interface RecipeAreaState {
  /** The sort of the area, remembered per area on this device. */
  sort: WritableComputedRef<RecipeSort>
  /** The search as typed: the tiles follow it at once, the address 300 ms later. */
  search: Ref<string>
  /** The search, trimmed; empty for no search. */
  searchTerm: Readonly<Ref<string>>
  /** Puts a search still waiting for its 300 ms into the address now. */
  commitSearch: () => void
  /** Empties the search, in the address too. */
  clearSearch: () => void
  /** Another area with the same search (a hit notice), without a history entry. */
  areaWithSearch: (area: RecipeArea) => RouteLocationRaw
  /** What every entry of the area bar keeps of the query: not the search. */
  barQuery: Readonly<Ref<LocationQueryRaw>>
}

/**
 * The state of the recipes area that is not the collection (#285, PLAN
 * "Navigation und Zustand"): the sort per area on this device and the search
 * in the address (`?q=`, replaced, so back from a recipe brings it back).
 *
 * `area` and `q` are the view's props from the route (recipesViewProps), not
 * useRoute(): behind a desktop window the route is the window's. For the
 * same reason the address is written with router.replace only while the
 * page is the current route; behind a window the window's way back is moved
 * instead (retargetOverlayBackground), and a page on its way out writes
 * nothing.
 */
export function useRecipeArea(props: { area: () => RecipeArea; q: () => string }): RecipeAreaState {
  const router = useRouter()
  const inBackground = useInBackground()

  // ---- Sort ----

  const storedSorts = ref<StoredSorts>(readSorts())

  // An unknown or no longer offered stored value reads as the area's first
  // sort, so the menu and the list always agree.
  const sort = computed<RecipeSort>({
    get: () => sortFor(props.area(), storedSorts.value[props.area()]),
    set: (value) => {
      storedSorts.value = { ...storedSorts.value, [props.area()]: value }
      writeSorts(storedSorts.value)
    },
  })

  // ---- Search ----

  const search = ref(props.q())
  const searchTerm = computed(() => trimSpace(search.value))

  // The search the address holds, or is about to hold after a write. A new
  // `q` from the route that is not this one came from elsewhere (back and
  // forward, a hit notice) and replaces what is typed; the echo of the
  // view's own write does not, so typing on while it lands loses nothing.
  let inAddress = props.q()
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancelWrite() {
    clearTimeout(timer)
    timer = undefined
  }

  // Takes the route's `q` as the search, dropping a write still waiting.
  function followAddress(q: string) {
    inAddress = q
    cancelWrite()
    search.value = q
  }

  // A new area always brings its own `q`: the bar clears the search even
  // while it has not reached the address yet, and a hit notice carries it.
  // The echo rule only holds within the same area.
  watch([props.area, props.q], ([area, q], [oldArea]) => {
    if (area === oldArea && q === inAddress) return
    followAddress(q)
  })

  watch(search, () => {
    cancelWrite()
    timer = setTimeout(writeSearch, SEARCH_ADDRESS_DELAY_MS)
  })

  function searchQuery(term: string): LocationQueryRaw {
    return term === '' ? {} : { [RECIPE_SEARCH_QUERY_KEY]: term }
  }

  function writeSearch() {
    cancelWrite()
    const term = searchTerm.value
    if (term === inAddress) return
    inAddress = term
    const to = recipeAreaLocation(props.area(), searchQuery(term))
    if (inBackground.value) retargetOverlayBackground(router, to)
    else if (router.currentRoute.value.name === 'recipes')
      void router.replace(to).then((failure) => overtaken(failure, term))
  }

  // Another navigation overtook the write while it was on its way (a tap on
  // the bar or a tile right after the field let go): the address kept its
  // `q`, so the field takes it back. If that navigation brought a new area
  // or `q`, the watcher has taken it over already (inAddress moved on).
  function overtaken(failure: NavigationFailure | void | undefined, term: string) {
    const lost = NavigationFailureType.aborted | NavigationFailureType.cancelled
    if (isNavigationFailure(failure, lost) && inAddress === term) followAddress(props.q())
  }

  function commitSearch() {
    if (timer !== undefined) writeSearch()
  }

  function clearSearch() {
    search.value = ''
    writeSearch()
  }

  onScopeDispose(cancelWrite)

  return {
    sort,
    search,
    searchTerm,
    commitSearch,
    clearSearch,
    areaWithSearch: (area) => recipeAreaLocation(area, searchQuery(searchTerm.value)),
    // The filters (PR 7) stay; the search goes with a switch over the bar.
    barQuery: computed(() => ({})),
  }
}
