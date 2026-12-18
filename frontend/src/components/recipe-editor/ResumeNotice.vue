<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'

// Opening a draft written a while ago: when it was and where the user was.
defineProps<{ when: string; step: number }>()

const { t } = useI18n()
</script>

<template>
  <div class="notice" role="status">
    <span class="icon" aria-hidden="true"><BaseIcon name="history" :size="20" /></span>
    <span class="text">
      <span class="title">{{ t('recipes.editor.resume.title', { when }) }}</span>
      <span>{{ t('recipes.editor.resume.text', { step }) }}</span>
    </span>
  </div>
</template>

<style scoped>
.notice {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 0.625rem 0.875rem;
  border-radius: 1.125rem;
  background: var(--color-muted-bg);
  color: var(--color-text);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
}

.icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.25rem;
  height: 2.25rem;
  box-sizing: border-box;
  border: var(--border-width-sm) solid currentColor;
  border-radius: var(--radius-full);
}

.text {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.title {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
}
</style>
