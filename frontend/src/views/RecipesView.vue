<script setup lang="ts">
import { computed, nextTick, onMounted, onUnmounted, ref, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseLoadError from '@/components/base/BaseLoadError.vue'
import AppFrame from '@/components/layout/AppFrame.vue'
import RecipeAreaBar from '@/components/recipes/RecipeAreaBar.vue'
import RecipeAreaNotice, { type RecipeAreaState } from '@/components/recipes/RecipeAreaNotice.vue'
import RecipeFilterChips from '@/components/recipes/RecipeFilterChips.vue'
import RecipeFilterSheet from '@/components/recipes/RecipeFilterSheet.vue'
import RecipeNoResults from '@/components/recipes/RecipeNoResults.vue'
import RecipeSearchRow from '@/components/recipes/RecipeSearchRow.vue'
import RecipeTile from '@/components/recipes/RecipeTile.vue'
import type { RecipeArea } from '@/components/recipes/recipeAreas'
import type { SortMenuOption } from '@/components/recipes/sortMenuOption'
import { useErrorMessage } from '@/composables/useErrorMessage'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { useRecipeArea } from '@/composables/useRecipeArea'
import {
  areaCounts,
  collectionAreas,
  otherAreasWithHits,
  searchEntries,
  sortEntries,
  sortOptions,
  type RecipeSort,
} from '@/services/recipeCollection'
import { draftChanges } from '@/services/recipeEditor'
import {
  activeChips,
  emptyFilter,
  filterSuggestions,
  matcherFor,
  withoutChip,
  type FilterChip,
  type RecipeFilter,
} from '@/services/recipeFilter'
import { useAuthStore } from '@/stores/auth'
import { useGroupsStore } from '@/stores/groups'
import { useRecipesStore } from '@/stores/recipes'

// The recipes area (#285, PLAN "Rezepte-Bereich"): the areas "Meine"
// (own recipes and drafts of this device), "Haushalte" (the collection, in
// memory only) and "Gemerkt" as tiles, with the area bar, the search and
// the sort and the filter (useRecipeArea). Area, search and filter are in
// the address (`?area=`, `?q=`, `?diet=` …), so reloading and coming back
// from a recipe keep them; the sort is remembered per area on this device.
// "Meine" shows what is stored here at once and never a network error.
// "Haushalte" needs the server and says so offline. "Gemerkt" shows the
// collection too, but offline and until it is known the copies on this
// device (#652); offline it only says that it needs the server if there are
// none. A failed sync shows both with the error above what is known, or the
// error alone. Opening the
// page or another area syncs in the background (online, where the server
// serves recipes, at most once a minute, always after a failed sync).
//
// The route hands area, search and filter over as props
// (recipesViewProps): behind a desktop window (settings, manage household)
// useRoute() gives the window's route.

const props = withDefaults(
  defineProps<{
    area: RecipeArea
    /** The search in the address; empty without one. */
    q?: string
    /** The filter in the address. */
    filter?: RecipeFilter
  }>(),
  { q: '', filter: emptyFilter },
)

const { t, locale } = useI18n()
const auth = useAuthStore()
const groups = useGroupsStore()
const recipes = useRecipesStore()
const { online } = useOnlineStatus()

const area = toRef(() => props.area)
const loaded = ref(false)
const sortOpen = ref(false)
const filterOpen = ref(false)
const searchRow = ref<{ focusFilter: () => void } | null>(null)
const {
  sort,
  search,
  searchTerm,
  commitSearch,
  clearSearch,
  filter,
  setFilter,
  areaWithSearch,
  barQuery,
} = useRecipeArea({ area: () => props.area, q: () => props.q, filter: () => props.filter })

// Never throws, and joins a sync that runs already (e.g. the one after
// the socket's `ready`). Elsewhere the recipe routes answer 404.
function syncIfStale() {
  if (auth.recipesEnabled && online.value) void recipes.syncIfStale()
}

onMounted(async () => {
  syncIfStale()
  try {
    await recipes.loadLocal()
  } finally {
    loaded.value = true
  }
})

// Switching areas keeps this view: opening one asks again as the page
// does, e.g. after a failed sync.
watch(area, syncIfStale)

// The collection was answered at least once: it is held in memory only, so
// before that (offline, first start) households are not known, and of the
// saved ones only the copies on this device.
const collectionKnown = computed(
  () => recipes.collectionStatus === 'ready' || recipes.collection.length > 0,
)

// Offline also with a collection in memory: only the copies open then.
const savedCopies = computed(() =>
  online.value && collectionKnown.value ? null : recipes.savedOnDevice,
)

const areas = computed(() =>
  collectionAreas({
    mine: recipes.mine,
    collection: recipes.collection,
    savedCopies: savedCopies.value,
    draftChanges,
  }),
)
const counts = computed(() => areaCounts(areas.value))
// The area's entries before the search: they decide its notices.
const entries = computed(() => areas.value[area.value])
// Sorted only when the sort or the entries change; the search keeps the order.
const sorted = computed(() => sortEntries(entries.value, sort.value, locale.value))
// The search, then the filter: the sheet counts its copy among the hits of
// the search, and the suggestions drop one filter from them.
const searched = computed(() => searchEntries(sorted.value, searchTerm.value))
const matches = computed(() => matcherFor(filter.value))
const results = computed(() => searched.value.filter((r) => matches.value(r.entry)))
const searching = computed(() => searchTerm.value !== '')
const chips = computed(() => activeChips(filter.value))
const filtering = computed(() => chips.value.length > 0)
/** A search or a filter narrows the area: hits instead of the whole area. */
const narrowed = computed(() => searching.value || filtering.value)

// The sheet counts its copy among the hits of the search.
function countOf(next: RecipeFilter): number {
  const keep = matcherFor(next)
  return searched.value.filter((r) => keep(r.entry)).length
}

// The focus goes to the filter button where its place is gone (the last
// chip, a suggestion, "reset all").
function focusFilter() {
  void nextTick(() => searchRow.value?.focusFilter())
}

function removeChip(chip: FilterChip) {
  setFilter(withoutChip(filter.value, chip))
}

function dropFilter(chip: FilterChip) {
  removeChip(chip)
  focusFilter()
}

function resetFilters() {
  setFilter(emptyFilter())
  focusFilter()
}

// The texts of the sort menu; "lastSaved" reads "Zuletzt gemerkt".
const SORT_TEXTS: Record<RecipeSort, string> = {
  newest: 'newest',
  lastSaved: 'recentlySaved',
  title: 'title',
  fastest: 'fastest',
}
const sortMenuOptions = computed<SortMenuOption<RecipeSort>[]>(() =>
  sortOptions(area.value).map((value) => {
    const key = `recipes.sort.options.${SORT_TEXTS[value]}`
    return {
      value,
      label: t(`${key}.label`),
      short: t(`${key}.short`),
      description: t(`${key}.description`),
    }
  }),
)

/**
 * What is out of reach offline: households, and saved if this device was read
 * and has no copy.
 */
const unreachable = computed<RecipeArea[]>(() => {
  if (online.value) return []
  const noCopies = loaded.value && counts.value.saved === 0
  return noCopies ? ['households', 'saved'] : ['households']
})

/**
 * The counts of the bar (desktop): only what is known and can be opened. As
 * long as "saved" shows the copies, their number, but no 0: that would say
 * that nothing is saved.
 */
const barCounts = computed(() => {
  const known: Partial<Record<RecipeArea, number>> = {}
  if (loaded.value || counts.value.mine > 0) known.mine = counts.value.mine
  if (online.value && collectionKnown.value) known.households = counts.value.households
  if (!savedCopies.value || counts.value.saved > 0) known.saved = counts.value.saved
  return known
})

// "Meine": loading only while nothing is known yet: entries held from
// earlier show at once, and a sync only keeps the skeleton up while there
// is nothing to show. "No recipes at all" only once the collection is
// known; "none of your own" is true before.
function mineNotice(): RecipeAreaState | null {
  if (entries.value.length > 0) return null
  if (!loaded.value || recipes.status === 'loading') return 'loading'
  // Not the counts: offline a saved recipe may have no copy here.
  const others = recipes.collection.some((s) => !s.relations.includes('mine'))
  return recipes.collectionStatus === 'ready' && !others ? 'emptyAll' : 'emptyMine'
}

// Households: offline out of reach, even with entries in memory (their read
// pages do not open offline). Saved: only without a copy on this device.
// Loading while the collection is not known yet, empty once it is. A failure
// is `failed`, not a notice.
function otherNotice(other: 'households' | 'saved'): RecipeAreaState | null {
  if (!online.value) {
    if (other === 'households') return 'unreachable'
    if (entries.value.length > 0) return null
    return loaded.value ? 'unreachable' : 'loading'
  }
  if (entries.value.length > 0 || recipes.collectionStatus === 'error') return null
  if (!collectionKnown.value) return counts.value.mine > 0 ? 'loadingOthers' : 'loading'
  if (other === 'saved') return 'emptySaved'
  const noHousehold = groups.status === 'ready' && groups.groups.length === 0
  return noHousehold ? 'noHousehold' : 'emptyHouseholds'
}

const notice = computed(() => (area.value === 'mine' ? mineNotice() : otherNotice(area.value)))

// An area with nothing in it, as opposed to loading or out of reach: a
// search there still leads to the other areas with hits.
const EMPTY_STATES: readonly RecipeAreaState[] = [
  'emptyAll',
  'emptyMine',
  'noHousehold',
  'emptyHouseholds',
  'emptySaved',
]
const empty = computed(() => notice.value !== null && EMPTY_STATES.includes(notice.value))

// The last sync failed: households and saved show the error with "Retry"
// (above the last collection known or the copies of the saved ones, if there
// are any). "Meine" shows the device's state without an error.
const failed = computed(
  () => area.value !== 'mine' && online.value && recipes.collectionStatus === 'error',
)
const failedText = useErrorMessage(() => recipes.errorCode)

function retry() {
  void recipes.sync()
}

const areaName = computed(() => t(`recipes.area.${area.value}`))

// "14 Rezepte" without a search or filter, "3 Treffer in „Meine“" with a
// search, "2 Treffer in „Meine“, gefiltert" with filters.
const totalText = computed(() => {
  const count = results.value.length
  const named = { count, area: areaName.value }
  if (filtering.value) return t('recipes.filter.hits', named, count)
  if (searching.value) return t('recipes.search.hits', named, count)
  return t('recipes.area.count', { count }, count)
})

// No hits here: the other areas with hits for the same search and filter,
// only those that can be opened now (`unreachable`).
const otherHits = computed(() =>
  narrowed.value && results.value.length === 0
    ? otherAreasWithHits(areas.value, area.value, searchTerm.value, matches.value).filter(
        (hits) => !unreachable.value.includes(hits.area),
      )
    : [],
)

// No hits with filters: up to two filters whose removal alone brings hits
// in this area and search.
const suggestions = computed(() =>
  filtering.value && results.value.length === 0
    ? filterSuggestions(
        searched.value.map((r) => r.entry),
        filter.value,
      )
    : [],
)

// The number of hits for screen readers, 1 s after the last change, so
// typing a word is not read out letter by letter. Only while a search or a
// filter narrows the tiles or an empty area; without both the region is
// empty.
const ANNOUNCE_DELAY_MS = 1000
const announced = ref('')
let announceTimer: ReturnType<typeof setTimeout> | undefined
watch(
  () => (narrowed.value && (notice.value === null || empty.value) ? totalText.value : ''),
  (text) => {
    clearTimeout(announceTimer)
    if (text === '') announced.value = ''
    else announceTimer = setTimeout(() => (announced.value = text), ANNOUNCE_DELAY_MS)
  },
)
onUnmounted(() => clearTimeout(announceTimer))
</script>

<template>
  <AppFrame section="recipes" bottom-bar>
    <div class="recipes">
      <!-- On the phone a green header with the way back and the area's
           title; on the desktop the plain top of the page, as the sidebar
           holds the way back and the bar below names the area. -->
      <header class="head">
        <div class="head-row">
          <!-- The label keeps the name where only the arrow shows. -->
          <RouterLink class="back" :to="{ name: 'home' }" :aria-label="t('recipes.area.start')">
            <span class="back-circle" aria-hidden="true">
              <BaseIcon name="arrowLeft" :size="18" :stroke-width="2.75" />
            </span>
            <span class="back-word">{{ t('recipes.area.start') }}</span>
          </RouterLink>
          <!-- One heading, one visible name: the other one is display: none. -->
          <h1 class="title">
            <span class="title-area">{{ t(`recipes.area.heading.${area}`) }}</span>
            <span class="title-all">{{ t('recipes.area.heading.all') }}</span>
          </h1>
          <RouterLink class="new press-sticker" :to="{ name: 'recipe-new' }">
            <BaseIcon name="plus" :size="18" :stroke-width="2.75" />
            <span class="new-short">{{ t('recipes.area.newShort') }}</span>
            <span class="new-long">{{ t('recipes.new') }}</span>
          </RouterLink>
        </div>
      </header>

      <!-- Phone: fixed at the bottom of the screen; desktop: above the grid. -->
      <div class="bar-row">
        <RecipeAreaBar
          :current="area"
          :query="barQuery"
          :unreachable="unreachable"
          :counts="barCounts"
        />
      </div>

      <!-- Sticks below the header while the tiles scroll (not on low windows). -->
      <!-- Phone: the page dims behind the open sort menu, the row stays light. -->
      <div v-if="sortOpen" class="dim" aria-hidden="true" />
      <div class="search" :class="{ 'search--menu': sortOpen }">
        <RecipeSearchRow
          ref="searchRow"
          v-model="search"
          v-model:sort="sort"
          v-model:sort-open="sortOpen"
          :area="area"
          :sort-options="sortMenuOptions"
          :filter-count="chips.length"
          :filter-open="filterOpen"
          @commit="commitSearch"
          @clear="clearSearch"
          @filter="filterOpen = true"
        />
        <!-- Below the row and sticking with it (board "filter-aktiv"). -->
        <RecipeFilterChips
          :chips="chips"
          @remove="removeChip"
          @clear-all="setFilter(emptyFilter())"
          @leave="focusFilter"
        />
      </div>
      <RecipeFilterSheet
        v-model:open="filterOpen"
        :filter="filter"
        :count-of="countOf"
        @apply="setFilter"
      />
      <p class="sr-only" role="status">{{ announced }}</p>

      <main class="content">
        <template v-if="notice">
          <RecipeAreaNotice :state="notice" :area="area" :collection-known="collectionKnown" />
          <RecipeNoResults
            v-if="empty && otherHits.length > 0"
            :query="searchTerm"
            :area="area"
            :others="otherHits"
            :location-of="areaWithSearch"
            elsewhere-only
          />
        </template>

        <template v-else>
          <BaseLoadError
            v-if="failed"
            :title="t(`recipes.area.loadFailed.${area}`)"
            :message="failedText"
            @retry="retry"
          />
          <template v-if="entries.length > 0">
            <p class="total">{{ totalText }}</p>
            <ul v-if="results.length > 0" class="grid">
              <li v-for="result in results" :key="result.entry.id">
                <RecipeTile :entry="result.entry" :hit="result.hit" :query="searchTerm" />
              </li>
            </ul>
            <RecipeNoResults
              v-else
              :query="searchTerm"
              :area="area"
              :others="otherHits"
              :location-of="areaWithSearch"
              :filter-count="chips.length"
              :suggestions="suggestions"
              @drop="dropFilter"
              @reset="resetFilters"
            />
            <!-- The note is about the whole area: not with a search, and
                 not without tiles; with filters alone as on the board. -->
            <p v-if="!searching && results.length > 0" class="note">
              <BaseIcon class="note-icon" name="infoCircle" :size="16" />
              <span>{{ t(`recipes.area.note.${area}`) }}</span>
            </p>
          </template>
        </template>
      </main>
    </div>
  </AppFrame>
</template>

<style scoped>
.recipes {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  min-height: 100dvh;
}

.head {
  /* Above the search row's cover of the safe area (.search::before). */
  position: relative;
  z-index: 3;
  container-type: inline-size;
  padding: calc(10px + env(safe-area-inset-top)) var(--space-3) var(--space-4);
  border-radius: 0 0 var(--radius-xl) var(--radius-xl);
  background: var(--color-brand);
  color: var(--color-on-brand);
}

/* Phone: the way back and "Neu" in the first row, the title below. */
.head-row {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  grid-template-areas:
    'back new'
    'title title';
  align-items: center;
  gap: var(--space-2);
}

.back {
  grid-area: back;
  justify-self: start;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 44px;
  padding: 0 10px 0 var(--space-1);
  border-radius: var(--radius-full);
  color: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-heavy);
  text-decoration: none;
}

