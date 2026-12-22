<script setup lang="ts">
import BaseIcon from './BaseIcon.vue'
import type { IconName } from './icons'

// A small message in the stack of toasts (design "kat-neu-gelandet"): one
// button with a name, a muted word next to it and what a press does. It
// belongs to something the user just did and can be missed, so it is quieter
// than a BaseToast: only as wide as its text, without a bar and a ×.
defineProps<{
  text: string
  detail: string | null
  icon: IconName
  actionLabel: string | null
  actionIcon: IconName | null
}>()
defineEmits<{ action: [] }>()
</script>

<template>
  <!-- The commas are for screen readers, which would run the words together. -->
  <button type="button" class="hint" @click="$emit('action')">
    <span class="badge" aria-hidden="true">
      <BaseIcon :name="icon" :size="16" :stroke-width="3" />
    </span>
    <span class="text">{{ text }}<span class="sr-only">, </span></span>
    <span v-if="detail" class="detail">{{ detail }}<span class="sr-only">, </span></span>
    <span v-if="actionLabel" class="action">
      {{ actionLabel }}
      <BaseIcon v-if="actionIcon" :name="actionIcon" :size="16" :stroke-width="2.75" />
    </span>
  </button>
</template>

<style scoped>
.hint {
  align-self: flex-start;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0 var(--space-2);
  max-width: 100%;
  min-height: 2.75rem;
  box-sizing: border-box;
  padding: var(--space-1) 0.875rem var(--space-1) var(--space-1-5);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-sticker-sm);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  line-height: 1.25;
  text-align: left;
  cursor: pointer;
  pointer-events: auto;
}

.badge {
  flex: none;
  display: grid;
  place-items: center;
  width: 1.75rem;
  height: 1.75rem;
  border-radius: var(--radius-full);
  background: var(--color-accent-mint);
  color: var(--color-on-accent);
}

.text,
.detail {
  min-width: 0;
  overflow-wrap: anywhere;
}

.detail {
  color: var(--color-text-muted);
}

.action {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  font-weight: var(--font-weight-heavy);
  text-decoration: underline;
  text-underline-offset: 3px;
}

@media (hover: hover) {
  .hint:hover {
    background: var(--color-bg);
  }
}

/* The stack is centered there. */
@media (min-width: 48rem) {
  .hint {
    align-self: center;
  }
}
</style>
