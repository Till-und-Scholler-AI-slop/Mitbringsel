<script setup lang="ts">
import { useTemplateRef } from 'vue'

import BaseIcon from '@/components/base/BaseIcon.vue'

import SaveButton from './SaveButton.vue'

// The bar at the bottom of the end (designs "rezepte-weg3b-a7", "c1",
// "d5"): a hint and "Speichern" (SaveButton). `alert` shows the hint in
// red with a bin: the recipe was deleted elsewhere (#409).
withDefaults(defineProps<{ hint: string; locked: boolean; saving: boolean; alert?: boolean }>(), {
  alert: false,
})
defineEmits<{ save: [] }>()

const button = useTemplateRef<InstanceType<typeof SaveButton>>('button')

defineExpose({
  focus: () => button.value?.focus(),
  hasFocus: () => button.value?.hasFocus() ?? false,
})
</script>

<template>
  <div class="footer">
    <p :class="['hint', { 'hint--alert': alert }]" aria-live="polite">
      <BaseIcon v-if="alert" class="hint-icon" name="trash" :size="16" :stroke-width="2.5" />
      {{ hint }}
    </p>
    <SaveButton ref="button" :locked="locked" :saving="saving" @save="$emit('save')" />
  </div>
</template>

<style scoped>
.footer {
  position: sticky;
  bottom: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.625rem var(--space-3);
  padding: 0.625rem var(--space-3) calc(0.875rem + env(safe-area-inset-bottom));
  border-top: 1.5px solid var(--color-divider);
  background: var(--color-bg);
}

.hint {
  flex: 1 1 10rem;
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  line-height: 1.25rem;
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
