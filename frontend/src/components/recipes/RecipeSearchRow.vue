<script setup lang="ts" generic="T extends string">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useMediaQuery } from '@/composables/useMediaQuery'

import RecipeSortMenu from './RecipeSortMenu.vue'
import type { RecipeArea } from './recipeAreas'
import type { SortMenuOption } from './sortMenuOption'

// The row above the tiles (boards "rezepte-bereich3-suche", "-sortieren",
// "-desktop-oben"): the search field, which looks in the titles and
// ingredients of the current area, and the sort menu. The filter button
// follows (PR 7). The page makes the row stick below its header.
defineProps<{
  area: RecipeArea
  sortOptions: readonly SortMenuOption<T>[]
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
}>()

const { t } = useI18n()
// The short placeholder where the row is narrow (with the filter button).
const wide = useMediaQuery('(min-width: 48rem)')
const input = ref<HTMLInputElement | null>(null)

// The focus goes back into the field, to type the next search.
function clear() {
  emit('clear')
  input.value?.focus()
}

defineExpose({
  /** Puts the focus into the field (the last filter chip went away). */
  focusField: () => input.value?.focus(),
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
    <RecipeSortMenu v-model="sort" v-model:open="sortOpen" :options="sortOptions" />
  </div>
</template>

<style scoped>
/* With large text the field takes the whole row and the buttons go below,
   instead of squeezing the field down to its icon. */
.search-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
}

.field {
  flex: 1 1 10rem;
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
</style>
