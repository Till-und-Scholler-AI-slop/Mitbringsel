<script setup lang="ts">
import { useTemplateRef } from 'vue'

import BaseIcon from '@/components/base/BaseIcon.vue'

// The green head of the editor: X to close (or an arrow back), the title
// and a line on how the draft is kept.
defineProps<{ title: string; status: string; back?: boolean; buttonLabel: string }>()
defineEmits<{ action: [] }>()

const heading = useTemplateRef<HTMLHeadingElement>('heading')

defineExpose({ focus: () => heading.value?.focus() })
</script>

<template>
  <header class="bar">
    <button type="button" class="action" :aria-label="buttonLabel" @click="$emit('action')">
      <BaseIcon :name="back ? 'arrowLeft' : 'close'" :size="20" :stroke-width="2.75" />
    </button>
    <div class="text">
      <h1 ref="heading" class="title" tabindex="-1">{{ title }}</h1>
      <p class="status">{{ status }}</p>
    </div>
  </header>
</template>

<style scoped>
.bar {
  position: sticky;
  top: 0;
  z-index: 1;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  padding: calc(var(--space-2) + env(safe-area-inset-top)) var(--space-3) 0.875rem;
  border-radius: 0 0 var(--radius-xl) var(--radius-xl);
  background: var(--color-brand);
  color: var(--color-on-brand);
}

.action {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size-touch);
  height: var(--size-touch);
  box-sizing: border-box;
  padding: 0;
  border: var(--border-width-sm) solid currentColor;
  border-radius: var(--radius-full);
  background: transparent;
  color: inherit;
  cursor: pointer;
}

.text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.title {
  margin: 0;
  overflow: hidden;
  font-size: 1.25rem;
  font-weight: var(--font-weight-black);
  line-height: 1.5625rem;
  letter-spacing: -0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.status {
  margin: 0;
  overflow: hidden;
  font-size: 0.8125rem;
  font-weight: var(--font-weight-bold);
  line-height: 1.0625rem;
  opacity: 0.92;
  text-overflow: ellipsis;
  white-space: nowrap;
}

/* A window low for its font size (large fonts, a phone held sideways, the
   keyboard open on Android): the head would take much of its height, so it
   scrolls with the page. The bar at the bottom stays: it holds the way on
   and "Speichern". */
@media (max-height: 32rem) {
  .bar {
    position: static;
  }
}
</style>
