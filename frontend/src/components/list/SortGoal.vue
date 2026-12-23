<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { ITEM_CATEGORY_ICONS, type ItemCategory } from '@/services/itemCategory/categories'

// The tag on a dragged row over another group (design "kat-ziehen-andere"):
// "nach Vorrat". Only for the eye; the drop tells a screen reader the place.
defineProps<{ category: ItemCategory }>()

const { t } = useI18n()
</script>

<template>
  <span class="goal" aria-hidden="true">
    <BaseIcon class="icon" :name="ITEM_CATEGORY_ICONS[category]" :size="16" />
    <span class="text">{{ t('list.sort.goal', { group: t(`itemCategories.${category}`) }) }}</span>
  </span>
</template>

<style scoped>
/* On the upper edge of the row, and growing upwards if the text wraps. */
.goal {
  position: absolute;
  bottom: calc(100% - 0.5rem);
  left: 2.375rem;
  max-width: calc(100% - 2.375rem - var(--space-2));
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  padding: var(--space-1) var(--space-3) var(--space-1) var(--space-2);
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: 1rem;
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  font-size: 0.875rem;
  font-weight: var(--font-weight-heavy);
  line-height: 1.125rem;
  pointer-events: none;
}

.icon {
  flex: none;
}

/* A long word on a small phone with a large font. */
.text {
  min-width: 0;
  overflow-wrap: break-word;
  hyphens: auto;
}

/* A narrow row, as with a large font on the phone (ItemRow). */
@container item-row (width < 16rem) {
  .goal {
    left: var(--space-2);
    max-width: calc(100% - 2 * var(--space-2));
  }
}
</style>