.back-circle {
  flex: none;
  display: grid;
  place-items: center;
  width: 36px;
  height: 36px;
  box-sizing: border-box;
  border: var(--border-width-sm) solid currentColor;
  border-radius: var(--radius-full);
}

/* A narrow header, as with a very large font on a small phone: the word
   would run under "Neu", so only the arrow stays. A 390 px phone at 200 %
   (10.7rem) has room for both. */
@container (width < 10.5rem) {
  .back {
    padding: 0 var(--space-1);
  }

  .back-word {
    display: none;
  }
}

.title {
  grid-area: title;
  margin: 0;
  min-width: 0;
  padding: 0 var(--space-1);
  font-size: 1.75rem;
  font-weight: var(--font-weight-display);
  line-height: 2.125rem;
  letter-spacing: -0.025em;
  overflow-wrap: break-word;
}

.new {
  grid-area: new;
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  min-height: 44px;
  box-sizing: border-box;
  padding: 0 var(--space-4) 0 var(--space-3);
  border: var(--border-width-sm) solid var(--color-primary-contrast);
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
  text-decoration: none;
}

/* One link, one visible name: the other one is display: none, so the
   accessible name is the text on screen. The same for the heading. */
.new-long,
.title-all {
  display: none;
}

/* The search row, on the page's color so the tiles scroll away behind it. */
.search {
  z-index: 2;
  padding: var(--space-3) var(--space-3) var(--space-1);
  background: var(--color-bg);
}

