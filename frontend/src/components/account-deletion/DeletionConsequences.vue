<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

import IconBadge from './IconBadge.vue'

// What deleting does, in a red box. Without any household the list is
// shorter: there is nobody else the deletion touches. The recipes line is
// always there: they go with the account in any case, and public recipes
// (later) reach others without a household too.
defineProps<{ hasHouseholds: boolean }>()

const { t } = useI18n()
const titleId = useId()
</script>

<template>
  <section class="consequences" :aria-labelledby="titleId">
    <IconBadge icon="alert" tone="danger" />
    <div class="content">
      <h3 :id="titleId" class="title">{{ t('accountDeletion.consequences.title') }}</h3>
      <ul class="list">
        <template v-if="hasHouseholds">
          <li>{{ t('accountDeletion.consequences.leaveAll') }}</li>
          <li>{{ t('accountDeletion.consequences.activity') }}</li>
        </template>
        <li v-else>{{ t('accountDeletion.consequences.accountOnly') }}</li>
        <li>{{ t('accountDeletion.consequences.recipes') }}</li>
        <li>{{ t('accountDeletion.consequences.irreversible') }}</li>
      </ul>
    </div>
  </section>
</template>

<style scoped>
.consequences {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: 0.875rem;
  border: var(--border-width-md) solid var(--color-danger);
  border-radius: var(--radius-lg);
  background: var(--color-danger-surface);
}

.content {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

.title {
  margin: 0;
  /* centers the line on the 36px icon */
  padding-top: 0.4375rem;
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
