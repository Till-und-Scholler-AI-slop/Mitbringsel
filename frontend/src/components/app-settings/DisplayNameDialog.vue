<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseNameDialog from '@/components/base/BaseNameDialog.vue'
import {
  DISPLAY_NAME_MAX_LENGTH,
  normalizeDisplayName,
  validateDisplayName,
} from '@/services/names'
import { useAuthStore } from '@/stores/auth'

// Changes the user's own display name, the one all their households show
// (ADR 0015). Online only, like renaming a household (BaseNameDialog).
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const auth = useAuthStore()

// Says by how much to shorten, like the household rename dialog.
const tooLong = (excess: number) =>
  t('appSettings.account.nameDialog.tooLong', { max: DISPLAY_NAME_MAX_LENGTH, n: excess }, excess)

async function save(name: string) {
  await auth.updateDisplayName(name)
}
</script>

<template>
  <BaseNameDialog
    v-model:open="open"
    :title="t('appSettings.account.nameDialog.title')"
    :label="t('appSettings.account.nameDialog.label')"
    :hint="t('appSettings.account.nameDialog.hint')"
    :cancel-label="t('appSettings.account.nameDialog.cancel')"
    :submit-label="t('appSettings.account.nameDialog.submit')"
    :max-length="DISPLAY_NAME_MAX_LENGTH"
    :too-long-error="tooLong"
    :empty-error="t('appSettings.account.nameDialog.empty')"
    :invalid-chars-error="t('appSettings.account.nameDialog.invalidChars')"
    :initial-name="auth.user?.displayName"
    :normalize="normalizeDisplayName"
    :validate="validateDisplayName"
    :save="save"
  />
</template>
