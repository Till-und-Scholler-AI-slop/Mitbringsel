<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'

// The red box when a page or section could not load its data: what failed
// (title), why (message, usually from useErrorMessage) and a retry button.
defineProps<{ title: string; message: string }>()
const emit = defineEmits<{ retry: [] }>()

const { t } = useI18n()
</script>

<template>
  <div class="failed" role="alert">
    <p class="failed-title">{{ title }}</p>
    <p>{{ message }}</p>
    <BaseButton variant="secondary" @click="emit('retry')">
      <BaseIcon name="retry" /> {{ t('common.retry') }}
    </BaseButton>
  </div>
</template>

<style scoped>
.failed {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-3);
  padding: var(--space-4);
  border: var(--border-width-md) solid var(--color-danger);
  border-radius: var(--radius-lg);
  background: var(--color-danger-surface);
  color: var(--color-danger-text);
}

.failed p {
  margin: 0;
}

.failed-title {
  font-weight: var(--font-weight-black);
}
</style>
