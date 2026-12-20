<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import AppFrame from '@/components/layout/AppFrame.vue'
import RecipeAreaNotice, { type RecipeAreaState } from '@/components/recipes/RecipeAreaNotice.vue'
import RecipeTile from '@/components/recipes/RecipeTile.vue'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { areaCounts, collectionAreas, sortEntries, sortOptions } from '@/services/recipeCollection'
import { draftChanges } from '@/services/recipeEditor'
import { useAuthStore } from '@/stores/auth'
import { useRecipesStore } from '@/stores/recipes'

// The recipes area (#285, PLAN "Rezepte-Bereich"), for now only "Meine":
// the own recipes and the drafts of this device as tiles, newest first.
// It shows what is stored here at once and syncs with the server in the
// background (online, where the server serves recipes, at most once a
// minute); a failed sync leaves the stored state, so "Meine" shows no
// network error. The bar with the other areas, search, sort and filter
// follow (PR 5–7).

const AREA = 'mine'

const { t, locale } = useI18n()
const auth = useAuthStore()
const recipes = useRecipesStore()
const { online } = useOnlineStatus()

const loaded = ref(false)

onMounted(async () => {
  // Never throws, and joins a sync that runs already (e.g. the one after
  // the socket's `ready`). Elsewhere the recipe routes answer 404.
  if (auth.recipesEnabled && online.value) void recipes.syncIfStale()
  try {
    await recipes.loadLocal()
  } finally {
    loaded.value = true
  }
})

const areas = computed(() =>
  collectionAreas({ mine: recipes.mine, collection: recipes.collection, draftChanges }),
)
const tiles = computed(() => sortEntries(areas.value[AREA], sortOptions(AREA)[0]!, locale.value))

// Loading only while nothing is known yet: entries held from earlier show
// at once, and a sync only keeps the skeleton up while there is nothing
// to show. "No recipes at all" only once the collection is loaded: it is
// held in memory only, so offline or after a failed sync it is empty
// although households may have recipes; "none of your own" is true then.
const notice = computed<RecipeAreaState | null>(() => {
  if (tiles.value.length > 0) return null
  if (!loaded.value || recipes.status === 'loading') return 'loading'
  const counts = areaCounts(areas.value)
  return recipes.collectionStatus === 'ready' && counts.households + counts.saved === 0
    ? 'emptyAll'
    : 'emptyMine'
})
</script>

<template>
  <AppFrame section="recipes">
    <div class="recipes">
      <!-- On the phone a green header with the way back; on the desktop the
           plain top of the page, as the sidebar holds the way back. -->
      <header class="head">
        <div class="head-row">
          <RouterLink class="back" :to="{ name: 'home' }">
            <span class="back-circle" aria-hidden="true">
              <BaseIcon name="arrowLeft" :size="18" :stroke-width="2.75" />
            </span>
            {{ t('recipes.area.start') }}
          </RouterLink>
          <h1 class="title">{{ t('recipes.area.heading.mine') }}</h1>
          <RouterLink class="new press-sticker" :to="{ name: 'recipe-new' }">
            <BaseIcon name="plus" :size="18" :stroke-width="2.75" />
            <span class="new-short">{{ t('recipes.area.newShort') }}</span>
            <span class="new-long">{{ t('recipes.new') }}</span>
          </RouterLink>
        </div>
      </header>

      <main class="content">
        <BaseOfflineNotice v-if="!online" class="offline" :text="t('recipes.list.offline')" />

        <RecipeAreaNotice v-if="notice" :state="notice" />

        <template v-else>
          <p class="count">{{ t('recipes.area.count', { count: tiles.length }) }}</p>
          <ul class="grid">
            <li v-for="entry in tiles" :key="entry.id">
              <RecipeTile :entry="entry" />
            </li>
          </ul>
          <p class="note">
            <BaseIcon class="note-icon" name="infoCircle" :size="16" />
            <span>{{ t('recipes.area.note.mine') }}</span>
          </p>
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
   accessible name is the text on screen. */
.new-long {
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
  padding: var(--space-2) var(--space-3) var(--space-8);
}

.offline {
  margin-top: var(--space-2);
}

.count {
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

  .head-row {
    grid-template-areas: 'title new';
    gap: var(--space-4);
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

  .new-short {
    display: none;
  }

  .new-long {
    display: inline;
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
