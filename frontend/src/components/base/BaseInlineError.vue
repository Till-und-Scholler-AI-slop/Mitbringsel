<script setup lang="ts">
import { useTemplateRef } from 'vue'

import BaseIcon from './BaseIcon.vue'

// The red line when an action failed (creating a link, saving, deleting):
// alert icon and what went wrong, announced at once (role="alert").
// `boxed` frames it in a red box, where it stands apart from the content
// around it (household menu, invites card). Font size and the place in the
// layout (margins, flex-basis, ...) come from the caller via a class.
withDefaults(defineProps<{ text: string; boxed?: boolean }>(), { boxed: false })

const root = useTemplateRef<HTMLParagraphElement>('root')

// For callers that move the focus to the error (with tabindex="-1").
defineExpose({ focus: () => root.value?.focus() })
</script>

<template>
  <p ref="root" :class="['inline-error', { 'inline-error--boxed': boxed }]" role="alert">
    <BaseIcon name="alert" /> <span class="text">{{ text }}</span>
  </p>
</template>

<style scoped>
.inline-error {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  color: var(--color-danger-text);
  font-weight: var(--font-weight-bold);
}

.inline-error :deep(svg) {
  flex: none;
}

/* A word wider than the line (large fonts) breaks instead of running over
   the border of the box. For that the text and, in a caller's flex row, the
   whole line may get narrower than the word (min-width). */
.text {
  min-width: 0;
  overflow-wrap: break-word;
}

.inline-error--boxed {
  padding: var(--space-3);
  border: var(--border-width-md) solid var(--color-danger);
  border-radius: var(--radius-md);
  background: var(--color-danger-surface);
}
</style>
