<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseEmptyState from '@/components/base/BaseEmptyState.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseLoadError from '@/components/base/BaseLoadError.vue'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import { useErrorMessage } from '@/composables/useErrorMessage'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { useListsStore } from '@/stores/lists'

/** What the list view shows when it shows no list. */
export type ListNoticeState = 'loading' | 'failed' | 'missing' | 'noLists'

// The list view without an open list: the lists of the household are still
// loading or failed to load, the list of the URL does not exist (any more),
// or the household has no active list yet (noLists).
const props = defineProps<{ state: ListNoticeState; groupId: string }>()
const emit = defineEmits<{ create: [] }>()

const { t } = useI18n()
const router = useRouter()
const lists = useListsStore()
const { online } = useOnlineStatus()
const listsError = useErrorMessage(() => lists.errorCodeOf(props.groupId))
</script>

<template>
  <BaseLoadingState v-if="state === 'loading'" :text="t('list.loading')" />

  <BaseLoadError
    v-else-if="state === 'failed'"
    :title="t('list.loadFailed')"
    :message="listsError"
    @retry="lists.load(groupId)"
  />

  <BaseEmptyState
    v-else-if="state === 'missing'"
    :title="t('list.missing.title')"
    :description="t('list.missing.description')"
  >
    <template #icon><BaseIcon name="linkOff" :size="24" /></template>
    <BaseButton @click="router.push({ name: 'group', params: { groupId } })">
      {{ t('list.missing.home') }}
    </BaseButton>
  </BaseEmptyState>

  <BaseEmptyState
    v-else
    :title="t('list.noLists.title')"
    :description="t('list.noLists.description')"
  >
    <template #icon><BaseIcon name="list" :size="24" /></template>
    <BaseButton aria-haspopup="dialog" :disabled="!online" @click="emit('create')">
      <BaseIcon name="plus" /> {{ t('list.noLists.create') }}
    </BaseButton>
    <BaseOfflineNotice v-if="!online" variant="inline" :text="t('offline.listHint')" />
  </BaseEmptyState>
</template>
