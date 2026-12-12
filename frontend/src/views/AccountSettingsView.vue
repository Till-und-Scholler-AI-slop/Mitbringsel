<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import AccountDangerSection from '@/components/account-deletion/AccountDangerSection.vue'
import AccountDeletionDialog from '@/components/account-deletion/AccountDeletionDialog.vue'
import BaseAvatar from '@/components/base/BaseAvatar.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseSpinner from '@/components/base/BaseSpinner.vue'
import SettingsSection from '@/components/app-settings/SettingsSection.vue'
import { useErrorMessage } from '@/composables/useErrorMessage'
import { useAuthStore } from '@/stores/auth'

const AVATAR_SIZE = 64

const { t } = useI18n()
const auth = useAuthStore()
const loadError = useErrorMessage(() => auth.errorCode)
const deleteOpen = ref(false)
</script>

<template>
  <template v-if="auth.user">
    <SettingsSection :title="t('appSettings.account.profile.title')">
      <div class="profile-row">
        <BaseAvatar
          class="avatar"
          :name="auth.user.displayName"
          :src="auth.user.avatarUrl"
          :size="AVATAR_SIZE"
        />
        <div class="identity">
          <p class="name">{{ auth.user.displayName }}</p>
          <p class="email">{{ auth.user.email }}</p>
        </div>
      </div>

      <p class="hint">
        <BaseIcon class="hint-icon" name="infoCircle" :size="18" />
        <span>{{ t('appSettings.account.profile.googleHint') }}</span>
      </p>
    </SettingsSection>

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
.profile-row {
  display: flex;
  align-items: center;
  gap: var(--space-4);
  padding: 0.875rem 0 0;
  border-top: 1.5px solid var(--color-divider);
}

.avatar {
  border: var(--border-width-md) solid var(--color-border);
}

.identity {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.name {
  margin: 0;
  font-size: 1.375rem;
  line-height: 1.6875rem;
  font-weight: var(--font-weight-black);
  letter-spacing: -0.02em;
  overflow-wrap: break-word;
}

.email {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  line-height: 1.3125rem;
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}

.hint {
  margin: 0;
  display: flex;
  align-items: flex-start;
  gap: 0.625rem;
  padding: var(--space-3) 0.875rem;
  border-radius: var(--radius-md);
  background: var(--color-bg);
  font-size: var(--font-size-xs);
  line-height: 1.1875rem;
  font-weight: var(--font-weight-semibold);
}

.hint-icon {
  flex: none;
  margin-top: 1px;
}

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

/* Matches DESKTOP_SETTINGS_QUERY in components/app-settings/sections.ts. */
@media (min-width: 48rem) {
  .profile-row {
    padding: var(--space-4) 0;
  }
}
</style>