/* Sticky only where the window is high enough (not a phone on its side):
   below the safe area (notch), which ::before covers once the header has
   scrolled away; before that the header lies over it. */
@media (min-height: 32rem) {
  .search {
    position: sticky;
    top: env(safe-area-inset-top);
  }

  .search::before {
    content: '';
    position: absolute;
    bottom: 100%;
    left: 0;
    right: 0;
    height: env(safe-area-inset-top);
    background: var(--color-bg);
  }

  /* Above the header while the menu is open: the cover would lie on it. */
  .search--menu::before {
    display: none;
  }
}

/* Behind the open sort menu (board "rezepte-bereich3-sortieren"): over the
   header, the tiles and the area bar (5), below the search row. A press on
   it only closes the menu (RecipeSortMenu). */
.dim {
  position: fixed;
  inset: 0;
  z-index: 6;
  background: var(--color-menu-dim);
}

.search--menu {
  z-index: 7;
}

.content {
  /* The grid of the tiles; RecipeAreaNotice draws its skeleton with it. */
  --recipe-tile-min: 9.5rem;
  --recipe-tile-gap: 18px var(--space-3);

  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 10px;
  width: 100%;
  box-sizing: border-box;
  /* Room for the area bar fixed below (RecipeAreaBar), which sits on the
     safe area; the content scrolls behind the bar. */
  padding: var(--space-2) var(--space-3)
    calc(var(--space-8) + var(--size-recipe-area-bar) + env(safe-area-inset-bottom));
}

