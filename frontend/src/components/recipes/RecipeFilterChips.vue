<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import type { FilterChip } from '@/services/recipeFilter'

import { filterChipKey, useFilterChipText } from './useFilterChipText'

// The active filters above the tiles (board "rezepte-bereich3-filter-aktiv"),
// in the order of the sheet, in one row that scrolls sideways: × takes one
// away, "Alle löschen" (from two on) all of them. The focus goes to the
// chip that takes the place of the one removed; with none left there, the
// page puts it on the filter button (`leave`).

defineProps<{
  /** activeChips of the filter; the row is not there without any. */
  chips: readonly FilterChip[]
}>()

const emit = defineEmits<{
  remove: [chip: FilterChip]
  clearAll: []
  /** The focus has nowhere to go in the row any more. */
  leave: []
}>()

const { t } = useI18n()
const chipText = useFilterChipText()
const list = ref<HTMLElement | null>(null)

async function remove(chip: FilterChip, index: number) {
  emit('remove', chip)
  await nextTick()
  const next = list.value?.querySelectorAll<HTMLButtonElement>('.chip')[index]
  if (next) next.focus()
  else emit('leave')
}

function clearAll() {
  emit('clearAll')
  emit('leave')
}
</script>

<template>
  <div v-if="chips.length > 0" class="filter-chips">
    <ul ref="list" class="chips" :aria-label="t('recipes.filter.active')">
      <li v-for="(chip, index) in chips" :key="filterChipKey(chip)">
        <button
          type="button"
          :class="['chip', `chip--${chip.kind}`]"
          :aria-label="t('recipes.filter.remove', { chip: chipText(chip) })"
          @click="remove(chip, index)"
        >
          {{ chipText(chip) }}
          <BaseIcon name="close" :size="16" :stroke-width="3" />
        </button>
      </li>
    </ul>
    <button v-if="chips.length > 1" type="button" class="clear-all" @click="clearAll">
      {{ t('recipes.filter.clearAll') }}
    </button>
  </div>
</template>

<style scoped>
/* One row that scrolls sideways, also with large text: the chips keep
   their words together and the row never gets wider than the page. The
   padding keeps the focus ring inside the scrolling box, which clips. */
.filter-chips {
  --focus-room: 6px;

  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: calc(var(--space-2) - var(--focus-room)) calc(-1 * var(--focus-room))
    calc(-1 * var(--focus-room));
  padding: var(--focus-room);
  overflow-x: auto;
  scrollbar-width: none;
}

.chips {
  display: flex;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.chips > li {
  flex: none;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  min-height: 2.75rem;
  box-sizing: border-box;
  padding: 0 10px 0 14px;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  font: inherit;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  white-space: nowrap;
  cursor: pointer;
}

.chip svg {
  flex: none;
}

.chip--include {
  background: var(--color-accent-mint);
}

.chip--exclude {
  background: var(--color-accent-peach);
}

.clear-all {
  flex: none;
  min-height: 2.75rem;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  /* Green as on the board, light green in dark mode. */
  color: var(--color-success);
  font: inherit;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  text-decoration: underline;
  text-underline-offset: 3px;
  white-space: nowrap;
  cursor: pointer;
}
</style>
