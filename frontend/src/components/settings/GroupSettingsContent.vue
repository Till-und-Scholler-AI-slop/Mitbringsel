<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseEmptyState from '@/components/base/BaseEmptyState.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseLoadError from '@/components/base/BaseLoadError.vue'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import GroupInvitesSection from '@/components/settings/GroupInvitesSection.vue'
import GroupDangerSection from '@/components/settings/GroupDangerSection.vue'
import MemberActionsDialog from '@/components/settings/MemberActionsDialog.vue'
import MemberRow from '@/components/settings/MemberRow.vue'
import RenameGroupDialog from '@/components/settings/RenameGroupDialog.vue'
import SettingsCard from '@/components/settings/SettingsCard.vue'
import { useErrorMessage } from '@/composables/useErrorMessage'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { backOrReplace } from '@/router/historyNav'
import { canManage, memberActions, sortMembers } from '@/services/groupRoles'
import { useAuthStore } from '@/stores/auth'
import { useGroupsStore } from '@/stores/groups'
import type { Role } from '@/types/api'

/**
 * What "Manage household" shows (design "verwalten-*"): name, members,
 * invites and leaving or deleting, or the loading, error and "not found"
 * states. GroupSettingsView puts it in the desktop window or the phone page.
 */
type ViewState = 'loading' | 'failed' | 'missing' | 'ready'

const props = defineProps<{ groupId: string }>()

const { t } = useI18n()
const router = useRouter()
const auth = useAuthStore()
const groups = useGroupsStore()
const { online } = useOnlineStatus()
const loadError = useErrorMessage(() => groups.errorCode)

const renameOpen = ref(false)
// The member whose actions are open; looked up again so a member who is gone closes the dialog.
const selectedId = ref<string | null>(null)

const group = computed(() => groups.byId(props.groupId))
const isManager = computed(() => group.value !== undefined && canManage(group.value.role))

const members = computed(() => sortMembers(group.value?.members ?? []))
const selected = computed(() => members.value.find((m) => m.userId === selectedId.value))

function canAct(userId: string, role: Role): boolean {
  if (!group.value || userId === auth.user?.id) return false
  return memberActions(group.value.role, role).length > 0
}

// A group that is in the store is shown, even if the last reload failed.
// "missing": the groups loaded, and this one is not among them.
const state = computed<ViewState>(() => {
  if (group.value) return 'ready'
  if (groups.status === 'error') return 'failed'
  return groups.status === 'ready' ? 'missing' : 'loading'
})

// Coming from the start page the groups are there already; a direct visit
// of the URL has to load them first.
onMounted(() => {
  if (groups.status === 'idle') groups.load()
})

// The load that failed offline is repeated once the connection is back.
watch(online, (isOnline) => {
  if (isOnline && groups.status === 'error') {
    groups.load()
  }
})

function goHome() {
  return backOrReplace(router, { name: 'home' })
}
</script>