.total {
  margin: 0;
  padding: var(--space-1) 6px 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  line-height: 1.25rem;
}

/* Two columns on a phone, one where it gets narrow (200 % text). */
.grid {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(var(--recipe-tile-min), 100%), 1fr));
  gap: var(--recipe-tile-gap);
  align-items: start;
  margin: 0;
  padding: 0;
  list-style: none;
}

.grid > li {
  min-width: 0;
}

.note {
  display: flex;
  gap: var(--space-2);
  margin: var(--space-1) 6px 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  line-height: 1.1875rem;
}

.note-icon {
  flex: none;
  margin-top: 1px;
}

.note > span {
  min-width: 0;
  overflow-wrap: break-word;
}

@media (min-width: 48rem) {
  /* The desktop board keeps the page light behind the menu. */
  .dim {
    display: none;
  }

  /* The page top on the desktop: no green, no way back. */
  .head {
    width: 100%;
    max-width: 70rem;
    box-sizing: border-box;
    margin: 0 auto;
    padding: 2.5rem var(--space-8) 0;
    border-radius: 0;
    background: none;
    color: var(--color-text);
  }

  /* Title and "Neues Rezept" in a row; with large text the button goes
     below the title instead of breaking "Rezepte" in the middle. */
  .head-row {
    display: flex;
    flex-wrap: wrap;
    justify-content: space-between;
    gap: var(--space-2) var(--space-4);
  }

  .title {
    flex: 1 1 auto;
  }

  .back {
    display: none;
  }

  .title {
    padding: 0;
    font-size: 2.625rem;
    font-weight: var(--font-weight-black);
    line-height: 3rem;
    letter-spacing: -0.03em;
  }

  .new {
    gap: var(--space-2);
    min-height: 52px;
    padding: 0 22px 0 var(--space-4);
    border-width: var(--border-width-md);
    font-size: var(--font-size-button-lg);
  }

  .new-short,
  .title-area {
    display: none;
  }

  .new-long,
  .title-all {
    display: inline;
  }

  /* The bar in the flow, between the title and the grid. */
  .bar-row {
    width: 100%;
    max-width: 70rem;
    box-sizing: border-box;
    margin: 0 auto;
    padding: var(--space-5) var(--space-8) 0;
  }

  .search {
    width: 100%;
    max-width: 70rem;
    box-sizing: border-box;
    margin: 0 auto;
    padding: 18px var(--space-8) var(--space-1);
  }

  .content {
    --recipe-tile-gap: var(--space-7) var(--space-5);

    max-width: 70rem;
    margin: 0 auto;
    gap: var(--space-4);
    padding: var(--space-5) var(--space-8) 3.5rem;
  }
}

/* The tiles of the desktop board (210px) only where four fit next to the
   sidebar; narrower, the phone's size keeps two columns. */
@media (min-width: 80rem) {
  .content {
    --recipe-tile-min: 13.125rem;
  }
}
</style>
