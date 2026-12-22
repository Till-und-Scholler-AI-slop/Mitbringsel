<script setup lang="ts">
import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'

// One category to choose, in the item form (CategoryField) and in the sheet
// "Zuordnen" (AssignCategoriesDialog). The parent lays them out in a grid.
withDefaults(
  defineProps<{
    icon: IconName
    label: string
    /** Whether it is the current one; leave it out where nothing is chosen yet. */
    pressed?: boolean
    /** Over the whole width of the grid. */
    wide?: boolean
    /** A dashed border, for an answer that changes nothing. */
    dashed?: boolean
  }>(),
  // Without this Vue turns a missing boolean into false, and the button would
  // tell a screen reader "not pressed".
  { pressed: undefined },
)
</script>

<template>
  <button
    type="button"
    :class="[
      'choice',
      { 'choice--wide': wide, 'choice--dashed': dashed },
      pressed ? 'choice--on press-sticker' : 'press-inset',
    ]"
    :aria-pressed="pressed"
  >
    <BaseIcon :name="icon" :size="20" />
    <span class="choice-name">{{ label }}</span>
  </button>
</template>

<style scoped>
.choice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  min-height: var(--size-touch);
  padding: var(--space-1) 0.625rem var(--space-1) var(--space-3);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  line-height: 1.125rem;
  font-weight: var(--font-weight-bold);
  text-align: left;
  cursor: pointer;
}

.choice svg {
  flex: none;
}

.choice--wide {
  grid-column: 1 / -1;
}

.choice--dashed {
  border-style: dashed;
}

/* Stays pressed down, as the picked unit (UnitPicker). */
.choice--on {
  border-width: var(--border-width-md);
  border-color: var(--color-primary-contrast);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  font-weight: var(--font-weight-black);
}

.choice-name {
  min-width: 0;
  overflow-wrap: break-word;
  hyphens: auto;
}
</style>
