<script setup lang="ts">
import { computed, onMounted, ref, toRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseLoadError from '@/components/base/BaseLoadError.vue'
import AppFrame from '@/components/layout/AppFrame.vue'
import RecipeAreaBar from '@/components/recipes/RecipeAreaBar.vue'
import RecipeAreaNotice, { type RecipeAreaState } from '@/components/recipes/RecipeAreaNotice.vue'
import RecipeTile from '@/components/recipes/RecipeTile.vue'
import type { RecipeArea } from '@/components/recipes/recipeAreas'
import { useErrorMessage } from '@/composables/useErrorMessage'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import {
  areaCounts,
  collectionAreas,
  sortEntries,
  sortOptions,
  type CollectionEntry,
} from '@/services/recipeCollection'
import { draftChanges } from '@/services/recipeEditor'
import { useAuthStore } from '@/stores/auth'
import { useGroupsStore } from '@/stores/groups'
import { useRecipesStore } from '@/stores/recipes'

// The recipes area (#285, PLAN "Rezepte-Bereich"): the areas "Meine"
// (own recipes and drafts of this device), "Haushalte" and "Gemerkt" (the
// collection, in memory only) as tiles, newest first, with the area bar.
// The area is in the address (`?area=`), so reloading and coming back from
// a recipe keep it. "Meine" shows what is stored here at once and never a
// network error; the other two need the server: offline they say so, and a
// failed sync shows the last collection known with the error, or the error
// alone. Opening the page or another area syncs in the background (online,
// where the server serves recipes, at most once a minute, always after a
// failed sync). Search, sort and filter follow (PR 6–7).
//
// The route hands the area over as a prop (recipesViewProps): behind a
// desktop window (settings, manage household) useRoute() gives the
// window's route. Search and filters (PR 6–7) come as props the same way.

const props = defineProps<{ area: RecipeArea }>()

const { t, locale } = useI18n()
const auth = useAuthStore()
const groups = useGroupsStore()
const recipes = useRecipesStore()
const { online } = useOnlineStatus()

const area = toRef(() => props.area)
const loaded = ref(false)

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

const areas = computed(() =>
  collectionAreas({ mine: recipes.mine, collection: recipes.collection, draftChanges }),
)
const counts = computed(() => areaCounts(areas.value))
const tiles = computed<CollectionEntry[]>(() =>
  sortEntries(areas.value[area.value], sortOptions(area.value)[0]!, locale.value),
)

// The collection was answered at least once: it is held in memory only, so
// before that (offline, first start) households and saved are not known.
const collectionKnown = computed(
  () => recipes.collectionStatus === 'ready' || recipes.collection.length > 0,
)

/** Households and saved need the server; offline they are out of reach. */
const unreachable = computed<RecipeArea[]>(() => (online.value ? [] : ['households', 'saved']))

/** The counts of the bar (desktop): only what is known and can be opened. */
const barCounts = computed(() => {
  const known: Partial<Record<RecipeArea, number>> = {}
  if (loaded.value || counts.value.mine > 0) known.mine = counts.value.mine
  if (online.value && collectionKnown.value) {
    known.households = counts.value.households
    known.saved = counts.value.saved
  }
  return known
})

// "Meine": loading only while nothing is known yet: entries held from
// earlier show at once, and a sync only keeps the skeleton up while there
// is nothing to show. "No recipes at all" only once the collection is
// known; "none of your own" is true before.
function mineNotice(): RecipeAreaState | null {
  if (tiles.value.length > 0) return null
  if (!loaded.value || recipes.status === 'loading') return 'loading'
  const { households, saved } = counts.value
  return recipes.collectionStatus === 'ready' && households + saved === 0 ? 'emptyAll' : 'emptyMine'
}

// Households and saved: offline out of reach, even with entries in memory
// (their read pages do not open offline). Loading while the collection is
// not known yet, empty once it is. A failure is `failed`, not a notice.
function otherNotice(other: 'households' | 'saved'): RecipeAreaState | null {
  if (!online.value) return 'unreachable'
  if (tiles.value.length > 0 || recipes.collectionStatus === 'error') return null
  if (!collectionKnown.value) return counts.value.mine > 0 ? 'loadingOthers' : 'loading'
  if (other === 'saved') return 'emptySaved'
  const noHousehold = groups.status === 'ready' && groups.groups.length === 0
  return noHousehold ? 'noHousehold' : 'emptyHouseholds'
}

const notice = computed(() => (area.value === 'mine' ? mineNotice() : otherNotice(area.value)))

// The last sync failed: households and saved show the error with "Retry"
// (above the last collection known, if there is one). "Meine" shows the
// device's state without an error.
const failed = computed(
  () => area.value !== 'mine' && online.value && recipes.collectionStatus === 'error',
)
const failedText = useErrorMessage(() => recipes.errorCode)

function retry() {
  void recipes.sync()
}
</script>

<template>
  <AppFrame section="recipes" bottom-bar>
    <div class="recipes">
      <!-- On the phone a green header with the way back and the area's
           title; on the desktop the plain top of the page, as the sidebar
           holds the way back and the bar below names the area. -->
      <header class="head">
        <div class="head-row">
          <RouterLink class="back" :to="{ name: 'home' }">
            <span class="back-circle" aria-hidden="true">
              <BaseIcon name="arrowLeft" :size="18" :stroke-width="2.75" />
            </span>
            {{ t('recipes.area.start') }}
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
        <RecipeAreaBar :current="area" :unreachable="unreachable" :counts="barCounts" />
      </div>

      <main class="content">
        <RecipeAreaNotice v-if="notice" :state="notice" :area="area" />

        <template v-else>
          <BaseLoadError
            v-if="failed"
            :title="t(`recipes.area.loadFailed.${area}`)"
            :message="failedText"
            @retry="retry"
          />
          <template v-if="tiles.length > 0">
            <p class="total">{{ t('recipes.area.count', { count: tiles.length }) }}</p>
            <ul class="grid">
              <li v-for="entry in tiles" :key="entry.id">
                <RecipeTile :entry="entry" />
              </li>
            </ul>
            <p class="note">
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
