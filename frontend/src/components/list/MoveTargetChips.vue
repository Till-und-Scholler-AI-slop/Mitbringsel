<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseSticker from '@/components/base/BaseSticker.vue'
import type { List } from '@/types/api'

// The lists an item can move to, shared by the edit card (design
// "KontextDesktop", state isDetails), the edit dialog and the bottom sheet:
// a heading and one chip per list. A chip is an action, not a toggle, so it
// has no pressed state. The chips look like those of SecondListChips (not
// pressed); the styles are kept the same on purpose.
defineProps<{ lists: List[] }>()
const emit = defineEmits<{ move: [listId: string] }>()

const { t } = useI18n()
const headingId = useId()
</script>

<template>
  <div class="move">
    <h3 :id="headingId" class="heading">{{ t('list.itemForm.moveTitle') }}</h3>
    <div class="chips" role="group" :aria-labelledby="headingId">
      <button
        v-for="list in lists"
        :key="list.id"
        type="button"
        class="chip press-sticker"
        :aria-label="t('list.itemForm.moveTo', { list: list.name })"
        @click="emit('move', list.id)"
      >
        <BaseSticker :icon="list.icon" :size="32" />
        <span class="chip-name">{{ list.name }}</span>
      </button>
    </div>
  </div>
</template>

<style scoped>
.move {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

/* As large as the labels of the form fields in the design. */
.heading {
  margin: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-display);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.chip {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 2.75rem;
  padding: 0 0.875rem 0 var(--space-1);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-bg);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
  cursor: pointer;
}

.chip-name {
  max-width: 10rem;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* With a large font on the phone a long name wraps inside the chip instead of
   being cut short. The corners stay those of a single line. */
@media (width < 18rem) {
  .chip {
    gap: var(--space-1);
    max-width: 100%;
    padding: var(--space-1) var(--space-2) var(--space-1) var(--space-1);
    border-radius: 1.375rem;
    text-align: left;
  }

  .chip-name {
    min-width: 0;
    max-width: none;
    overflow-wrap: break-word;
    hyphens: auto;
    white-space: normal;
  }
}
</style>
