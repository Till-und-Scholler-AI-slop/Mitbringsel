<script setup lang="ts">
import { computed, useId } from 'vue'

import BaseIcon from './BaseIcon.vue'

// The frame of a form field: label (with an optional word next to it), the
// control from the default slot, and below it the hint or the error. The
// slot gets the attributes that tie the control to label and message, so
// BaseInput and BaseTextarea only bring their control.
const props = defineProps<{
  label: string
  /** Shown instead of the hint; also marks the field as invalid. */
  error?: string | null
  hint?: string
  /** A short word next to the label, e.g. "required" or "optional". */
  aside?: string
}>()

defineSlots<{
  default(props: {
    id: string
    invalid: true | undefined
    describedBy: string | undefined
  }): unknown
  /** More in the label row, after the aside (e.g. a character counter). */
  'label-end'(): unknown
}>()

const id = useId()
const messageId = `${id}-message`
const invalid = computed(() => (props.error ? true : undefined))
const describedBy = computed(() => (props.error || props.hint ? messageId : undefined))
</script>

<template>
  <div class="field">
    <div class="label-row">
      <label :for="id" class="label">{{ label }}</label>
      <span v-if="aside" class="aside">{{ aside }}</span>
      <slot name="label-end" />
    </div>
    <slot :id="id" :invalid="invalid" :described-by="describedBy" />
    <p v-if="error" :id="messageId" class="message message--error" role="alert">
      <BaseIcon name="alert" :size="18" />
      <span>{{ error }}</span>
    </p>
    <p v-else-if="hint" :id="messageId" class="message">{{ hint }}</p>
  </div>
</template>

<style scoped>
.field {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

.label-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
}

.label {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
}

/* Pushes itself and what follows (the counter) to the right edge. */
.aside {
  margin-left: auto;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
}

.message {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  overflow-wrap: break-word;
}

.message--error {
  color: var(--color-danger-text);
  font-weight: var(--font-weight-bold);
}
</style>
