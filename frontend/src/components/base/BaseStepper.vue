<script setup lang="ts">
import { computed } from 'vue'

import BaseIcon from './BaseIcon.vue'

// −, the value, +: a whole number between min and max, e.g. the servings of
// a recipe. The group and both buttons have a label; the value is a live
// region, so a screen reader says it after each step. At a limit the button
// stays focusable (aria-disabled), so the focus does not jump away.
const props = withDefaults(
  defineProps<{
    label: string
    decreaseLabel: string
    increaseLabel: string
    min: number
    max: number
    step?: number
    /** How the value reads, e.g. "30 Min."; the number itself by default. */
    valueText?: string
    /**
     * The value stands elsewhere (e.g. in a label next to it): here it is
     * only read out, so the stepper takes the room of its two buttons.
     */
    valueHidden?: boolean
  }>(),
  { step: 1, valueText: undefined, valueHidden: false },
)

const model = defineModel<number>({ required: true })

const atMin = computed(() => model.value <= props.min)
const atMax = computed(() => model.value >= props.max)

function change(direction: -1 | 1) {
  if ((direction < 0 && atMin.value) || (direction > 0 && atMax.value)) return
  model.value = Math.min(props.max, Math.max(props.min, model.value + direction * props.step))
}
</script>

<template>
  <span class="stepper" role="group" :aria-label="label">
    <button
      type="button"
      class="step press-inset"
      :aria-label="decreaseLabel"
      :aria-disabled="atMin || undefined"
      @click="change(-1)"
    >
      <BaseIcon name="minus" :size="20" :stroke-width="2.75" />
    </button>
    <span :class="valueHidden ? 'sr-only' : 'value'" aria-live="polite">{{
      valueText ?? model
    }}</span>
    <button
      type="button"
      class="step step--up press-sticker"
      :aria-label="increaseLabel"
      :aria-disabled="atMax || undefined"
      @click="change(1)"
    >
      <BaseIcon name="plus" :size="20" :stroke-width="2.75" />
    </button>
  </span>
</template>

<style scoped>
.stepper {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
}

.step {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size-touch);
  height: var(--size-touch);
  box-sizing: border-box;
  padding: 0;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  cursor: pointer;
}

/* Plus is the step people take most: the sticker look of a primary button. */
.step--up {
  border-color: var(--color-primary-contrast);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
}

.step[aria-disabled='true'] {
  opacity: 0.45;
  cursor: default;
}

.value {
  min-width: 2rem;
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-black);
  font-variant-numeric: tabular-nums;
  text-align: center;
}

/* A narrow window, as with a large font on the phone: where the row is too
   short, the buttons get smaller, but stay easy to hit. */
@media (width < 18rem) {
  .stepper {
    flex: 0 1 auto;
    max-width: 100%;
  }

  .step {
    flex: 0 1 var(--size-touch);
    min-width: 44px;
    height: auto;
    aspect-ratio: 1;
  }
}
</style>
