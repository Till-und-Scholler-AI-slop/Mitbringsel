<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import type { PastedKind } from '@/composables/usePastedSteps'
import { STEP_TEXT_MAX, STEPS_MAX } from '@/services/recipeEditor'

// Under the text of a step after a text with several steps was pasted into it
// (design boards "rezepte-kochen-teilen-…"): split it, or leave it as it is.
// Where it cannot be split the card says why, and what of the text is missing.
// `free` is how many steps the recipe still takes.
const props = defineProps<{
  kind: PastedKind
  count: number
  free: number
  withIngredients: boolean
}>()
defineEmits<{ split: [event: MouseEvent]; keep: [] }>()

const { t } = useI18n()
const card = useTemplateRef<HTMLElement>('card')
const canSplit = computed(() => props.kind === 'split' || props.kind === 'cut')

const title = computed(() => {
  if (props.kind === 'split') return t('recipes.editor.split.count', { count: props.count })
  if (props.kind === 'full') return t('recipes.editor.split.full', { count: props.count })
  return t('recipes.editor.split.cutTitle')
})

const text = computed(() => {
  switch (props.kind) {
    case 'full':
      return t('recipes.editor.split.fullText', { max: STEPS_MAX, free: props.free }, props.free)
    case 'cut':
      return t('recipes.editor.split.cutText', { count: props.count })
    case 'cutFull':
      return t('recipes.editor.split.cutFullText', { max: STEPS_MAX })
    case 'cutLong':
      return t('recipes.editor.split.cutLongText', { max: STEP_TEXT_MAX })
    default:
      return null
  }
})

defineExpose({
  /** What a screen reader says when the card comes. */
  spoken: computed(() => (text.value ? `${title.value}. ${text.value}` : title.value)),
  scrollIntoView: () => card.value?.scrollIntoView?.({ block: 'nearest' }),
})
</script>

<template>
  <div ref="card" class="offer">
    <p class="title">{{ title }}</p>
    <p v-if="text" class="text">{{ text }}</p>
    <p v-if="canSplit && withIngredients" class="text">{{ t('recipes.editor.split.hint') }}</p>
    <div class="buttons">
      <BaseButton
        v-if="canSplit"
        variant="secondary"
        size="sm"
        wraps
        @click="$emit('split', $event)"
      >
        {{ t('recipes.editor.split.action', { count }) }}
      </BaseButton>
      <button type="button" class="keep" @click="$emit('keep')">
        {{ canSplit ? t('recipes.editor.split.keep') : t('recipes.editor.split.ok') }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.offer {
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: 0.75rem 0.875rem;
  border-radius: 1.125rem;
  background: var(--color-muted-bg);
  color: var(--color-text);
}

.title,
.text {
  margin: 0;
  overflow-wrap: anywhere;
}

.title {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
}

.text {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
}

.buttons {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 8px 12px;
  margin-top: 8px;
}

.keep {
  min-height: var(--size-touch);
  padding: 0 8px;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  text-decoration: underline;
  text-underline-offset: 0.2em;
  cursor: pointer;
}
</style>
