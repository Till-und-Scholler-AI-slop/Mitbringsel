<script setup lang="ts">
import { computed, nextTick, ref } from 'vue'

import BaseIcon from './BaseIcon.vue'

// A native checkbox with its label from the slot, so a click on the label,
// the space key and "mixed" for screen readers come with the browser.
// `indeterminate` is the third state of a box that stands for several others
// ("some of them"); it goes before the value.
const props = defineProps<{ indeterminate?: boolean; disabled?: boolean }>()
const model = defineModel<boolean>({ required: true })

defineSlots<{ default(): unknown }>()

// Attributes such as aria-describedby belong on the <input>; class and style
// place the whole component.
defineOptions({ inheritAttrs: false })

const input = ref<HTMLInputElement | null>(null)
const mark = computed(() => (props.indeterminate ? 'minus' : model.value ? 'check' : null))

// A click changes the box in the browser at once and ends "indeterminate".
// The parent may answer with something else, e.g. "all" deselects everything
// after "some": value and props stay the same then, so Vue would not touch
// the box. It is set to what they say.
async function onChange(event: Event) {
  model.value = (event.target as HTMLInputElement).checked
  await nextTick()
  if (!input.value) return
  input.value.checked = model.value
  input.value.indeterminate = props.indeterminate
}
</script>

<template>
  <label
    :class="['checkbox', { 'checkbox--disabled': disabled }, $attrs.class]"
    :style="$attrs.style"
  >
    <span class="control">
      <input
        v-bind="{ ...$attrs, class: undefined, style: undefined }"
        ref="input"
        class="box"
        type="checkbox"
        :checked="model"
        :indeterminate="indeterminate"
        :disabled="disabled"
        @change="onChange"
      />
      <BaseIcon v-if="mark" class="mark" :name="mark" :size="16" :stroke-width="3.5" />
    </span>
    <span class="label"><slot /></span>
  </label>
</template>

<style scoped>
.checkbox {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  min-width: 0;
  min-height: var(--size-touch);
  box-sizing: border-box;
  padding: var(--space-1) 0;
  cursor: pointer;
}

.checkbox--disabled {
  color: var(--color-text-muted);
  cursor: not-allowed;
}

.control {
  flex: none;
  display: grid;
  place-items: center;
}

/* The box of an item row (ItemRow), drawn by the input itself. */
.box {
  grid-area: 1 / 1;
  appearance: none;
  width: 1.75rem;
  height: 1.75rem;
  margin: 0;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-sm);
  background: var(--color-surface);
  cursor: inherit;
}

.mark {
  grid-area: 1 / 1;
  /* Grows with the font like the box. */
  width: 1rem;
  height: 1rem;
  color: var(--color-text);
  pointer-events: none;
}

.box:enabled:checked:not(:indeterminate) {
  border-color: var(--color-success);
  background: var(--color-success);
}

.box:enabled:checked:not(:indeterminate) + .mark {
  color: var(--color-on-success);
}

.box:disabled {
  border-color: var(--color-text-muted);
  border-style: dashed;
  background: transparent;
}

.box:disabled + .mark {
  color: var(--color-text-muted);
}

.label {
  min-width: 0;
  overflow-wrap: break-word;
  hyphens: auto;
}
</style>
