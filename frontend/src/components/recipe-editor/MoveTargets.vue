<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import StepBadge from './StepBadge.vue'

// Under the field while an ingredient is corrected (design board
// "rezepte-kochen-schieben-a-wahl"): the numbers of the other steps, in the
// colors they have in the list below. A tap moves the ingredient there.
const props = defineProps<{ index: number; stepCount: number }>()
defineEmits<{ move: [to: number, event: MouseEvent]; cancel: [] }>()

const { t } = useI18n()
const labelId = useId()
const others = computed(() =>
  Array.from({ length: props.stepCount }, (_, i) => i).filter((i) => i !== props.index),
)
</script>

<template>
  <div class="move" role="group" :aria-labelledby="labelId" @keydown.esc="$emit('cancel')">
    <p :id="labelId" class="label">{{ t('recipes.editor.move.label') }}</p>
    <div class="targets">
      <button
        v-for="i in others"
        :key="i"
        type="button"
        class="target"
        :aria-label="t('recipes.editor.move.to', { n: i + 1 })"
        @click="$emit('move', i, $event)"
      >
        <StepBadge :index="i" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.move {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-2);
}

.label {
  margin: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
}

/* The badge is smaller than its button: its edge lines up with the label. */
.targets {
  display: flex;
  flex-wrap: wrap;
  margin-left: -5px;
}

.target {
  display: grid;
  place-items: center;
  width: var(--size-touch);
  height: var(--size-touch);
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  cursor: pointer;
}
</style>
