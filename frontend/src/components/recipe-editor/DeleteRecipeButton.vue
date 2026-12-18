<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'

// "Rezept löschen" at the end of a change to a saved recipe (design
// "rezepte-weg3b-c5"); the editor asks first (RecipeDeleteDialog).
defineEmits<{ delete: [] }>()

const { t } = useI18n()
</script>

<template>
  <button type="button" class="delete" @click="$emit('delete')">
    <BaseIcon name="trash" :size="18" :stroke-width="2.5" />
    {{ t('recipes.editor.end.delete') }}
  </button>
</template>

<style scoped>
.delete {
  align-self: flex-start;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 3rem;
  box-sizing: border-box;
  margin-top: var(--space-1);
  padding: 0 var(--space-4) 0 var(--space-3);
  border: var(--border-width-sm) solid var(--color-danger-text);
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-danger-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}
</style>
