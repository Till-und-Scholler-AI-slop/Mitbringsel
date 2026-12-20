import {
  computed,
  onScopeDispose,
  ref,
  shallowRef,
  watch,
  type Ref,
  type WritableComputedRef,
} from 'vue'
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
import { filterKey, filterToQuery, type RecipeFilter } from '@/services/recipeFilter'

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
  /** The filter: the tiles and the address follow a change at once. */
  filter: Readonly<Ref<RecipeFilter>>
  /** Sets the filter, in the address too (with a search still waiting). */
  setFilter: (filter: RecipeFilter) => void
  /** Another area with the same search and filter (a hit notice), without a history entry. */
  areaWithSearch: (area: RecipeArea) => RouteLocationRaw
  /** What every entry of the area bar keeps of the query: the filter, not the search. */
  barQuery: Readonly<Ref<LocationQueryRaw>>
}

// The search and the filter as one value, to compare what the address
// holds with what the view wrote.
function addressKey(q: string, filter: RecipeFilter): string {
  return JSON.stringify([q, filterKey(filter)])
}

/**
 * The state of the recipes area that is not the collection (#285, PLAN
 * "Navigation und Zustand"): the sort per area on this device, and the
 * search and the filter in the address (`?q=`, `?diet=` …, replaced, so
 * back from a recipe brings them back).
 *
 * `area`, `q` and `filter` are the view's props from the route
 * (recipesViewProps), not useRoute(): behind a desktop window the route is
 * the window's. For the same reason the address is written with
 * router.replace only while the page is the current route; behind a window
 * the window's way back is moved instead (retargetOverlayBackground), and a
 * page on its way out writes nothing.
 *
 * Every write puts the whole query: area, search and filter. The bar keeps
 * the filter and drops the search; a hit notice keeps both.
 */
export function useRecipeArea(props: {
  area: () => RecipeArea
  q: () => string
  filter: () => RecipeFilter
}): RecipeAreaState {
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

  // ---- Search and filter in the address ----

  const search = ref(props.q())
  const searchTerm = computed(() => trimSpace(search.value))
  const filter = shallowRef(props.filter())

  // Search and filter as the address holds them, or is about to hold after
  // a write. A new query from the route that is not this one came from
  // elsewhere (back and forward, a hit notice) and replaces what is typed
  // and chosen; the echo of the view's own write does not, so typing on
  // while it lands loses nothing.
  const routeKey = () => addressKey(props.q(), props.filter())
  let inAddress = routeKey()
  let timer: ReturnType<typeof setTimeout> | undefined

  function cancelWrite() {
    clearTimeout(timer)
    timer = undefined
  }

  // Takes the route's search and filter, dropping a write still waiting.
  function followAddress() {
    inAddress = routeKey()
    cancelWrite()
    search.value = props.q()
    filter.value = props.filter()
  }

  // A new area always brings its own query: the bar clears the search even
  // while it has not reached the address yet, and a hit notice carries it.
  // The echo rule only holds within the same area.
  watch([props.area, routeKey], ([area, key], [oldArea]) => {
    if (area === oldArea && key === inAddress) return
    followAddress()
  })

  watch(search, () => {
    cancelWrite()
    timer = setTimeout(writeAddress, SEARCH_ADDRESS_DELAY_MS)
  })

  // The query of the search and filter, without the area.
  function addressQuery(term: string, f: RecipeFilter): LocationQueryRaw {
    return { ...(term === '' ? {} : { [RECIPE_SEARCH_QUERY_KEY]: term }), ...filterToQuery(f) }
  }

  function writeAddress() {
    cancelWrite()
    const term = searchTerm.value
    const key = addressKey(term, filter.value)
    if (key === inAddress) return
    inAddress = key
    const to = recipeAreaLocation(props.area(), addressQuery(term, filter.value))
    if (inBackground.value) retargetOverlayBackground(router, to)
    else if (router.currentRoute.value.name === 'recipes')
      void router.replace(to).then((failure) => overtaken(failure, key))
  }

  // Another navigation overtook the write while it was on its way (a tap on
  // the bar or a tile right after the field let go): the address kept its
  // query, so the field and the filter take it back. If that navigation
  // brought a new area or query, the watcher has taken it over already
  // (inAddress moved on).
  function overtaken(failure: NavigationFailure | void | undefined, key: string) {
    const lost = NavigationFailureType.aborted | NavigationFailureType.cancelled
    if (isNavigationFailure(failure, lost) && inAddress === key) followAddress()
  }

  function commitSearch() {
    if (timer !== undefined) writeAddress()
  }

  function clearSearch() {
    search.value = ''
    writeAddress()
  }

  function setFilter(next: RecipeFilter) {
    filter.value = next
    writeAddress()
  }

  onScopeDispose(cancelWrite)

  return {
    sort,
    search,
    searchTerm,
    commitSearch,
    clearSearch,
    filter,
    setFilter,
    areaWithSearch: (area) =>
      recipeAreaLocation(area, addressQuery(searchTerm.value, filter.value)),
    // The filter stays; the search goes with a switch over the bar.
    barQuery: computed(() => filterToQuery(filter.value)),
  }
}
