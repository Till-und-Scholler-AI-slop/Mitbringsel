<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { ITEM_CATEGORY_ICONS, type ItemCategory } from '@/services/itemCategory/categories'

// One category of the grouped list (design "kat-kopf-a"): its heading and its
// open items, which the list passes as rows in the slot.
// heading: off when "other" is the only group, as it would tell nothing.
defineProps<{ category: ItemCategory; heading: boolean }>()

const { t } = useI18n()
</script>

<template>
  <section class="group">
    <h2 v-if="heading" class="heading">
      <BaseIcon
        class="icon"
        :name="ITEM_CATEGORY_ICONS[category]"
        :size="20"
        :stroke-width="2.25"
      />
      <span class="name">{{ t(`itemCategories.${category}`) }}</span>
    </h2>
    <ul class="rows">
      <slot />
    </ul>
  </section>
</template>

<style scoped>
.group {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.heading {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 1.625rem;
  margin: 0;
  padding: 0 var(--space-1) 0 var(--space-2);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
  line-height: 1.25rem;
  letter-spacing: -0.005em;
}

.icon {
  flex: none;
  color: var(--color-text-muted);
}

/* A long word on a small phone with a large font. */
.name {
  min-width: 0;
  overflow-wrap: break-word;
  hyphens: auto;
}

/* As the flat list (ListItems). */
.rows {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
