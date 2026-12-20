<script setup lang="ts">
import { nextTick, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseAvatar from '@/components/base/BaseAvatar.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseInlineError from '@/components/base/BaseInlineError.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import DisplayNameDialog from '@/components/app-settings/DisplayNameDialog.vue'
import SettingsSection from '@/components/app-settings/SettingsSection.vue'
import { useAsyncAction } from '@/composables/useAsyncAction'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { useAuthStore } from '@/stores/auth'
import type { MeResponse } from '@/types/api'

const AVATAR_SIZE = 64

// The profile of the signed-in user: picture, name and email. The name can
// be changed and set back to the Google name (ADR 0015), both online only;
// the picture always comes from Google.
defineProps<{ user: MeResponse }>()

const { t } = useI18n()
const auth = useAuthStore()
const { online } = useOnlineStatus()
const nameOpen = ref(false)
const reset = useAsyncAction()
const editButton = ref<HTMLButtonElement | null>(null)

// The reset button disappears once the Google name is back. The focus goes
// to "Change" right above it, instead of falling back to the page start.
async function useGoogleName() {
  if (!online.value || reset.busy.value) return
  if (await reset.run(() => auth.resetDisplayName())) {
    await nextTick()
    editButton.value?.focus()
  }
}
</script>

<template>
  <SettingsSection :title="t('appSettings.account.profile.title')">
    <template #aside>
      <button
        ref="editButton"
        type="button"
        class="edit press-inset"
        aria-haspopup="dialog"
        :aria-label="t('appSettings.account.profile.editAria')"
        :disabled="!online"
        @click="nameOpen = true"
      >
        <BaseIcon class="edit-icon" name="pencil" :size="18" />
        {{ t('appSettings.account.profile.edit') }}
      </button>
    </template>
    <div class="profile-row">
      <BaseAvatar
        class="avatar"
        :name="user.displayName"
        :src="user.avatarUrl"
        :size="AVATAR_SIZE"
      />
      <div class="identity">
        <p class="name">{{ user.displayName }}</p>
        <p class="email">{{ user.email }}</p>
      </div>
    </div>

    <div v-if="user.displayNameSet" class="reset">
      <BaseButton
        variant="ghost"
        class="reset-button"
        :loading="reset.busy.value"
        :disabled="!online"
        @click="useGoogleName"
      >
        <BaseIcon name="history" /> {{ t('appSettings.account.profile.useGoogleName') }}
      </BaseButton>
      <BaseInlineError
        v-if="reset.errorCode.value"
        class="problem"
        :text="reset.errorMessage.value"
      />
    </div>

    <BaseOfflineNotice
      v-if="!online"
      variant="inline"
      :text="t('appSettings.account.profile.offline')"
    />

    <p class="hint">
      <BaseIcon class="hint-icon" name="infoCircle" :size="18" />
      <span>{{ t('appSettings.account.profile.hint') }}</span>
    </p>

    <DisplayNameDialog v-model:open="nameOpen" />
  </SettingsSection>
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
  flex: 1;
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

/* The look of "Rename" in the household settings. */
.edit {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  min-height: 2.75rem;
  padding: 0 0.875rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
}

.reset {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
}

.problem {
  font-size: var(--font-size-sm);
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

/* A narrow section (SettingsSection is the container), as with a large font
   on the phone: the avatar stands above the name and the info icon above the
   hint, so the text gets the whole width and wraps between words, not after
   a few letters. "Ändern" (below
   the heading there) is never wider than the card either: a word that does
   not fit breaks (with a hyphen where the browser can), the pencil keeps its
   size. */
@container (width < 15rem) {
  .profile-row,
  .hint {
    flex-direction: column;
    align-items: flex-start;
  }

  /* Running text: only a word wider than the box breaks, no hyphens. */
  .hint > span {
    max-width: 100%;
    overflow-wrap: break-word;
  }

  /* Less room at the sides, as in InviteLinkBox: "Ändern" fits whole. */
  .edit {
    max-width: 100%;
    padding-inline: var(--space-2);
    overflow-wrap: anywhere;
    hyphens: auto;
  }

  .edit-icon {
    flex: none;
  }
}

/* Matches DESKTOP_SETTINGS_QUERY in components/app-settings/sections.ts. */
@media (min-width: 48rem) {
  .profile-row {
    padding: var(--space-4) 0;
  }
}
</style>
