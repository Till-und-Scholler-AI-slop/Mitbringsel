<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseEmptyState from '@/components/base/BaseEmptyState.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseLoadError from '@/components/base/BaseLoadError.vue'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import { useErrorMessage } from '@/composables/useErrorMessage'
import type { ListTargetsState } from '@/composables/useListTargets'
import { useOpenCounts } from '@/composables/useOpenCounts'
import { useGroupsStore } from '@/stores/groups'
import { useListsStore } from '@/stores/lists'

// Why there is no list a recipe could go on, with the way on: to the start
// page to found a household, or to the first household to create a list.
defineProps<{ state: Exclude<ListTargetsState, 'ready'> }>()
const emit = defineEmits<{ retry: [] }>()

const { t } = useI18n()
const router = useRouter()
const groups = useGroupsStore()
const lists = useListsStore()
const { listsSettled } = useOpenCounts()

const firstGroup = computed(() => groups.groups[0])
// The households themselves, or else the first one whose lists are missing.
// Not one known to have none: its load failed too, but it is not the reason.
const error = useErrorMessage(
  () =>
    (groups.groups.length === 0 ? groups.errorCode : null) ??
    groups.groups
      .filter(({ id }) => !listsSettled(id))
      .map(({ id }) => lists.errorCodeOf(id))
      .find((code) => code !== null) ??
    null,
)
</script>

<template>
  <BaseLoadingState v-if="state === 'loading'" :text="t('recipes.addToList.noTarget.loading')" />

  <BaseLoadError
    v-else-if="state === 'error'"
    :title="t('recipes.addToList.noTarget.failed')"
    :message="error"
    @retry="emit('retry')"
  />

  <BaseEmptyState
    v-else
    :title="t('recipes.addToList.noTarget.title')"
    :description="
      t(
        state === 'no-group'
          ? 'recipes.addToList.noTarget.noGroup'
          : 'recipes.addToList.noTarget.noList',
      )
    "
  >
    <template #icon><BaseIcon name="list" :size="24" /></template>
    <BaseButton v-if="state === 'no-group'" @click="router.push({ name: 'home' })">
      {{ t('recipes.addToList.noTarget.toStart') }}
    </BaseButton>
    <BaseButton
      v-else-if="firstGroup"
      @click="router.push({ name: 'group', params: { groupId: firstGroup.id } })"
    >
      {{ t('recipes.addToList.noTarget.toGroup', { name: firstGroup.name }) }}
    </BaseButton>
  </BaseEmptyState>
</template>
