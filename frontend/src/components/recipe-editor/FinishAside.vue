<script setup lang="ts">
import { useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useRecipeDraft } from '@/composables/useRecipeDraft'

import ClassifyCard from './ClassifyCard.vue'
import DeleteRecipeButton from './DeleteRecipeButton.vue'
import DurationRow from './DurationRow.vue'
import EditorPicture from './EditorPicture.vue'
import IngredientSlip from './IngredientSlip.vue'
import SourceRow from './SourceRow.vue'
import VisibilityPicker from './VisibilityPicker.vue'

// The right column of the two (designs "rezepte-weg3b-d6", "d7"): what
// "Zum Schluss" holds on the phone next to the steps. The picture, the slip,
// which grows with the steps and whose "ändern" opens a step, what is
// optional, the hint on saving (`alert`: in red with a bin, the recipe was
// deleted elsewhere, #409) and, for a saved recipe, "Rezept löschen".
withDefaults(defineProps<{ hint: string; deletable: boolean; alert?: boolean }>(), {
  alert: false,
})
defineEmits<{ image: []; change: [step: number]; delete: [] }>()

const { t } = useI18n()
const draft = useRecipeDraft()
const headingId = useId()
const source = useTemplateRef<InstanceType<typeof SourceRow>>('source')

defineExpose({ focusSource: () => source.value?.focus() })
</script>

<template>
  <!-- A heading of its own, so its headings (the slip, "Einordnen") are
       not under the one of the open step. -->
  <aside class="finish" :aria-labelledby="headingId">
    <h2 :id="headingId" class="sr-only">{{ t('recipes.editor.aside') }}</h2>
    <EditorPicture @open="$emit('image')" />
    <IngredientSlip
      heading
      :content="draft.content.value"
      :recipe-locale="draft.locale.value"
      @change="$emit('change', $event)"
    />
    <DurationRow />
    <SourceRow ref="source" />
    <ClassifyCard />
    <VisibilityPicker />
    <p :class="['hint', { 'hint--alert': alert }]" aria-live="polite">
      <BaseIcon v-if="alert" class="hint-icon" name="trash" :size="16" :stroke-width="2.5" />
      {{ hint }}
    </p>
    <DeleteRecipeButton v-if="deletable" @delete="$emit('delete')" />
  </aside>
</template>

<style scoped>
.finish {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
}

.hint {
  margin: 0;
  padding: 0 var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
}

.hint--alert {
  color: var(--color-danger-text);
}

.hint-icon {
  display: inline-block;
  margin-right: 0.375rem;
  vertical-align: -3px;
}
</style>
