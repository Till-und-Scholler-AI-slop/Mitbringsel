<script setup lang="ts">
import { useI18n } from 'vue-i18n'

// What deleting does, in a red box. Without any household the list is
// shorter: there is nobody else the deletion touches.
defineProps<{ hasHouseholds: boolean }>()

const { t } = useI18n()
</script>

<template>
  <section class="consequences" aria-labelledby="consequences-title">
    <h3 id="consequences-title" class="title">{{ t('accountDeletion.consequences.title') }}</h3>
    <ul class="list">
      <template v-if="hasHouseholds">
        <li>{{ t('accountDeletion.consequences.leaveAll') }}</li>
        <li>{{ t('accountDeletion.consequences.activity') }}</li>
      </template>
      <li v-else>{{ t('accountDeletion.consequences.accountOnly') }}</li>
      <li>{{ t('accountDeletion.consequences.irreversible') }}</li>
    </ul>
  </section>
</template>

<style scoped>
.consequences {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: 0.875rem var(--space-4);
  border: var(--border-width-md) solid var(--color-danger);
  border-radius: var(--radius-lg);
  background: var(--color-danger-surface);
}

.title {
  margin: 0;
  color: var(--color-danger-text);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
}

.list {
  margin: 0;
  padding-left: 1.125rem;
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.3125rem;
}
</style>
