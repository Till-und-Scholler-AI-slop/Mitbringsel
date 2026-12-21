<script setup lang="ts" generic="T extends string">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useMediaQuery } from '@/composables/useMediaQuery'

import RecipeSortMenu from './RecipeSortMenu.vue'
import type { RecipeArea } from './recipeAreas'
import type { SortMenuOption } from './sortMenuOption'

// The row above the tiles (boards "rezepte-bereich3-suche", "-sortieren",
// "-filter-aktiv", "-desktop-oben"): the search field, which looks in the
// titles and ingredients of the current area, the sort menu and the filter
// button with the number of active filters. The page makes the row stick
// below its header and opens the filter.
defineProps<{
  area: RecipeArea
  sortOptions: readonly SortMenuOption<T>[]
  /** How many filters are active; the button shows the number. */
  filterCount: number
  /** Whether the filter is open (aria-expanded of its button). */
  filterOpen: boolean
}>()

/** The search as typed. */
const search = defineModel<string>({ required: true })
const sort = defineModel<T>('sort', { required: true })
/** Whether the sort menu is open. */
const sortOpen = defineModel<boolean>('sortOpen', { default: false })

const emit = defineEmits<{
  /** The field let go of the search (blur, Enter): it may go into the address now. */
  commit: []
  /** "Clear search" was pressed. */
  clear: []
  /** The filter button was pressed. */
  filter: []
}>()

const { t } = useI18n()
// The short placeholder where the row is narrow (with the filter button).
const wide = useMediaQuery('(min-width: 48rem)')
const input = ref<HTMLInputElement | null>(null)
const filterButton = ref<HTMLButtonElement | null>(null)

// The focus goes back into the field, to type the next search.
function clear() {
  emit('clear')
  input.value?.focus()
}

defineExpose({
  /** Puts the focus on the filter button (the last chip went away, a suggestion applied). */
  focusFilter: () => filterButton.value?.focus(),
})
</script>

<template>
  <div class="search-row">
    <label class="field">
      <BaseIcon class="field-icon" name="search" :size="20" :stroke-width="2.5" />
      <input
        ref="input"
        v-model="search"
        class="input"
        type="search"
        enterkeyhint="search"
        autocomplete="off"
        :aria-label="t('recipes.search.label', { area: t(`recipes.area.${area}`) })"
        :placeholder="t(wide ? 'recipes.search.placeholder' : 'recipes.search.placeholderShort')"
        @blur="emit('commit')"
        @keydown.enter="emit('commit')"
      />
      <button
        v-if="search"
        type="button"
        class="clear press-inset"
        :aria-label="t('recipes.search.clear')"
        @click="clear"
      >
        <BaseIcon name="close" :size="18" :stroke-width="2.75" />
      </button>
    </label>
    <div class="buttons">
      <!-- On the phone the board ends the menu at the filter button. -->
      <RecipeSortMenu
        v-model="sort"
        v-model:open="sortOpen"
        :options="sortOptions"
        :align-to="wide ? null : filterButton"
      />
      <button
        ref="filterButton"
        type="button"
        :class="['filter', 'press-sticker', { 'filter--active': filterCount > 0 }]"
        aria-haspopup="dialog"
        :aria-expanded="filterOpen"
        :aria-label="
          filterCount > 0
            ? t('recipes.filter.buttonActive', { count: filterCount })
            : t('recipes.filter.button')
        "
        @click="emit('filter')"
      >
        <BaseIcon name="sliders" :size="20" :stroke-width="2.5" />
        <span v-if="filterCount > 0" class="count" aria-hidden="true">{{ filterCount }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
/* With large text the field takes the whole row and the buttons go below,
   instead of squeezing the field down to its icon. Sort and filter stay
   together while they fit; where even the two are wider than the row
   (320 px at 200 %), the filter goes below the sort. The field's basis
   keeps the row on one line from 360 px on at 100 %, with the longest
   sort label ("Schnellste": 120 + 138 + 54 + 2 × 8 ≤ 336); at 320 px
   sort and filter go below the field. */
.search-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.buttons {
  flex: 0 1 auto;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.field {
  flex: 1 1 7.5rem;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 3.375rem;
  box-sizing: border-box;
  padding: 0 7px 0 var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-field);
  color: var(--color-text);
  cursor: text;
}

.field:focus-within {
  box-shadow:
    0 0 0 3px var(--color-bg),
    0 0 0 6px var(--color-focus);
}

.field-icon {
  flex: none;
}

.input {
  flex: 1;
  min-width: 0;
  /* 44px of target also at 200 % font size, where the text sets the height. */
  min-height: 44px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-semibold);
  appearance: none;
}

/* The field shows the ring; the browser's own clear button is ours. */
.input:focus-visible {
  outline: none;
}

.input::-webkit-search-cancel-button,
.input::-webkit-search-decoration {
  appearance: none;
}

.input::placeholder {
  color: var(--color-text-muted);
  opacity: 1;
}

.clear {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: var(--color-muted-bg);
  color: var(--color-text);
  cursor: pointer;
}
.filter {
  position: relative;
  flex: none;
  display: grid;
  place-items: center;
  width: 3.375rem;
  height: 3.375rem;
  padding: 0;
  box-sizing: border-box;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-sticker);
  cursor: pointer;
}

.filter--active {
  background: var(--color-selected-bg);
  color: var(--color-selected-text);
}

/* The number on the button's edge, as on the board. */
.count {
  position: absolute;
  top: -7px;
  right: -7px;
  display: grid;
  place-items: center;
  min-width: 1.375rem;
  height: 1.375rem;
  box-sizing: border-box;
  padding: 0 5px;
  border: var(--border-width-sm) solid var(--color-primary-contrast);
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  font-size: 0.75rem;
  font-weight: var(--font-weight-black);
  line-height: 1;
  font-variant-numeric: tabular-nums;
}
</style>
