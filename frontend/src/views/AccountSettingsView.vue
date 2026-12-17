<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import AccountDangerSection from '@/components/account-deletion/AccountDangerSection.vue'
import AccountDeletionDialog from '@/components/account-deletion/AccountDeletionDialog.vue'
import ProfileSection from '@/components/app-settings/ProfileSection.vue'
import BaseLoadError from '@/components/base/BaseLoadError.vue'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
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

  <BaseLoadingState
    v-else-if="auth.status === 'loading'"
    :text="t('appSettings.account.loading')"
  />

  <BaseLoadError
    v-else
    :title="t('appSettings.account.loadFailed')"
    :message="loadError"
    @retry="auth.load()"
  />
</template>
