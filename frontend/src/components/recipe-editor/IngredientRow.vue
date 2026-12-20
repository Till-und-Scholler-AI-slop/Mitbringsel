<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useLineFormat } from '@/composables/useLineFormat'
import { ingredientLine, quantityText } from '@/services/ingredientLine'
import type { RecipeIngredientInput } from '@/types/api'

// One ingredient of the open step: quantity, name, note, "optional" and ×.
// A tap on the row puts its line back into the field to correct it.
// It needs a parent that is a three-column grid and a size container at
// once (`.ingredients` in StepEditor): the row takes its columns by subgrid.
const props = defineProps<{ ingredient: RecipeIngredientInput; correcting: boolean }>()
defineEmits<{ edit: []; remove: [] }>()

const { t } = useI18n()
const format = useLineFormat()
const quantity = computed(() => quantityText(props.ingredient, format.value))
const line = computed(() => ingredientLine(props.ingredient, format.value))
// "heiß, optional" after the name, joined as on the reading page.
const extra = computed(() => {
  const optional = props.ingredient.optional ? t('recipes.editor.ingredient.optional') : null
  return [props.ingredient.note, optional].filter(Boolean).join(', ')
})
</script>

<template>
  <li :class="['row', { 'row--correcting': correcting }]">
    <button
      type="button"
      class="edit"
      :aria-label="t(`recipes.editor.ingredient.${correcting ? 'correcting' : 'edit'}`, { line })"
      @click="$emit('edit')"
    >
      <span v-if="quantity" class="quantity">{{ quantity }}</span>
      <span v-else class="no-quantity">{{ t('recipes.editor.ingredient.noQuantity') }}</span>
      <span class="name">
        {{ ingredient.name }}
        <span v-if="extra" class="extra">{{ extra }}</span>
      </span>
    </button>
    <button
      type="button"
      class="remove"
      :aria-label="t('recipes.editor.ingredient.remove', { name: ingredient.name })"
      @click="$emit('remove')"
    >
      <BaseIcon name="close" :size="18" :stroke-width="2.75" />
    </button>
  </li>
</template>

<style scoped>
/* The list (StepEditor) sets the columns: quantity, name, ×. */
.row {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
  align-items: center;
  min-height: var(--size-touch);
  border-top: 1.5px solid var(--color-divider);
}

.row:first-child {
  border-top-color: transparent;
}

/* The row whose line is in the field to be corrected. */
.row--correcting {
  border-radius: var(--radius-md);
  background: var(--color-row-selected-bg);
}

.edit {
  grid-column: span 2;
  min-width: 0;
  display: grid;
  grid-template-columns: subgrid;
  align-items: center;
  column-gap: 0.625rem;
  min-height: var(--size-touch);
  padding: 0 0 0 var(--space-1-5);
  border: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.quantity {
  font-size: 1.0625rem;
  font-weight: var(--font-weight-black);
  font-variant-numeric: tabular-nums;
  text-align: right;
  overflow-wrap: break-word;
}

.no-quantity {
  justify-self: end;
  padding: 1px var(--space-2);
  border: 1.5px dashed var(--color-text-muted);
  border-radius: var(--radius-full);
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-heavy);
  white-space: nowrap;
}

.name {
  min-width: 0;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-bold);
  line-height: 1.375rem;
  overflow-wrap: break-word;
  hyphens: auto;
}

.extra {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}

.remove {
  display: grid;
  place-items: center;
  width: var(--size-touch);
  height: var(--size-touch);
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
}

/* A narrow list, as with a large font: no columns, the quantity and then
   the name flow as text, so a name wraps as a whole and not inside a word.
   The × stays on the right. */
@container (width < 18rem) {
  .row {
    display: flex;
  }

  .edit {
    flex: 1;
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    align-content: center;
    column-gap: 0.5rem;
  }

  /* A quantity word wider than the row wraps instead of running under the ×. */
  .quantity {
    min-width: 0;
    text-align: start;
    hyphens: auto;
  }

  .no-quantity {
    max-width: 100%;
    white-space: normal;
    overflow-wrap: break-word;
  }
}
</style>
