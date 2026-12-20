<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import BaseEmptyState from '@/components/base/BaseEmptyState.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'

// What an area of the recipes shows instead of tiles (PLAN "Zustände"):
// loading (skeleton tiles under "Rezepte laden …"), or empty, with the way
// to a first recipe. "emptyAll": no recipe anywhere; "emptyMine": none of
// the user's own, but some in other areas. The other areas' states (no
// household, nothing saved, offline, error) come with the areas (PR 5).
export type RecipeAreaState = 'loading' | 'emptyAll' | 'emptyMine'

const props = defineProps<{ state: RecipeAreaState }>()

// As many as fill two rows on a phone; the grid wraps them on wider screens.
const SKELETON_TILES = 4

const { t } = useI18n()

const empty = computed(() =>
  props.state === 'emptyAll'
    ? { title: t('recipes.area.empty.all'), action: t('recipes.area.empty.allAction') }
    : { title: t('recipes.area.empty.mine'), action: t('recipes.area.empty.mineAction') },
)
</script>

<template>
  <div v-if="state === 'loading'" class="loading-area">
    <BaseLoadingState :text="t('recipes.area.loading')" />
    <ul class="skeleton" aria-hidden="true">
      <li v-for="n in SKELETON_TILES" :key="n" class="skeleton-tile">
        <span class="skeleton-cover" />
        <span class="skeleton-line" />
        <span class="skeleton-line skeleton-line--short" />
      </li>
    </ul>
  </div>

  <BaseEmptyState v-else :title="empty.title">
    <template #icon><BaseIcon name="chefHat" :size="24" /></template>
    <RouterLink class="action press-sticker" :to="{ name: 'recipe-new' }">
      <BaseIcon name="plus" :size="20" :stroke-width="2.75" />
      {{ empty.action }}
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
