<script setup lang="ts">
import BaseField from './BaseField.vue'

// The multi-line sibling of BaseInput, in the same frame (BaseField: label,
// hint, error). No native maxlength either: the error says what is too long.
withDefaults(
  defineProps<{
    label: string
    /** Shown instead of the hint; also marks the field as invalid. */
    error?: string | null
    hint?: string
    /** A short word next to the label, e.g. "optional". */
    aside?: string
    rows?: number
  }>(),
  { error: null, hint: undefined, aside: undefined, rows: 2 },
)

const model = defineModel<string>({ required: true })

// Everything else (placeholder, autofocus, ...) belongs on the <textarea>.
defineOptions({ inheritAttrs: false })
</script>

<template>
  <BaseField :label="label" :error="error" :hint="hint" :aside="aside">
    <template #default="{ id, invalid, describedBy }">
      <textarea
        :id="id"
        v-model="model"
        v-bind="$attrs"
        class="textarea"
        :rows="rows"
        :aria-invalid="invalid"
        :aria-describedby="describedBy"
      />
    </template>
  </BaseField>
</template>

<style scoped>
.textarea {
  width: 100%;
  min-height: 4.375rem;
  box-sizing: border-box;
  padding: var(--space-3) var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-md);
  line-height: 1.375;
  font-weight: var(--font-weight-medium);
  resize: none;
}

.textarea[aria-invalid='true'] {
  border-color: var(--color-danger);
  background: var(--color-danger-surface);
}

.textarea::placeholder {
  color: var(--color-text-muted);
}
</style>
