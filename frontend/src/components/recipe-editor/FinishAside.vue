<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

import RecipeCover from '@/components/recipes/RecipeCover.vue'
import { useRecipeDraft } from '@/composables/useRecipeDraft'

import ClassifyCard from './ClassifyCard.vue'
import DeleteRecipeButton from './DeleteRecipeButton.vue'
import DurationRow from './DurationRow.vue'
import IngredientSlip from './IngredientSlip.vue'
import VisibilityPicker from './VisibilityPicker.vue'

// The right column of the two (designs "rezepte-weg3b-d6", "d7"): what
// "Zum Schluss" holds on the phone next to the steps. The cover, the slip,
// which grows with the steps and whose "ändern" opens a step, what is
// optional, the hint on saving and, for a saved recipe, "Rezept löschen".
defineProps<{ hint: string; deletable: boolean }>()
defineEmits<{ change: [step: number]; delete: [] }>()

const { t } = useI18n()
const draft = useRecipeDraft()
const headingId = useId()
</script>

<template>
  <!-- A heading of its own, so its headings (the slip, the duration) are
       not under the one of the open step. -->
  <aside class="finish" :aria-labelledby="headingId">
    <h2 :id="headingId" class="sr-only">{{ t('recipes.editor.aside') }}</h2>
    <RecipeCover :recipe-id="draft.id" :title="draft.content.value.title" />
    <IngredientSlip heading :content="draft.content.value" @change="$emit('change', $event)" />
    <DurationRow narrow />
    <ClassifyCard />
    <VisibilityPicker />
    <p class="hint" aria-live="polite">{{ hint }}</p>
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
</style>
