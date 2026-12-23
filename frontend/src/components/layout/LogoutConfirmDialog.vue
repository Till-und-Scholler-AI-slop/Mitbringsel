<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ConfirmDialog from '@/components/settings/ConfirmDialog.vue'
import { useUnsentRecipesText } from '@/composables/useUnsentRecipesText'

// Thin wrapper around ConfirmDialog so the sidebar and start header share
// the logout warning without duplicating its texts. Rendered only while
// open so a closed dialog in the sidebar does not sit ahead of page dialogs.
const props = defineProps<{
  /** Changes not sent to the server yet. */
  pendingCount: number
  /** Recipe drafts that are not saved yet. */
  unsavedDrafts: number
  /** Photos of saved recipes that are not sent yet. */
  unsentImages: number
  /** The recipes whose ingredients are among the unsent changes, by title. */
  unsentRecipes: string[]
  loading?: boolean
  error?: string | null
}>()
defineEmits<{ confirm: [] }>()

const open = defineModel<boolean>('open', { required: true })
const { t } = useI18n()
const recipesText = useUnsentRecipesText()

// One paragraph per kind of loss: each has its own number and so its own
// plural, and what can be done before signing out is another thing for each.
const message = computed(() => {
  const paragraphs: string[] = []
  if (props.pendingCount > 0) {
    const body = t('logout.confirm.body', props.pendingCount)
    // Part of these changes, so in their paragraph.
    paragraphs.push([body, recipesText(props.unsentRecipes)].filter(Boolean).join(' '))
  }
  if (props.unsavedDrafts > 0) paragraphs.push(t('logout.confirm.drafts', props.unsavedDrafts))
  if (props.unsentImages > 0) paragraphs.push(t('logout.confirm.images', props.unsentImages))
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
