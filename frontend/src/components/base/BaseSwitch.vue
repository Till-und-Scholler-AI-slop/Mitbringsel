<script setup lang="ts">
import { ref } from 'vue'

// Turns something on or off at once, with its name from the slot. For a choice
// that only counts with a later "Speichern", take BaseCheckbox.
// The name stays the same in both states; on or off is said by aria-checked.
const model = defineModel<boolean>({ required: true })

defineSlots<{ default(): unknown }>()

const button = ref<HTMLButtonElement | null>(null)
defineExpose({ focus: () => button.value?.focus() })

// A held Enter would switch back and forth.
function onEnter(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault()
}
</script>

<template>
  <button
    ref="button"
    type="button"
    class="switch"
    role="switch"
    :aria-checked="model"
    @click="model = !model"
    @keydown.enter="onEnter"
  >
    <span class="label"><slot /></span>
    <span class="track" aria-hidden="true"><span class="thumb" /></span>
  </button>
</template>

<style scoped>
.switch {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  max-width: 100%;
  min-height: var(--size-button-sm);
  padding: 0 var(--space-1) 0 var(--space-2);
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
  line-height: 1.25rem;
  text-align: left;
  cursor: pointer;
}

/* A long word on a small phone with a large font. */
.label {
  min-width: 0;
  overflow-wrap: break-word;
  hyphens: auto;
}

/* Grows with the font, but only so far that the label keeps its place. */
.track {
  --thumb: min(1rem, 24px);

  flex: none;
  display: flex;
  align-items: center;
  box-sizing: border-box;
  width: calc(3 * var(--thumb));
  height: calc(1.75 * var(--thumb));
  padding: 0 3px;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  transition: background-color var(--duration-press);
}

.thumb {
  width: var(--thumb);
  height: var(--thumb);
  border-radius: var(--radius-full);
  background: var(--color-text-muted);
  transition: transform var(--duration-press);
}

.switch[aria-checked='true'] .track {
  background: var(--color-selected-bg);
}

/* To the other end: the inner width of the track less the thumb. */
.switch[aria-checked='true'] .thumb {
  background: var(--color-selected-text);
  transform: translateX(calc(2 * var(--thumb) - 2 * var(--border-width-md) - 6px));
}

@media (prefers-reduced-motion: reduce) {
  .track,
  .thumb {
    transition: none;
  }
}

/* High contrast replaces the backgrounds, and the thumb is nothing else. */
@media (forced-colors: active) {
  .thumb {
    background: ButtonText;
  }

  .switch[aria-checked='true'] .track {
    background: Highlight;
  }

  .switch[aria-checked='true'] .thumb {
    background: HighlightText;
  }
}
</style>
