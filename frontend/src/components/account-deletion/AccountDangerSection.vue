<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import { useOnlineStatus } from '@/composables/useOnlineStatus'

// The red box at the end of the account settings. The button only asks to
// open the deletion dialog; deleting needs a connection, so it is off offline.
defineEmits<{ open: [] }>()

const { t } = useI18n()
const { online } = useOnlineStatus()
</script>

<template>
  <section class="danger" aria-labelledby="account-danger-title">
    <div class="row">
      <div class="text">
        <h2 id="account-danger-title" class="title">{{ t('appSettings.account.danger.title') }}</h2>
        <p id="account-danger-description" class="description">
          {{ t('appSettings.account.danger.description') }}
        </p>
      </div>
      <BaseButton
        variant="danger"
        size="lg"
        class="open"
        :disabled="!online"
        aria-haspopup="dialog"
        aria-describedby="account-danger-description"
        @click="$emit('open')"
      >
        <BaseIcon name="trash" />
        {{ t('appSettings.account.danger.open') }}
      </BaseButton>
    </div>
    <BaseOfflineNotice
      v-if="!online"
      variant="inline"
      :text="t('appSettings.account.danger.offline')"
    />
  </section>
</template>

<style scoped>
/* A red frame without the sticker shadow, like the danger card of a household. */
.danger {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-4) 1.125rem 1.125rem;
  border: var(--border-width-md) solid var(--color-danger);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
}

.row {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.title {
  margin: 0;
  color: var(--color-danger-text);
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-black);
  line-height: 1.375rem;
}

.description {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  line-height: 1.1875rem;
}

/* Matches DESKTOP_SETTINGS_QUERY in components/app-settings/sections.ts. */
@media (min-width: 48rem) {
  .row {
    flex-direction: row;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-4);
  }

  .open {
    flex: none;
  }
}
</style>
