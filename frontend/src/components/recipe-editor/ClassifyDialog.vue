<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseDialog from '@/components/base/BaseDialog.vue'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import {
  CLASSIFY_GROUPS,
  isClassified,
  toggleClassification,
  type ClassifyKey,
} from '@/services/recipeClassify'

// "Einordnen" with all groups (design "rezepte-weg3b-a8"): one fieldset per
// group, its values as toggle buttons (aria-pressed). Each tap changes the
// draft at once; there is nothing to confirm.
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const draft = useRecipeDraft()

function hint(key: ClassifyKey, multi: boolean): string {
  if (key === 'seasons') return t('recipes.editor.classify.seasonsHint')
  return multi ? t('recipes.editor.classify.several') : t('recipes.editor.classify.one')
}

function toggle(key: ClassifyKey, value: string) {
  draft.change(toggleClassification(draft.content.value, key, value))
}
</script>

<template>
  <BaseDialog v-model:open="open" :title="t('recipes.editor.classify.title')">
    <template #subtitle>
      <p class="intro">{{ t('recipes.editor.classify.intro') }}</p>
    </template>
    <template v-if="open">
      <fieldset v-for="group in CLASSIFY_GROUPS" :key="group.key" class="group">
        <legend class="legend">
          {{ t(`recipes.tags.${group.key}.label`) }}
          <span class="hint">{{ hint(group.key, group.multi) }}</span>
        </legend>
        <div class="chips">
          <button
            v-for="value in group.values"
            :key="value"
            type="button"
            class="chip"
            :aria-pressed="isClassified(draft.content.value, group.key, value)"
            @click="toggle(group.key, value)"
          >
            {{ t(`recipes.tags.${group.key}.${value}`) }}
          </button>
        </div>
      </fieldset>
    </template>
  </BaseDialog>
</template>

<style scoped>
.intro {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
}

.group {
  margin: 0;
  padding: 0;
  border: 0;
}

.legend {
  margin-bottom: var(--space-2);
  padding: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
}

.hint {
  margin-left: var(--space-1-5);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
}

.chips {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.chip {
  min-height: var(--size-touch);
  box-sizing: border-box;
  padding: 0 var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-field);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}

.chip[aria-pressed='true'] {
  border-color: var(--color-selected-bg);
  background: var(--color-selected-bg);
  color: var(--color-selected-text);
}
</style>
