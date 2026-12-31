<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

import BaseEmptyState from '@/components/base/BaseEmptyState.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'

import { recipeAreaLocation, type RecipeArea } from './recipeAreas'

// What an area of the recipes shows instead of tiles (PLAN "Zustände"):
// - loading: skeleton tiles under "Rezepte laden …"; loadingOthers: the
//   same, but the own recipes are there and the collection still loads
//   ("Eigene da · Haushalte laden …", households and saved only);
// - empty, with the way on: emptyAll (no recipe anywhere), emptyMine (none
//   of the user's own), noHousehold, emptyHouseholds, emptySaved;
// - unreachable: households while offline, and saved if no saved recipe is on
//   the device, with the way to the own recipes, which are there (board
//   "rezepte-bereich2-a-offline").
// A failed load is the view's BaseLoadError: it needs the retry.
export type RecipeAreaState =
  | 'loading'
  | 'loadingOthers'
  | 'emptyAll'
  | 'emptyMine'
  | 'noHousehold'
  | 'emptyHouseholds'
  | 'emptySaved'
  | 'unreachable'

const props = defineProps<{
  state: RecipeAreaState
  /** The area that shows the state; names what loads or needs a connection. */
  area: RecipeArea
  /**
   * The collection was loaded. Only then "Meine" says that one can copy a
   * recipe of the households: before (offline) there may be none to open.
   */
  collectionKnown: boolean
}>()

// As many as fill two rows on a phone; the grid wraps them on wider screens.
const SKELETON_TILES = 4

const { t } = useI18n()

// The other areas than "mine"; only they load from the server.
const otherArea = computed(() => (props.area === 'mine' ? 'households' : props.area))

const loadingText = computed(() =>
  props.state === 'loadingOthers'
    ? t(`recipes.area.loadingOthers.${otherArea.value}`)
    : t('recipes.area.loading'),
)

interface Empty {
  title: string
  description?: string
  icon: IconName
  /** The way on; none where there is nothing to do yet. A plus for a new recipe. */
  action?: { text: string; to: RouteLocationRaw; plus: boolean }
}

const NEW_RECIPE: RouteLocationRaw = { name: 'recipe-new' }

const empty = computed<Empty | null>(() => {
  switch (props.state) {
    case 'emptyAll':
      return {
        title: t('recipes.area.empty.all'),
        icon: 'chefHat',
        action: { text: t('recipes.area.empty.allAction'), to: NEW_RECIPE, plus: true },
      }
    case 'emptyMine':
      return {
        title: t('recipes.area.empty.mine'),
        description: props.collectionKnown ? t('recipes.area.empty.mineText') : undefined,
        icon: 'chefHat',
        action: { text: t('recipes.area.empty.mineAction'), to: NEW_RECIPE, plus: true },
      }
    case 'noHousehold':
      return {
        title: t('recipes.area.empty.noHousehold'),
        icon: 'home',
        action: {
          text: t('recipes.area.empty.noHouseholdAction'),
          to: { name: 'home' },
          plus: false,
        },
      }
    case 'emptyHouseholds':
      return {
        title: t('recipes.area.empty.households'),
        description: t('recipes.area.empty.householdsText'),
        icon: 'home',
      }
    case 'emptySaved':
      return {
        title: t('recipes.area.empty.saved'),
        description: t('recipes.area.empty.savedText'),
        icon: 'bookmark',
      }
    default:
      return null
  }
})
</script>

<template>
  <div v-if="state === 'loading' || state === 'loadingOthers'" class="loading-area">
    <BaseLoadingState :text="loadingText" />
    <ul class="skeleton" aria-hidden="true">
      <li v-for="n in SKELETON_TILES" :key="n" class="skeleton-tile">
        <span class="skeleton-cover" />
        <span class="skeleton-line" />
        <span class="skeleton-line skeleton-line--short" />
      </li>
    </ul>
  </div>

  <!-- The card is the area's content and is read with it. role="status"
       is a hint only: a live region inserted already filled is often not
       announced (VoiceOver, NVDA). -->
  <div v-else-if="state === 'unreachable'" class="unreachable" role="status">
    <span class="badge"><BaseIcon name="cloudOff" :size="16" /> {{ t('offline.badge') }}</span>
    <p class="unreachable-title">{{ t(`recipes.area.unreachable.${otherArea}`) }}</p>
    <p class="unreachable-text">{{ t(`recipes.area.unreachable.${otherArea}Text`) }}</p>
    <RouterLink class="to-mine press-sticker" :to="recipeAreaLocation('mine')" replace>
      {{ t('recipes.area.unreachable.toMine') }}
      <BaseIcon name="chevronRight" :size="18" :stroke-width="2.75" />
    </RouterLink>
  </div>

  <BaseEmptyState v-else-if="empty" :title="empty.title" :description="empty.description">
    <template #icon><BaseIcon :name="empty.icon" :size="24" /></template>
    <RouterLink v-if="empty.action" class="action press-sticker" :to="empty.action.to">
      <BaseIcon v-if="empty.action.plus" name="plus" :size="20" :stroke-width="2.75" />
      {{ empty.action.text }}
    </RouterLink>
  </BaseEmptyState>
</template>

<style scoped>
.loading-area {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

/* The grid of the tiles (RecipesView), in shapes without content. */
.skeleton {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(var(--recipe-tile-min, 9.5rem), 100%), 1fr));
  gap: var(--recipe-tile-gap, var(--space-3));
  margin: 0;
  padding: 0;
  list-style: none;
}

.skeleton-tile {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.skeleton-cover,
.skeleton-line {
  display: block;
  background: var(--color-muted-bg);
  animation: pulse 1.4s ease-in-out infinite;
}

.skeleton-cover {
  aspect-ratio: 4 / 3;
  border-radius: 18px;
}

.skeleton-line {
  width: 80%;
  height: 0.875rem;
  border-radius: var(--radius-full);
}

.skeleton-line--short {
  width: 55%;
}

@keyframes pulse {
  50% {
    opacity: 0.5;
  }
}

@media (prefers-reduced-motion: reduce) {
  .skeleton-cover,
  .skeleton-line {
    animation: none;
  }
}

/* Board "rezepte-bereich2-a-offline": a dashed card with the dark badge
   (as BaseOfflineNotice), a title, the sentence and the way to "Meine". */
.unreachable {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 10px;
  padding: var(--space-4);
  border: var(--border-width-md) dashed var(--color-text-muted);
  border-radius: 20px;
  background: var(--color-surface);
  overflow-wrap: break-word;
}

.badge {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 32px;
  box-sizing: border-box;
  padding: 0 var(--space-3);
  border-radius: var(--radius-full);
  background: var(--color-offline-bg);
  color: var(--color-offline-text);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-heavy);
}

.unreachable p {
  margin: 0;
  max-width: 100%;
}

.unreachable-title {
  font-size: 1.1875rem;
  font-weight: var(--font-weight-black);
  line-height: 1.5rem;
}

.unreachable-text {
  color: var(--color-text-muted);
  font-size: 0.9375rem;
  font-weight: var(--font-weight-semibold);
  line-height: 1.3125rem;
}

.to-mine {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 48px;
  max-width: 100%;
  margin-top: 2px;
  box-sizing: border-box;
  padding: 0 18px;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-sticker);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-heavy);
  text-decoration: none;
  overflow-wrap: anywhere;
}

.action {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: var(--size-touch);
  box-sizing: border-box;
  padding: 0 var(--space-5) 0 var(--space-4);
  border: var(--border-width-md) solid var(--color-primary-contrast);
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
  text-decoration: none;
  overflow-wrap: anywhere;
}
</style>
