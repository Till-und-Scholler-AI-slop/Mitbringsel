<script setup lang="ts">
import { nextTick, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import DeletionConsequences from '@/components/account-deletion/DeletionConsequences.vue'
import DeletionGroupSummary from '@/components/account-deletion/DeletionGroupSummary.vue'
import IconBadge from '@/components/account-deletion/IconBadge.vue'
import SuccessorPicker from '@/components/account-deletion/SuccessorPicker.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseDialog from '@/components/base/BaseDialog.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseInlineError from '@/components/base/BaseInlineError.vue'
import BaseInput from '@/components/base/BaseInput.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import BaseSpinner from '@/components/base/BaseSpinner.vue'
import { useAccountDeletion } from '@/composables/useAccountDeletion'
import { useUnsentRecipesText } from '@/composables/useUnsentRecipesText'
import type { PreviewChange } from '@/services/accountDeletion'

// Deleting the own account. Opens over the settings, loads what happens to
// each household and asks for a typed confirmation. All state and steps are
// in useAccountDeletion; this component only shows them.
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const d = useAccountDeletion()
const recipesText = useUnsentRecipesText()

watch(open, (isOpen) => {
  if (isOpen) d.open()
  else d.close()
})

const transfersId = useId()
const changedBox = useTemplateRef<HTMLElement>('changedBox')
const problem = useTemplateRef<InstanceType<typeof BaseInlineError>>('problem')

// Sending turns every control off and the focus is lost. When the answer is
// back, the focus goes to what explains it: the error or the notice of changes.
let wasSending = false
watch(
  () => d.phase.value,
  async (phase) => {
    if (phase === 'sending') {
      wasSending = true
      return
    }
    // A 409 passes through "loading" on its way back to "ready".
    if (!wasSending || phase === 'loading') return
    wasSending = false
    await nextTick()
    const target = d.sendError.value ? problem.value : changedBox.value
    target?.focus()
  },
)

function changeText(change: PreviewChange): string {
  switch (change.kind) {
    case 'successorLeft':
      return t('accountDeletion.changes.successorLeft', {
        former: change.formerName,
        group: change.groupName,
        suggested: change.suggestedName,
      })
    case 'soloJoined':
      return t('accountDeletion.changes.soloJoined', { group: change.groupName })
    case 'becameSolo':
      return t('accountDeletion.changes.becameSolo', { group: change.groupName })
    case 'becameOwner':
      return t('accountDeletion.changes.becameOwner', { group: change.groupName })
    case 'groupAdded':
      return t('accountDeletion.changes.groupAdded', { group: change.groupName })
    case 'groupRemoved':
      return t('accountDeletion.changes.groupRemoved', { group: change.groupName })
  }
}

// What the dialog shows besides the buttons.
const showsContent = () => d.preview.value !== null && d.phase.value !== 'loading'
</script>

<template>
  <BaseDialog
    v-model:open="open"
    :title="t('accountDeletion.title')"
    :locked="d.phase.value === 'sending'"
  >
    <form class="body" @submit.prevent="d.submit()">
      <p v-if="d.phase.value === 'loading'" class="loading" role="status">
        <BaseSpinner />
        <span class="loading-text">
          <strong>{{ t('accountDeletion.loading.title') }}</strong>
          <span>{{ t('accountDeletion.loading.hint') }}</span>
        </span>
      </p>

      <BaseOfflineNotice
        v-else-if="d.phase.value === 'loadError' && !d.online.value"
        variant="inline"
        :text="t('accountDeletion.offline')"
      />

      <div v-else-if="d.phase.value === 'loadError'" class="load-failed" role="alert">
        <p class="load-failed-title">{{ t('accountDeletion.loadFailed.title') }}</p>
        <p class="load-failed-hint">{{ t('accountDeletion.loadFailed.hint') }}</p>
        <BaseButton variant="secondary" size="sm" @click="d.load()">
          <BaseIcon name="retry" /> {{ t('accountDeletion.loadFailed.retry') }}
        </BaseButton>
      </div>

      <template v-if="showsContent() && d.preview.value">
        <div v-if="d.outdated.value" ref="changedBox" class="changed" role="status" tabindex="-1">
          <IconBadge icon="sync" tone="sun" />
          <div class="changed-text">
            <strong>{{ t('accountDeletion.changes.title') }}</strong>
            <p v-for="(change, index) in d.changes.value" :key="index">{{ changeText(change) }}</p>
            <p v-if="d.changes.value.length === 0">{{ t('accountDeletion.changes.generic') }}</p>
            <p>{{ t('accountDeletion.changes.confirmAgain') }}</p>
          </div>
        </div>

        <DeletionConsequences
          :has-households="
            d.preview.value.transfers.length +
              d.preview.value.deletions.length +
              d.preview.value.leaves.length >
            0
          "
        />

        <section
          v-if="d.preview.value.transfers.length > 0"
          class="transfers"
          :aria-labelledby="transfersId"
        >
          <h3 :id="transfersId" class="title">{{ t('accountDeletion.transfers.title') }}</h3>
          <p class="hint">{{ t('accountDeletion.transfers.hint') }}</p>
          <SuccessorPicker
            v-for="transfer in d.preview.value.transfers"
            :key="transfer.groupId"
            :model-value="d.selection[transfer.groupId] ?? transfer.suggestedSuccessorId"
            @update:model-value="d.selection[transfer.groupId] = $event"
            :transfer="transfer"
            :changed="d.changedGroupIds.value.has(transfer.groupId)"
          />
        </section>

        <DeletionGroupSummary
          :deletions="d.preview.value.deletions"
          :leaves="d.preview.value.leaves"
        />

        <!-- Only the outbox has a hint: saving a draft or sending an image
             would not keep it, the recipes go with the account. -->
        <p
          v-if="d.pendingCount.value > 0 || d.unsavedDrafts.value > 0 || d.unsentImages.value > 0"
          class="outbox"
          role="status"
        >
          <IconBadge icon="clock" tone="sun" />
          <span class="outbox-text">
            <template v-if="d.pendingCount.value > 0">
              <strong>{{ t('accountDeletion.outbox.title', d.pendingCount.value) }}</strong>
              <span v-if="d.unsentRecipes.value.length > 0">{{
                recipesText(d.unsentRecipes.value)
              }}</span>
              <span>{{ t('accountDeletion.outbox.hint') }}</span>
            </template>
            <strong v-if="d.unsavedDrafts.value > 0" class="drafts">
              {{ t('accountDeletion.outbox.drafts', d.unsavedDrafts.value) }}
            </strong>
            <strong v-if="d.unsentImages.value > 0" class="drafts">
              {{ t('accountDeletion.outbox.images', d.unsentImages.value) }}
            </strong>
          </span>
        </p>

        <!-- A wrapper: BaseInput passes classes to its inner <input>. -->
        <div :class="['confirm-field', { 'confirm--ok': d.confirmed.value }]">
          <BaseInput
            v-model="d.confirmText.value"
            :label="t('accountDeletion.confirmLabel', { word: t('accountDeletion.confirmWord') })"
            :hint="d.confirmed.value ? t('accountDeletion.confirmed') : undefined"
            :disabled="d.phase.value === 'sending'"
            autocomplete="off"
            autocapitalize="off"
            spellcheck="false"
          />
        </div>
      </template>

      <BaseOfflineNotice
        v-if="!d.online.value && d.phase.value !== 'loadError'"
        variant="inline"
        :text="t('accountDeletion.offline')"
      />
      <BaseInlineError
        v-if="d.sendError.value"
        ref="problem"
        class="problem"
        :text="d.sendError.value"
        tabindex="-1"
      />

      <div class="buttons">
        <BaseButton
          variant="secondary"
          size="sm"
          class="cancel"
          :disabled="d.phase.value === 'sending'"
          @click="open = false"
        >
          {{ t('accountDeletion.cancel') }}
        </BaseButton>
        <BaseButton
          type="submit"
          variant="danger-solid"
          size="sm"
          class="confirm"
          :loading="d.phase.value === 'sending'"
          :disabled="!d.canDelete.value"
        >
          {{
            d.phase.value === 'sending'
              ? t('accountDeletion.sending')
              : t('accountDeletion.confirm')
          }}
        </BaseButton>
      </div>
    </form>
  </BaseDialog>
</template>

<style scoped>
.body {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.loading {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  margin: 0;
  padding: var(--space-4);
  border: var(--border-width-md) dashed var(--color-border);
  border-radius: var(--radius-lg);
}

.loading-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  color: var(--color-text-muted);
}

.loading-text strong {
  color: var(--color-text);
  font-size: var(--font-size-md);
}

.load-failed {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
  padding: var(--space-4);
  border: var(--border-width-md) solid var(--color-danger);
  border-radius: var(--radius-lg);
  background: var(--color-danger-surface);
}

.load-failed p {
  margin: 0;
}

.load-failed-title {
  color: var(--color-danger-text);
  font-weight: var(--font-weight-black);
}

.load-failed-hint {
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
}

.changed {
  display: flex;
  flex-direction: row;
  align-items: flex-start;
  gap: var(--space-3);
  padding: 0.875rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-bg);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.3125rem;
}

