<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseDialog from '@/components/base/BaseDialog.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseInlineError from '@/components/base/BaseInlineError.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import type { IconName } from '@/components/base/icons'
import { useAsyncAction } from '@/composables/useAsyncAction'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { useListsStore } from '@/stores/lists'
import type { List } from '@/types/api'

type ListAction = 'rename' | 'archive' | 'unarchive' | 'delete'

const ACTION_ICONS: Record<ListAction, IconName> = {
  rename: 'pencil',
  archive: 'archive',
  unarchive: 'retry',
  delete: 'trash',
}

// The parent renders this dialog only while a list is selected, so every
// opening starts on the list of actions without an old error.
// canDelete: only owners and admins may delete; the backend decides again
// (FORBIDDEN), this only hides what would fail.
const props = defineProps<{ list: List; canDelete: boolean }>()
const emit = defineEmits<{ rename: [] }>()
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const lists = useListsStore()
const { online } = useOnlineStatus()

// Deleting needs a second look; the other actions run right away.
const confirmingDelete = ref(false)
const { busy, errorCode, errorMessage, run: runAction } = useAsyncAction()

const actions = computed<ListAction[]>(() => {
  const result: ListAction[] = ['rename', props.list.archivedAt === null ? 'archive' : 'unarchive']
  if (props.canDelete) result.push('delete')
  return result
})

async function run(action: ListAction) {
  if (!online.value) return
  if (action === 'rename') {
    // The parent closes this dialog and opens the name form.
    emit('rename')
    return
  }
  if (action === 'delete' && !confirmingDelete.value) {
    confirmingDelete.value = true
    return
  }
  await runAction(async () => {
    if (action === 'delete') {
      await lists.remove(props.list.id)
    } else if (action === 'archive') {
      await lists.archive(props.list.id)
    } else {
      await lists.unarchive(props.list.id)
    }
    open.value = false
  })
}
</script>

<template>
  <!-- step: "Delete" of the question may lie where the action was. -->
  <BaseDialog v-model:open="open" :title="t('list.actions.title')" :step="confirmingDelete">
    <div class="body">
      <p class="question">{{ t('list.actions.question', { name: list.name }) }}</p>

      <BaseOfflineNotice v-if="!online" variant="inline" :text="t('offline.listHint')" />

      <BaseInlineError v-if="errorCode" :text="errorMessage" />

      <template v-if="!confirmingDelete">
        <button
          v-for="action in actions"
          :key="action"
          type="button"
          :class="['action', { 'action--danger': action === 'delete' }]"
          :disabled="busy || !online"
          @click="run(action)"
        >
          <span class="action-icon" aria-hidden="true">
            <BaseIcon :name="ACTION_ICONS[action]" :size="20" />
          </span>
          <span class="action-text">
            <span class="action-title">{{ t(`list.actions.${action}.title`) }}</span>
            <span class="action-description">{{ t(`list.actions.${action}.description`) }}</span>
          </span>
        </button>
      </template>

      <template v-else>
        <p class="confirm">{{ t('list.actions.confirm.body', { name: list.name }) }}</p>
        <div class="buttons">
          <BaseButton
            variant="secondary"
            class="back"
            :disabled="busy"
            @click="confirmingDelete = false"
          >
            {{ t('list.actions.confirm.back') }}
          </BaseButton>
          <BaseButton
            variant="danger-solid"
            class="delete"
            :loading="busy"
            :disabled="!online"
            @click="run('delete')"
          >
            {{ t('list.actions.confirm.delete') }}
          </BaseButton>
        </div>
      </template>
    </div>
  </BaseDialog>
</template>

<style scoped>
.body {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.question {
  margin: 0;
  font-weight: var(--font-weight-bold);
  overflow-wrap: anywhere;
}

.action {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--size-touch);
  padding: var(--space-3) var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  color: var(--color-text);
  text-align: left;
  cursor: pointer;
}

.action:disabled {
  cursor: not-allowed;
  opacity: 0.6;
}

.action--danger {
  border-color: var(--color-danger);
  background: var(--color-danger-surface);
  color: var(--color-danger-text);
}

.action-icon {
  flex: none;
  display: grid;
  place-items: center;
}

.action-text {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  min-width: 0;
}

.action-title {
  font-weight: var(--font-weight-black);
}

.action-description {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}

.confirm {
  margin: 0;
  padding: var(--space-3);
  border: var(--border-width-md) solid var(--color-danger);
  border-radius: var(--radius-lg);
  background: var(--color-danger-surface);
  color: var(--color-danger-text);
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}

.buttons {
  display: flex;
  /* One below the other once both do not fit (large fonts), as in
     ConfirmDialog. */
  flex-wrap: wrap;
  gap: var(--space-3);
}

.back {
  flex: 1;
}

.delete {
  flex: 1.5;
}

/* A narrow dialog, as with a large font on the phone: the icon stands above
   the text, at the same limit as in ConfirmDialog. With less room at the
   sides "Archivieren" fits a 320px phone at 200 %; a longer title breaks. */
@container (width < 14rem) {
  .action {
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    padding-inline: var(--space-3);
  }

  .action-text {
    max-width: 100%;
  }

  .action-title {
    overflow-wrap: anywhere;
    hyphens: auto;
  }

  .confirm {
    padding-inline: 0.625rem;
  }
}
</style>
