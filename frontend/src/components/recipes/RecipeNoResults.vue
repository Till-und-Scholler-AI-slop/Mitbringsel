<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import type { AreaHits } from '@/services/recipeCollection'

import type { RecipeArea } from './recipeAreas'

// A search without hits in the area (board "rezepte-bereich3-keine-treffer",
// without "search the catalog"): what was searched where, and below the
// other areas with hits for the same search, each a way there that keeps the
// search. The filters (PR 7) add their own sentence and suggestions here.
// Below the empty state of an empty area only the other areas show: the
// state already says why there is nothing.
defineProps<{
  /** The search, trimmed. */
  query: string
  area: RecipeArea
  /** The other areas with hits that can be opened now (otherAreasWithHits). */
  others: readonly AreaHits[]
  /** Where a hit notice leads: the area with the same search. */
  locationOf: (area: RecipeArea) => RouteLocationRaw
  /** Only the other areas, without "nothing found" (an empty area). */
  elsewhereOnly?: boolean
}>()

const { t } = useI18n()
const othersId = useId()
</script>

<template>
  <div class="no-results">
    <div v-if="!elsewhereOnly" class="box">
      <h2 class="title">{{ t('recipes.search.nothing', { query }) }}</h2>
      <p class="hint">
        {{ t('recipes.search.nothingHint', { area: t(`recipes.area.${area}`) }) }}
      </p>
    </div>
    <section v-if="others.length > 0" class="others" :aria-labelledby="othersId">
      <h3 :id="othersId" class="others-title">{{ t('recipes.search.elsewhere') }}</h3>
      <ul class="others-list">
        <li v-for="other in others" :key="other.area">
          <!-- Another area replaces the history entry, as the bar does. -->
          <RouterLink class="other press-sticker" :to="locationOf(other.area)" replace>
            <span class="other-text">{{
              t(
                'recipes.search.inArea',
                { area: t(`recipes.area.${other.area}`), count: other.count },
                other.count,
              )
            }}</span>
            <BaseIcon name="chevronRight" :size="18" :stroke-width="2.75" />
          </RouterLink>
        </li>
      </ul>
    </section>
  </div>
</template>

<style scoped>
.no-results {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.box {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: var(--space-6) 18px;
  border: var(--border-width-md) dashed var(--color-text-muted);
  border-radius: var(--radius-lg);
  text-align: center;
}

.title {
  margin: 0;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-black);
  line-height: 1.4375rem;
  overflow-wrap: anywhere;
}

.hint {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
  line-height: 1.3125rem;
}

.others {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.others-title {
  margin: 0;
  padding: 0 6px;
  color: var(--color-text-muted);
  font-size: 0.875rem;
  font-weight: var(--font-weight-heavy);
  line-height: 1.125rem;
}

.others-list {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

/* Sun yellow in both themes, as a marker: dark edge and text on it. */
.other {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: var(--space-14);
  box-sizing: border-box;
  padding: var(--space-2) var(--space-4) var(--space-2) 14px;
  border: var(--border-width-md) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  box-shadow: var(--shadow-sticker);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-heavy);
  text-decoration: none;
}

.other-text {
  flex: 1;
  min-width: 0;
  overflow-wrap: anywhere;
}

.other svg {
  flex: none;
}

@media (min-width: 48rem) {
  .no-results {
    max-width: 36rem;
  }
}
</style>