.changed-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  /* The names of people and households can be one long word. */
  overflow-wrap: anywhere;
}

.changed strong {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
  line-height: 1.3125rem;
}

.changed p {
  margin: 0;
  color: var(--color-text-muted);
  font-weight: var(--font-weight-medium);
}

.transfers {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.title {
  margin: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
}

.hint {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  line-height: 1.3125rem;
}

.outbox {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  margin: 0;
  padding: var(--space-3) 0.875rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  font-size: var(--font-size-xs);
  line-height: 1.3125rem;
}

.outbox-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  /* The name of a recipe can be one long word. */
  overflow-wrap: anywhere;
}

/* A narrow dialog, as with a large font on the phone: the icon stands above
   the text, at the same limit as in ConfirmDialog. */
@container (width < 14rem) {
  .loading,
  .changed,
  .outbox {
    flex-direction: column;
  }

  /* So "vorgeschlagen." fits a 320px phone at 200 %. */
  .changed {
    padding-inline: 0.625rem;
  }
}

.outbox-text strong {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
}

.outbox-text span {
  color: var(--color-text-muted);
  font-weight: var(--font-weight-medium);
}

/* After the outbox hint the drafts are a second point, not its continuation. */
.outbox-text .drafts:not(:first-child) {
  margin-top: var(--space-2);
}

/* A fine line above the confirmation, like in the design. */
.confirm-field {
  padding-top: var(--space-4);
  border-top: var(--border-width-sm) solid var(--color-divider);
}

/* The field turns green once the word is right. */
.confirm--ok :deep(.input) {
  border-color: var(--color-success);
}

.confirm--ok :deep(.message) {
  color: var(--color-success);
  font-weight: var(--font-weight-bold);
}

.buttons {
  display: flex;
  gap: 0.625rem;
}

/* The extra room goes 1 : 1.3, like in ConfirmDialog. */
.cancel {
  flex: 1 1 auto;
}

.confirm {
  flex: 1.3 1 auto;
}

/* One below the other once both do not fit (large fonts). Only below a
   limit: on a 320px phone they would wrap at 100 % already, where
   "Endgültig löschen" takes two lines inside its button instead. */
@container (width < 17rem) {
  .buttons {
    flex-wrap: wrap;
  }
}
</style>