<template>
  <div class="body">
    <BaseLoadingState v-if="state === 'loading'" :text="t('settings.loading')" />

    <BaseLoadError
      v-else-if="state === 'failed'"
      :title="t('settings.loadFailed')"
      :message="loadError"
      @retry="groups.load()"
    />

    <BaseEmptyState
      v-else-if="state === 'missing'"
      :title="t('settings.missing.title')"
      :description="t('settings.missing.description')"
    >
      <template #icon><BaseIcon name="linkOff" :size="24" /></template>
      <BaseButton @click="goHome">{{ t('settings.missing.home') }}</BaseButton>
    </BaseEmptyState>

    <template v-else-if="group">
      <BaseOfflineNotice v-if="!online" :text="t('settings.offline')" />

      <!-- Two columns side by side on a wide screen (design
         "verwalten-desktop-*"), one below the other on a phone. The
         order in the DOM is the reading order in both. -->
      <div class="columns">
        <div class="column">
          <SettingsCard class="name-card" :title="t('settings.name.title')">
            <template #aside>
              <button
                v-if="isManager"
                type="button"
                class="rename"
                aria-haspopup="dialog"
                :disabled="!online"
                @click="renameOpen = true"
              >
                <BaseIcon class="rename-icon" name="pencil" :size="18" />
                {{ t('settings.name.rename') }}
              </button>
            </template>
            <div class="name-row">
              <span class="name-icon" aria-hidden="true"><BaseIcon name="home" :size="22" /></span>
              <p class="name">{{ group.name }}</p>
            </div>
          </SettingsCard>

          <SettingsCard class="members-card" :title="t('settings.members.title')">
            <template #aside>
              <span
                class="count"
                role="img"
                :aria-label="t('settings.members.count', members.length)"
              >
                {{ members.length }}
              </span>
            </template>
            <ul class="members">
              <MemberRow
                v-for="member in members"
                :key="member.userId"
                :member="member"
                :is-me="member.userId === auth.user?.id"
                :can-act="canAct(member.userId, member.role)"
                :offline="!online"
                @act="selectedId = member.userId"
              />
            </ul>
            <p class="explain">{{ t('settings.members.explain') }}</p>
          </SettingsCard>
        </div>
        <div class="column">
          <GroupInvitesSection v-if="isManager" :group="group" />

          <GroupDangerSection :group="group" />
        </div>
      </div>

      <RenameGroupDialog v-model:open="renameOpen" :group="group" />
      <MemberActionsDialog
        v-if="selected"
        :open="true"
        :group="group"
        :member="selected"
        @update:open="selectedId = null"
      />
    </template>
  </div>
</template>

<style scoped>
.body {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.columns,
.column {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.column {
  min-width: 0;
}

.rename {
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

.name-row {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.name-icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  border-radius: var(--radius-full);
  background: var(--color-house-bg);
  color: var(--color-house-text);
}

.name {
  min-width: 0;
  margin: 0;
  font-size: 1.6875rem;
  font-weight: var(--font-weight-display);
  line-height: 2rem;
  letter-spacing: -0.025em;
  overflow-wrap: anywhere;
}

/* A narrow card (SettingsCard is the container), as with a large font on
   the phone: the house stands above the name, so the name gets the whole
   width and wraps between words, not after a few letters. "Umbenennen"
   (below the heading there) is never wider than the card either: the pencil
   goes above the word once both do not fit on one line, and on a 320px phone
   at 200 % the word breaks (with a hyphen where the browser can). */
@container (width < 15rem) {
  .name-row {
    flex-direction: column;
    align-items: flex-start;
  }

  .rename {
    max-width: 100%;
    flex-wrap: wrap;
    justify-content: center;
    gap: 2px var(--space-1-5);
    padding: var(--space-1) var(--space-2);
    border-radius: 1.375rem;
    overflow-wrap: anywhere;
    hyphens: auto;
  }

  .rename-icon {
    flex: none;
  }
}

/* The rows bring their own inner space; the card keeps less. */
.members-card {
  padding-inline: var(--space-3);
}

.members-card :deep(.head) {
  padding-inline: var(--space-1-5);
}

.count {
  flex: none;
  display: grid;
  place-items: center;
  min-width: 1.5rem;
  height: 1.5rem;
  box-sizing: border-box;
  padding: 0 var(--space-2);
  border-radius: var(--radius-full);
  /* Ink and tomato in both themes, as in the design. */
  background: var(--color-on-accent);
  color: var(--color-accent-tomato);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-heavy);
}

.members {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  margin: 0;
  padding: 0;
  list-style: none;
}

.explain {
  margin: 2px var(--space-1-5) 0;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-medium);
  line-height: 1.125rem;
}

/* Desktop (design "verwalten-desktop-*"): two columns. Each starts at
   460 px and they share the rest; when two do not fit (up to about 1030 px
   of window), the second wraps below the first. */
@media (min-width: 48rem) {
  .columns {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: flex-start;
  }

  .column {
    flex: 1 1 28.75rem;
  }
}
</style>
