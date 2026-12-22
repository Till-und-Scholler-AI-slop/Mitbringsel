<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { ITEM_CATEGORY_ICONS, type ItemCategory } from '@/services/itemCategory/categories'

// One category of the grouped list (design "kat-kopf-a"): its heading and its
// open items, which the list passes as rows in the slot.
// heading: off when "other" is the only group, as it would tell nothing; a
// sentence says why instead.
// assignable: shows "Zuordnen" next to it, for names nobody knows.
// data-group-head and data-group-assign: where the list puts the focus when
// what had it is gone (ListItems).
defineProps<{ category: ItemCategory; heading: boolean; assignable?: boolean }>()
defineEmits<{ assign: [] }>()

const { t } = useI18n()
</script>

<template>
  <section class="group">
    <div :class="['head', { 'head--sentence': !heading }]">
      <h2 v-if="heading" class="heading" data-group-head tabindex="-1">
        <BaseIcon
          class="icon"
          :name="ITEM_CATEGORY_ICONS[category]"
          :size="20"
          :stroke-width="2.25"
        />
        <span class="name">{{ t(`itemCategories.${category}`) }}</span>
      </h2>
      <p v-else class="only-other" data-group-head tabindex="-1">
        {{ t('list.groups.onlyOther') }}
      </p>
      <button
        v-if="assignable"
        type="button"
        class="assign"
        aria-haspopup="dialog"
        data-group-assign
        @click="$emit('assign')"
      >
        {{ t('list.groups.assign.open') }}
      </button>
    </div>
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

/* With a large font "Zuordnen" goes below the heading. */
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-2);
  min-height: 1.625rem;
  padding: 0 var(--space-1) 0 var(--space-2);
}

/* The sentence keeps the distance of a group. */
.head--sentence {
  margin-bottom: 0.875rem;
}

.heading {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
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

.only-other {
  flex: 1 1 12rem;
  min-width: 0;
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.25rem;
}

/* A touch target of 2.75rem in a line of 1.625rem: it reaches into the gap
   above the group and only up to the first row below, so the two do not
   overlap. The padding puts the word back in the middle of the line. */
.assign {
  flex: none;
  min-height: var(--size-button-sm);
  margin: -0.875rem 0 calc(-1 * var(--space-1)) auto;
  padding: 0.625rem var(--space-2) 0;
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

/* As the flat list (ListItems), but not positioned: the rows are measured
   relative to the element around all groups. */
.rows {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
