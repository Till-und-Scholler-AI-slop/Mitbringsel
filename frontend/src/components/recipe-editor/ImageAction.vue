<script setup lang="ts">
import { useId } from 'vue'

import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'

// One row of the sheet "Bild zum Rezept" (design "rezepte-weg3b-b4"): a
// round icon, what it does and, below, what follows from it. `locked` keeps
// it focusable but off (aria-disabled); `detail` may then say why.
const props = withDefaults(
  defineProps<{
    icon: IconName
    title: string
    detail?: string
    danger?: boolean
    locked?: boolean
  }>(),
  { detail: undefined, danger: false, locked: false },
)
const emit = defineEmits<{ choose: [event: MouseEvent] }>()
const id = useId()

function onClick(event: MouseEvent) {
  if (!props.locked) emit('choose', event)
}
</script>

<template>
  <button
    type="button"
    :class="['action', { 'action--danger': danger }]"
    :aria-disabled="locked || undefined"
    :aria-labelledby="`${id}-title`"
    :aria-describedby="detail ? `${id}-detail` : undefined"
    @click="onClick"
  >
    <span class="icon"><BaseIcon :name="icon" :size="20" :stroke-width="2.25" /></span>
    <span class="text">
      <span :id="`${id}-title`" class="title">{{ title }}</span>
      <span v-if="detail" :id="`${id}-detail`" class="detail">{{ detail }}</span>
    </span>
  </button>
</template>

<style scoped>
.action {
  display: flex;
  align-items: center;
  gap: 0.875rem;
  width: 100%;
  min-height: 3.5rem;
  box-sizing: border-box;
  padding: var(--space-1-5) var(--space-1);
  border: 0;
  border-radius: var(--radius-md);
  background: transparent;
  color: var(--color-text);
  font: inherit;
  text-align: left;
}

.icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  box-sizing: border-box;
  border: var(--border-width-sm) solid currentcolor;
  border-radius: var(--radius-full);
}

.text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow-wrap: break-word;
}

.title {
  font-size: 1.0625rem;
  font-weight: var(--font-weight-black);
  line-height: 1.375rem;
}

.detail {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
}

.action--danger {
  color: var(--color-danger-text);
}

.action[aria-disabled='true'] {
  color: var(--color-text-muted);
  cursor: default;
}

.action[aria-disabled='true'] .icon {
  border-style: dashed;
}

/* A large font on the phone: the words get the whole width. */
@media (width < 18rem) {
  .action {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-1-5);
  }
}

@media (hover: hover) {
  .action:not([aria-disabled='true']):hover {
    background: var(--color-bg);
  }
}
</style>
