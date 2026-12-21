<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import type { AreaHits } from '@/services/recipeCollection'
import type { FilterChip, FilterSuggestion } from '@/services/recipeFilter'

import type { RecipeArea } from './recipeAreas'
import { filterChipKey, useFilterChipText } from './useFilterChipText'

// No hits in the area (boards "rezepte-bereich3-keine-treffer" and
// "-filter-leer", without the catalog): what was searched or filtered where,
// and below the ways to hits: with filters first up to two filters to drop
// ("Ohne Filter „Vegan“: 1 Treffer"), then the other areas with hits for the
// same search and filter, each a way there that keeps both, and "Alle Filter
// zurücksetzen". Below the empty state of an empty area only the other
// areas show: the state already says why there is nothing.
const props = withDefaults(
  defineProps<{
    /** The search, trimmed; empty without one. */
    query: string
    area: RecipeArea
    /** The other areas with hits that can be opened now (otherAreasWithHits). */
    others: readonly AreaHits[]
    /** Where a hit notice leads: the area with the same search and filter. */
    locationOf: (area: RecipeArea) => RouteLocationRaw
    /** Only the other areas, without "nothing found" (an empty area). */
    elsewhereOnly?: boolean
    /** How many filters are active. */
    filterCount?: number
    /** Filters whose removal alone brings hits (filterSuggestions). */
    suggestions?: readonly FilterSuggestion[]
  }>(),
  { elsewhereOnly: false, filterCount: 0, suggestions: () => [] },
)

const emit = defineEmits<{
  /** A suggestion was chosen: drop this filter. */
  drop: [chip: FilterChip]
  /** "Alle Filter zurücksetzen". */
  reset: []
}>()

const { t } = useI18n()
const chipText = useFilterChipText()
const othersId = useId()

const areaName = computed(() => t(`recipes.area.${props.area}`))
const filtered = computed(() => props.filterCount > 0)

const title = computed(() =>
  props.query !== ''
    ? t('recipes.search.nothing', { query: props.query })
    : t('recipes.filter.nothing'),
)

// "… zu diesem Filter", "zu beiden Filtern", "zu allen 3 Filtern", with
// "und der Suche" while searching.
const hint = computed(() => {
  if (!filtered.value) return t('recipes.search.nothingHint', { area: areaName.value })
  const n = props.filterCount
  const form = n === 1 ? 'one' : n === 2 ? 'two' : 'many'
  const key = `recipes.filter.nothingHint.${form}${props.query !== '' ? 'Search' : ''}`
  return t(key, { area: areaName.value, count: n })
})

const suggestions = computed(() => (props.elsewhereOnly ? [] : props.suggestions))
const ways = computed(() => suggestions.value.length + props.others.length)
// With filters (not below an empty state) the ways are "So gibt es Treffer".
const showReset = computed(() => filtered.value && !props.elsewhereOnly)
</script>

<template>
  <div class="no-results">
    <div v-if="!elsewhereOnly" class="box">
      <h2 class="title">{{ title }}</h2>
      <p class="hint">{{ hint }}</p>
    </div>
    <section v-if="ways > 0" class="others" :aria-labelledby="othersId">
      <h3 :id="othersId" class="others-title">
        {{ showReset ? t('recipes.filter.suggestions') : t('recipes.search.elsewhere') }}
      </h3>
      <ul class="others-list">
        <li v-for="suggestion in suggestions" :key="filterChipKey(suggestion.chip)">
          <button type="button" class="other press-sticker" @click="emit('drop', suggestion.chip)">
            <span class="other-text">{{
              t(
                'recipes.filter.suggestion',
                { chip: chipText(suggestion.chip), count: suggestion.count },
                suggestion.count,
              )
            }}</span>
            <BaseIcon name="chevronRight" :size="18" :stroke-width="2.75" />
          </button>
        </li>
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
    <button v-if="showReset" type="button" class="reset press-sticker" @click="emit('reset')">
      <BaseIcon name="close" :size="18" :stroke-width="2.75" />
      <span class="reset-text">{{ t('recipes.filter.resetAll') }}</span>
    </button>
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
  width: 100%;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: var(--space-14);
  box-sizing: border-box;
  padding: var(--space-2) var(--space-4);
  border: var(--border-width-md) solid var(--color-on-accent);
  /* A pill on one line; on several lines (large text, narrow phone) the
     corners stay this round instead of cutting into the text. */
  border-radius: calc(var(--space-14) / 2);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  box-shadow: var(--shadow-sticker);
  font: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-heavy);
  text-align: left;
  text-decoration: none;
  cursor: pointer;
}

.other-text {
  flex: 1;
  min-width: 0;
  overflow-wrap: break-word;
}

.other svg {
  flex: none;
}

.reset {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: 3.25rem;
  box-sizing: border-box;
  padding: var(--space-2) var(--space-5);
  border: var(--border-width-md) solid var(--color-border);
  /* As with .other: a pill on one line, round corners on more. */
  border-radius: calc(3.25rem / 2);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-sticker);
  font: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-heavy);
  cursor: pointer;
}

.reset svg {
  flex: none;
}

.reset-text {
  min-width: 0;
  overflow-wrap: break-word;
  /* At 200 % on a narrow phone "zurücksetzen" alone is wider than the
     line: split it at a syllable, but leave short words whole. */
  hyphens: auto;
  hyphenate-limit-chars: 10 4 4;
}

@media (min-width: 48rem) {
  .no-results {
    max-width: 36rem;
  }
}
</style>
