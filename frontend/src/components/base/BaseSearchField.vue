<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from './BaseIcon.vue'

// A round search field with a magnifier and a button that empties it. The
// label is its name for screen readers and stands in the empty field.
defineProps<{ label: string }>()

const search = defineModel<string>({ required: true })

const { t } = useI18n()
const input = useTemplateRef<HTMLInputElement>('input')

// The button goes away with the text, so the focus goes back into the field.
function clear() {
  search.value = ''
  input.value?.focus()
}
</script>

<template>
  <label class="field">
    <BaseIcon class="icon" name="search" :size="20" :stroke-width="2.5" />
    <input
      ref="input"
      v-model="search"
      class="input"
      type="search"
      enterkeyhint="search"
      autocomplete="off"
      :aria-label="label"
      :placeholder="label"
    />
    <button
      v-if="search"
      type="button"
      class="clear press-inset"
      :aria-label="t('common.clearSearch')"
      @click="clear"
    >
      <BaseIcon name="close" :size="18" :stroke-width="2.75" />
    </button>
  </label>
</template>

<style scoped>
.field {
  display: flex;
  align-items: center;
  gap: 10px;
  min-width: 0;
  min-height: 3.375rem;
  box-sizing: border-box;
  padding: 0 5px 0 var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-field);
  color: var(--color-text);
  cursor: text;
}

.field:focus-within {
  box-shadow:
    0 0 0 3px var(--color-bg),
    0 0 0 6px var(--color-focus);
}

.icon {
  flex: none;
}

.input {
  flex: 1;
  min-width: 0;
  /* 44px of target also at 200 % font size, where the text sets the height. */
  min-height: 44px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-semibold);
  /* A label too long for the field, as with a large font. */
  text-overflow: ellipsis;
  appearance: none;
}

/* The field shows the ring; the browser's own clear button is ours. */
.input:focus-visible {
  outline: none;
}

.input::-webkit-search-cancel-button,
.input::-webkit-search-decoration {
  appearance: none;
}

.input::placeholder {
  color: var(--color-text-muted);
  opacity: 1;
}

.clear {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: var(--color-muted-bg);
  color: var(--color-text);
  cursor: pointer;
}
</style>
