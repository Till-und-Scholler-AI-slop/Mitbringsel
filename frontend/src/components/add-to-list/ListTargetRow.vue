<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseSticker from '@/components/base/BaseSticker.vue'
import type { ListTarget } from '@/composables/useListTargets'

// A list to choose in "Liste wählen": sticker, name, open items, and a tick
// on the current one. `showGroup` shows the household below the name, where
// no heading above says it; screen readers always hear it, as two households
// may each have a "Supermarkt".
defineProps<{ target: ListTarget; current: boolean; showGroup?: boolean }>()
const emit = defineEmits<{ choose: [] }>()

const { t } = useI18n()
</script>

<template>
  <button
    type="button"
    :class="['row', { 'row--current': current }]"
    :aria-current="current ? 'true' : undefined"
    @click="emit('choose')"
  >
    <!-- 40 px, as in the sidebar: its art is about as large as on the board. -->
    <BaseSticker :icon="target.list.icon" :size="40" />
    <span class="text">
      <span class="name">{{ target.list.name }}</span>
      <span class="sr-only">, </span>
      <span :class="showGroup ? 'group' : 'sr-only'">{{ target.group.name }}</span>
    </span>
    <span v-if="target.open !== null" class="open">
      <span class="sr-only">, </span
      >{{ t('recipes.addToList.picker.open', { count: target.open }, target.open) }}
    </span>
    <BaseIcon v-if="current" class="tick" name="check" :size="20" :stroke-width="3" />
  </button>
</template>

<style scoped>
.row {
  display: flex;
  align-items: center;
  gap: var(--space-2) 0.625rem;
  width: 100%;
  min-height: var(--space-14);
  box-sizing: border-box;
  padding: var(--space-1-5) 0.625rem var(--space-1-5) var(--space-1);
  border: var(--border-width-sm) solid transparent;
  border-radius: var(--radius-menu-item);
  background: transparent;
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.row:hover {
  background: var(--color-bg);
}

.row--current {
  border-color: var(--color-border);
  background: var(--color-bg);
}

.text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.name {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-heavy);
  line-height: 1.3;
  overflow-wrap: anywhere;
}

.group {
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-bold);
  overflow-wrap: anywhere;
}

.open {
  flex: none;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
}

.tick {
  flex: none;
  color: var(--color-success);
}

/* A narrow list (the container is .body of ListPickerSheet), as with a large
   font on the phone: sticker, number and tick keep the first line, the name
   gets the whole width below them. */
@container (width < 15rem) {
  .row {
    flex-wrap: wrap;
    padding-left: 0.625rem;
  }

  .text {
    order: 1;
    flex-basis: 100%;
  }

  .open {
    margin-left: auto;
  }

  .row--current .tick:nth-child(3) {
    margin-left: auto;
  }
}
</style>
