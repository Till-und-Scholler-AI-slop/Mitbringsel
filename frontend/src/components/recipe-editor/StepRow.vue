<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { trimSpace } from '@/services/recipeContent'

import StepBadge from './StepBadge.vue'

// A step that is not open: its number, the start of its text and the names of
// its ingredients, so one sees where a moved one went. A tap opens it. The label says what the button does,
// the text it shows describes it, so screen readers tell the steps apart.
const props = defineProps<{ index: number; text: string; ingredients: string[] }>()
defineEmits<{ open: [] }>()

const { t } = useI18n()
const id = useId()
const shown = computed(() => trimSpace(props.text) || t('recipes.editor.step.empty'))
const named = computed(() =>
  t(
    'recipes.editor.step.ingredients',
    { names: props.ingredients.join(', ') },
    props.ingredients.length,
  ),
)
</script>

<template>
  <button
    type="button"
    class="row"
    :aria-label="t('recipes.editor.step.open', { n: index + 1 })"
    :aria-describedby="`${id}-first ${id}-named`"
    @click="$emit('open')"
  >
    <StepBadge :index="index" />
    <span class="text">
      <span :id="`${id}-first`" class="first">{{ shown }}</span>
      <span :id="`${id}-named`" class="named">{{ named }}</span>
    </span>
    <BaseIcon class="chevron" name="chevronDown" :size="20" :stroke-width="2.75" />
  </button>
</template>

<style scoped>
.row {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  width: 100%;
  min-height: 3.625rem;
  box-sizing: border-box;
  padding: var(--space-2) var(--space-3) var(--space-2) 0.625rem;
  border: 0;
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.first {
  overflow: hidden;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* At most two lines, so many ingredients do not push the steps apart. */
.named {
  display: -webkit-box;
  overflow: hidden;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 2;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-bold);
  overflow-wrap: anywhere;
}

.chevron {
  flex: none;
  color: var(--color-text-muted);
}

/* A large font: a line holds one word or less. */
@media (width < 18rem) {
  .named {
    -webkit-line-clamp: 6;
    hyphens: auto;
  }
}
</style>
