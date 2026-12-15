<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import AccountDangerSection from '@/components/account-deletion/AccountDangerSection.vue'
import AccountDeletionDialog from '@/components/account-deletion/AccountDeletionDialog.vue'
import ProfileSection from '@/components/app-settings/ProfileSection.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseSpinner from '@/components/base/BaseSpinner.vue'
import { useErrorMessage } from '@/composables/useErrorMessage'
import { useAuthStore } from '@/stores/auth'

const { t } = useI18n()
const auth = useAuthStore()
const loadError = useErrorMessage(() => auth.errorCode)
const deleteOpen = ref(false)
</script>

<template>
  <template v-if="auth.user">
    <ProfileSection :user="auth.user" />

    <AccountDangerSection @open="deleteOpen = true" />
    <AccountDeletionDialog v-model:open="deleteOpen" />
  </template>

  <p v-else-if="auth.status === 'loading'" class="loading" role="status">
    <BaseSpinner /> {{ t('appSettings.account.loading') }}
  </p>

  <div v-else class="failed" role="alert">
    <p class="failed-title">{{ t('appSettings.account.loadFailed') }}</p>
    <p>{{ loadError }}</p>
    <BaseButton variant="secondary" @click="auth.load()">
      <BaseIcon name="retry" /> {{ t('common.retry') }}
    </BaseButton>
  </div>
</template>

<style scoped>
.loading {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin: 0;
  color: var(--color-text-muted);
}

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
