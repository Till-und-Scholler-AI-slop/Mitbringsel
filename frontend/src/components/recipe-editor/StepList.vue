<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'

import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { stepIngredients } from '@/services/recipeEditor'

import StepEditor from './StepEditor.vue'
import StepRow from './StepRow.vue'

// The steps of the recipe as a list: the open one with its ingredients
// (StepEditor), the ones before and after it folded as rows that open them.
defineEmits<{ open: [index: number] }>()

const draft = useRecipeDraft()
const stepEditor = useTemplateRef<InstanceType<typeof StepEditor>>('stepEditor')

const steps = computed(() => draft.content.value.steps ?? [])
const active = computed(() => draft.editor.value.active)

defineExpose({
  focusText: () => stepEditor.value?.focusText(),
  focusLine: () => stepEditor.value?.focusLine(),
  commitLine: () => stepEditor.value?.commitLine() ?? true,
  focusArea: () => stepEditor.value?.focusArea() ?? null,
})
</script>

<template>
  <ol class="steps">
    <li v-for="(text, i) in steps.slice(0, active)" :key="`before-${i}`">
      <StepRow
        :index="i"
        :text="text"
        :ingredient-count="stepIngredients(draft.content.value, i).length"
        @open="$emit('open', i)"
      />
    </li>
    <li>
      <StepEditor ref="stepEditor" :index="active" />
    </li>
    <li v-for="(text, i) in steps.slice(active + 1)" :key="`after-${i}`">
      <StepRow
        :index="active + 1 + i"
        :text="text"
        :ingredient-count="stepIngredients(draft.content.value, active + 1 + i).length"
        @open="$emit('open', active + 1 + i)"
      />
    </li>
  </ol>
</template>

<style scoped>
.steps {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  margin: 0;
  padding: 0;
  list-style: none;
}
</style>
