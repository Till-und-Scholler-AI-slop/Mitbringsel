<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { trimSpace } from '@/services/recipeContent'

import IngredientSlip from './IngredientSlip.vue'

// Stands in for the end of the editor ("Zum Schluss": picture, duration,
// classification, saving), which comes with the next part of the editor
// (PR 4 of the recipes editor plan, #285): the name, what the recipe has
// and the way back to the steps, so writing has no dead end until then.
defineEmits<{ steps: []; change: [step: number] }>()

const { t } = useI18n()
const draft = useRecipeDraft()
const heading = useTemplateRef<HTMLHeadingElement>('heading')

const title = computed(() => trimSpace(draft.content.value.title) || t('recipes.list.untitled'))
const summary = computed(() =>
  [
    t('recipes.list.servings', { count: draft.content.value.servings }),
    t('recipes.editor.end.stepCount', (draft.content.value.steps ?? []).length),
  ].join(' · '),
)

defineExpose({ focus: () => heading.value?.focus() })
</script>

<template>
  <section class="end">
    <div class="top">
      <div class="names">
        <h2 ref="heading" class="title" tabindex="-1">{{ title }}</h2>
        <span class="summary">{{ summary }}</span>
      </div>
      <button type="button" class="steps" @click="$emit('steps')">
        <BaseIcon name="arrowLeft" :size="18" :stroke-width="2.75" />
        {{ t('recipes.editor.end.steps') }}
      </button>
    </div>
    <IngredientSlip heading :content="draft.content.value" @change="$emit('change', $event)" />
    <p class="later">{{ t('recipes.editor.end.later') }}</p>
  </section>
</template>

<style scoped>
.end {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
}

.top {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-end;
  gap: 0.625rem;
  padding: 0 var(--space-1);
}

.names {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.title {
  margin: 0;
  font-size: 1.75rem;
  font-weight: var(--font-weight-black);
  line-height: 2.0625rem;
  letter-spacing: -0.03em;
  overflow-wrap: break-word;
}

.summary {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
}

.steps {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  min-height: var(--size-touch);
  box-sizing: border-box;
  padding: 0 0.875rem 0 var(--space-3);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}

.later {
  margin: 0;
  padding: 0.875rem;
  border: var(--border-width-sm) dashed var(--color-text-muted);
  border-radius: var(--radius-lg);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  line-height: 1.3125rem;
}
</style>
