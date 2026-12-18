<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import RecipeCover from '@/components/recipes/RecipeCover.vue'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { CARD_CODES } from '@/composables/useRecipeSave'
import { trimSpace } from '@/services/recipeContent'
import { forSaving, type SaveProblem } from '@/services/recipeEditor'

import ClassifyCard from './ClassifyCard.vue'
import DurationRow from './DurationRow.vue'
import IngredientSlip from './IngredientSlip.vue'
import MissingCard from './MissingCard.vue'
import VisibilityPicker from './VisibilityPicker.vue'

// The end of the editor, "Zum Schluss" (designs "rezepte-weg3b-a7", "c1",
// "d2", "d5"): the cover, the name with what the recipe has and the way
// back to the steps, after a try to save what is still missing, the slip,
// and what is optional: duration, classification, who sees it. The picture
// comes later in place of the cover.
defineEmits<{ steps: []; change: [step: number]; fix: [problem: SaveProblem] }>()

const { t } = useI18n()
const draft = useRecipeDraft()
const heading = useTemplateRef<HTMLHeadingElement>('heading')
const missingCard = useTemplateRef<InstanceType<typeof MissingCard>>('missingCard')

const named = computed(() => trimSpace(draft.content.value.title) !== '')
const title = computed(() => trimSpace(draft.content.value.title) || t('recipes.list.untitled'))
const summary = computed(() =>
  [
    t('recipes.list.servings', { count: draft.content.value.servings }),
    // As many steps as are saved: a single one without a text is none.
    t('recipes.editor.end.stepCount', forSaving(draft.content.value).steps?.length ?? 0),
  ].join(' · '),
)
const rejected = computed(() => {
  const code = draft.rejected.value
  return code && CARD_CODES.includes(code) ? code : null
})
const showMissing = computed(
  () => draft.tried.value && (draft.missing.value.length > 0 || rejected.value !== null),
)

defineExpose({
  focus: () => heading.value?.focus(),
  focusMissing: () => missingCard.value?.focus(),
})
</script>

<template>
  <section class="end">
    <RecipeCover :recipe-id="draft.id" :title="draft.content.value.title" />
    <div class="top">
      <div class="names">
        <h2 ref="heading" :class="['title', { 'title--untitled': !named }]" tabindex="-1">
          {{ title }}
        </h2>
        <span class="summary">{{ summary }}</span>
      </div>
      <button type="button" class="steps" @click="$emit('steps')">
        <BaseIcon name="pencil" :size="18" :stroke-width="2.75" />
        {{ t('recipes.editor.end.steps') }}
      </button>
    </div>
    <MissingCard
      v-if="showMissing"
      ref="missingCard"
      :problems="draft.missing.value"
      :rejected="rejected"
      @fix="$emit('fix', $event)"
    />
    <IngredientSlip heading :content="draft.content.value" @change="$emit('change', $event)" />
    <DurationRow />
    <ClassifyCard />
    <VisibilityPicker />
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
  /* Below the name once both do not fit side by side (large fonts). */
  flex: 1 1 12rem;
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
  hyphens: auto;
}

.title--untitled {
  color: var(--color-text-muted);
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
</style>
