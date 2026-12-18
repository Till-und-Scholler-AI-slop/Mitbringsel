<script setup lang="ts">
import { useTemplateRef } from 'vue'

import SaveButton from './SaveButton.vue'

// The bar at the bottom of the end (designs "rezepte-weg3b-a7", "c1",
// "d5"): a hint and "Speichern" (SaveButton).
defineProps<{ hint: string; locked: boolean; saving: boolean }>()
defineEmits<{ save: [] }>()

const button = useTemplateRef<InstanceType<typeof SaveButton>>('button')

defineExpose({ focus: () => button.value?.focus() })
</script>

<template>
  <div class="footer">
    <p class="hint" aria-live="polite">{{ hint }}</p>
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

/* A window low for its font size (large fonts, a phone held sideways):
   the bar would take much of its height, so it scrolls with the page. */
@media (max-height: 32rem) {
  .footer {
    position: static;
  }
}
</style>
