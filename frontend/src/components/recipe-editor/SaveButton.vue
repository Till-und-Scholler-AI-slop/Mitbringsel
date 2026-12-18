<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseSpinner from '@/components/base/BaseSpinner.vue'

// "Speichern" of the recipe editor: in the bar at the end (SaveFooter) and,
// smaller (`compact`), in the head of the two columns (EditorColumns).
// Saving can always be tried, the editor then says what is missing; only
// offline it is locked (aria-disabled, so it keeps the focus and the hint
// says why; `reason` names the element that says it, where it is not next
// to the button). While saving it stays where it is, busy.
withDefaults(
  defineProps<{ locked: boolean; saving: boolean; compact?: boolean; reason?: string }>(),
  { compact: false, reason: undefined },
)
defineEmits<{ save: [] }>()

const { t } = useI18n()
const button = useTemplateRef<HTMLButtonElement>('button')

defineExpose({
  focus: () => button.value?.focus(),
  hasFocus: () => document.activeElement === button.value,
})
</script>

<template>
  <button
    ref="button"
    type="button"
    :class="['save', { 'save--compact': compact }, locked ? 'save--locked' : 'press-sticker']"
    :aria-disabled="locked || saving || undefined"
    :aria-busy="saving || undefined"
    :aria-describedby="(locked && reason) || undefined"
    @click="!locked && !saving && $emit('save')"
  >
    <BaseIcon v-if="locked" name="cloudOff" :size="20" :stroke-width="2.5" />
    <BaseSpinner v-else-if="saving" :size="20" />
    {{ t('recipes.editor.end.save') }}
  </button>
</template>

<style scoped>
.save {
  flex: 0 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-width: 8.5rem;
  min-height: 3.625rem;
  box-sizing: border-box;
  margin-left: auto;
  padding: 0 var(--space-5);
  border: var(--border-width-md) solid var(--color-primary-contrast);
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
  font: inherit;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}

.save--compact {
  flex: none;
  min-width: 0;
  min-height: var(--size-touch);
  margin-left: 0;
  padding: 0 1.375rem;
  font-size: var(--font-size-md);
}

.save--locked {
  border-style: dashed;
  border-color: var(--color-text-muted);
  background: transparent;
  color: var(--color-text-muted);
  box-shadow: none;
  cursor: default;
}
</style>
