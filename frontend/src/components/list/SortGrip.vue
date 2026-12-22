<script setup lang="ts">
import { useI18n } from 'vue-i18n'

// The grip at the left of an open row (issue #140, design "sortieren-ruhe"):
// one tab stop per row; with it focused, ArrowUp and ArrowDown move the item
// (useSortKeyboard, on the list). data-sort-grip marks it for that handler.
// lifted: the row is being dragged, the grip turns to ink.
withDefaults(defineProps<{ name: string; lifted?: boolean }>(), { lifted: false })

const { t } = useI18n()
</script>

<template>
  <button
    type="button"
    :class="['grip', { 'grip--lifted': lifted }]"
    data-sort-grip
    :aria-label="t('list.sort.grip', { name })"
    aria-keyshortcuts="ArrowUp ArrowDown"
  >
    <svg width="12" height="20" viewBox="0 0 12 20" fill="currentColor" aria-hidden="true">
      <circle cx="3" cy="4" r="1.9" />
      <circle cx="9" cy="4" r="1.9" />
      <circle cx="3" cy="10" r="1.9" />
      <circle cx="9" cy="10" r="1.9" />
      <circle cx="3" cy="16" r="1.9" />
      <circle cx="9" cy="16" r="1.9" />
    </svg>
  </button>
</template>

<style scoped>
/* Full row height, 32px wide; the focus ring is the global one. In a narrow row
   it is only as high as the first line (ItemRow). */
.grip {
  flex: none;
  align-self: stretch;
  display: grid;
  place-items: center;
  width: 2rem;
  margin-left: var(--space-1);
  padding: 0;
  border: 0;
  border-radius: var(--radius-menu-item-compact);
  background: transparent;
  color: var(--color-text-muted);
  cursor: grab;
  /* Dragging starts on the grip at once (issue #140), never a page scroll. */
  touch-action: none;
}

/* The focus is drawn inside, so it stays within the row. */
.grip:focus-visible {
  outline-offset: calc(-1 * var(--border-width-lg));
}

.grip--lifted {
  color: var(--color-text);
}
</style>
