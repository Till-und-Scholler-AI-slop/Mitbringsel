<script setup lang="ts">
import { useId } from 'vue'

// One of the ways out of a sheet with two choices (design
// "rezepte-zustand2-konflikt-a"): a large button with what it does and,
// below, what follows from it. `locked` keeps it focusable but off
// (aria-disabled), e.g. offline; `detail` then says why. The button is named
// by what it does; the detail is its description.
withDefaults(
  defineProps<{ title: string; detail: string; primary?: boolean; locked?: boolean }>(),
  { primary: false, locked: false },
)
const emit = defineEmits<{ choose: [] }>()
const titleId = useId()
const detailId = useId()
</script>

<template>
  <button
    type="button"
    :class="['choice', primary ? 'choice--primary' : null, locked ? null : 'press-sticker']"
    :aria-disabled="locked || undefined"
    :aria-labelledby="titleId"
    :aria-describedby="detailId"
    @click="!locked && emit('choose')"
  >
    <span :id="titleId" class="title">{{ title }}</span>
    <span :id="detailId" class="detail">{{ detail }}</span>
  </button>
</template>

<style scoped>
.choice {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 2px;
  width: 100%;
  min-height: 4rem;
  box-sizing: border-box;
  padding: 0.625rem 1.125rem 0.6875rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: 1.375rem;
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-sticker);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.choice--primary {
  border-color: var(--color-primary-contrast);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
}

.choice[aria-disabled='true'] {
  border-style: dashed;
  border-color: var(--color-text-muted);
  background: transparent;
  color: var(--color-text-muted);
  box-shadow: none;
  cursor: default;
}

.title {
  font-size: 1.0625rem;
  font-weight: var(--font-weight-black);
  line-height: 1.375rem;
}

.detail {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
}

.choice:not(.choice--primary) .detail {
  color: var(--color-text-muted);
}
</style>
