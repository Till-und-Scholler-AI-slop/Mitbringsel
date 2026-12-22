<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ConfirmDialog from '@/components/settings/ConfirmDialog.vue'

// Thin wrapper around ConfirmDialog so the sidebar and start header share
// the logout warning without duplicating its texts. Rendered only while
// open so a closed dialog in the sidebar does not sit ahead of page dialogs.
const props = defineProps<{
  /** Changes not sent to the server yet. */
  pendingCount: number
  /** Recipe drafts that are not saved yet. */
  unsavedDrafts: number
  loading?: boolean
  error?: string | null
}>()
defineEmits<{ confirm: [] }>()

const open = defineModel<boolean>('open', { required: true })
const { t } = useI18n()

// One paragraph per kind of loss: each has its own number and so its own
// plural, and only the drafts can be saved before signing out.
const message = computed(() => {
  const paragraphs: string[] = []
  if (props.pendingCount > 0) paragraphs.push(t('logout.confirm.body', props.pendingCount))
  if (props.unsavedDrafts > 0) paragraphs.push(t('logout.confirm.drafts', props.unsavedDrafts))
  return paragraphs
})
</script>

<template>
  <ConfirmDialog
    v-if="open"
    v-model:open="open"
    :title="t('logout.confirm.title')"
    :message="message"
    :confirm-label="t('logout.confirm.confirm')"
    :cancel-label="t('logout.confirm.cancel')"
    :loading="loading"
    :error="error"
    require-online
    :offline-hint="t('offline.logoutHint')"
    @confirm="$emit('confirm')"
  />
</template>
