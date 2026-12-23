<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseInlineError from '@/components/base/BaseInlineError.vue'
import HouseholdMembersGrid from '@/components/household-menu/HouseholdMembersGrid.vue'
import HouseholdMenuHouse from '@/components/household-menu/HouseholdMenuHouse.vue'
import { useViewerLine } from '@/components/household-menu/useViewerLine'
import InviteLinkBox from '@/components/settings/InviteLinkBox.vue'
import { useAsyncAction } from '@/composables/useAsyncAction'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { canManage, sortMembers } from '@/services/groupRoles'
import { buildInviteLink } from '@/services/inviteLink'
import { useAuthStore } from '@/stores/auth'
import { useGroupInvitesStore } from '@/stores/groupInvites'
import type { Group } from '@/types/api'

const ERROR_TOO_MANY_INVITES = 'TOO_MANY_INVITES'

/**
 * What the household menu holds, the same in the sheet (phone) and the
 * popover (desktop), about the current household only: its members and
 * what the viewer may do with it. Owner and admins invite people (the link
 * shows right here), rename and manage; members only reach the settings
 * page and read who may do more. Admin entries are hidden for members, not
 * disabled. Everything follows `group`, so a role or member that changes on
 * another device shows at once.
 *
 * In the sheet BaseDialog shows the name and the close button; the popover
 * has neither, so this builds its head there (titleId names the popover).
 */
const props = defineProps<{
  group: Group
  variant: 'sheet' | 'popover'
  titleId?: string
}>()
const emit = defineEmits<{ rename: []; close: [] }>()

const { t, locale } = useI18n()
const auth = useAuthStore()
const invites = useGroupInvitesStore()
const { online } = useOnlineStatus()
const { busy, errorCode, errorMessage, run } = useAsyncAction()
const viewerLine = useViewerLine(() => props.group)
const inviteArea = useTemplateRef<HTMLElement>('inviteArea')
const inviteButton = useTemplateRef<InstanceType<typeof BaseButton>>('inviteButton')

const hintId = useId()
const offlineId = useId()

const isManager = computed(() => canManage(props.group.role))

// Who may invite and rename, for members: owner first, then the admins.
const managerNames = computed(() =>
  sortMembers(props.group.members)
    .filter((member) => canManage(member.role))
    .map((member) => member.displayName),
)
const managersLine = computed(() => {
  const names = managerNames.value
  const joined = new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names)
  return t('householdMenu.managers', { names: joined }, names.length)
})

// The new link, once "Leute einladen" made one for this household. It
// stays in the store (and on the settings page) after the menu closes; the
// menu shows its actions again the next time it opens.
const inviteShown = ref(false)
const link = computed(() =>
  invites.fresh && invites.groupId === props.group.id
    ? buildInviteLink(window.location.origin, invites.fresh.token)
    : null,
)
const showLink = computed(() => isManager.value && inviteShown.value && link.value !== null)

// Losing the admin role while the link shows goes back to the member view.
watch(isManager, (manager) => {
  if (!manager) inviteShown.value = false
})

// Both admin buttons point at the offline hint while it shows.
function describedBy(own?: string) {
  return [own, online.value ? null : offlineId].filter(Boolean).join(' ') || undefined
}

async function invite() {
  if (!online.value) return
  const groupId = props.group.id
  const ok = await run(async () => {
    // create() keeps the new link only for the household the store holds.
    invites.select(groupId)
    await invites.create(groupId)
  })
  if (!ok) return
  inviteShown.value = true
  // The pressed button is gone: focus moves to the link's first button.
  await nextTick()
  inviteArea.value?.querySelector<HTMLElement>('button')?.focus()
}

async function done() {
  inviteShown.value = false
  await nextTick()
  ;(inviteButton.value?.$el as HTMLElement | undefined)?.focus()
}
</script>

<template>
  <div class="content">
    <div v-if="variant === 'popover'" class="head">
      <HouseholdMenuHouse />
      <span class="head-text">
        <h2 :id="titleId" class="title">{{ group.name }}</h2>
        <span class="viewer">{{ viewerLine }}</span>
      </span>
    </div>

    <HouseholdMembersGrid
      :members="group.members"
      :current-user-id="auth.user?.id ?? null"
      :avatar-size="variant === 'sheet' ? 48 : 44"
    />

    <template v-if="isManager">
      <div v-if="showLink && link" ref="inviteArea" class="invite-link">
        <InviteLinkBox :link="link" :group-name="group.name" />
        <BaseButton variant="secondary" size="lg" class="done" @click="done">
          {{ t('householdMenu.done') }}
        </BaseButton>
      </div>

      <template v-else>
        <div class="invite">
          <BaseButton
            ref="inviteButton"
            size="lg"
            class="invite-button"
            :loading="busy"
            :disabled="!online"
            :aria-describedby="describedBy(hintId)"
            @click="invite"
          >
            <BaseIcon name="userPlus" :size="20" />
            {{ t('householdMenu.invite') }}
          </BaseButton>
          <p :id="hintId" class="hint">{{ t('householdMenu.inviteHint') }}</p>
          <BaseInlineError
            v-if="errorCode"
            class="problem"
            boxed
            :text="
              errorCode === ERROR_TOO_MANY_INVITES ? t('settings.invites.limit') : errorMessage
            "
          />
        </div>

        <div class="actions">
          <button
            type="button"
            class="action press-inset"
            aria-haspopup="dialog"
            :disabled="!online"
            :aria-describedby="describedBy()"
            @click="emit('rename')"
          >
            <BaseIcon name="pencil" />
            {{ t('householdMenu.rename') }}
          </button>
          <RouterLink
            class="action press-inset"
            :to="{ name: 'group-settings', params: { groupId: group.id } }"
            @click="emit('close')"
          >
            <BaseIcon name="settings" />
            {{ t('householdMenu.manage') }}
          </RouterLink>
        </div>

        <p v-if="!online" :id="offlineId" class="hint">{{ t('householdMenu.offline') }}</p>
      </template>
    </template>

    <template v-else>
      <RouterLink
        class="action press-inset"
        :to="{ name: 'group-settings', params: { groupId: group.id } }"
        @click="emit('close')"
      >
        <BaseIcon name="settings" />
        {{ t('householdMenu.manageMember') }}
      </RouterLink>
      <p class="hint managers">
        <BaseIcon name="lock" :size="14" />
        {{ managersLine }}
      </p>
    </template>
  </div>
</template>

<style scoped>
/* No box of its own: its parts are flex items of the sheet's panel
   (BaseDialog innerScroll) or the popover, which set the gap. So only the
   member list shrinks and scrolls when the screen is short, and should the
   panel or popover scroll as well, its bottom padding stays below the last
   part. A box in between would get shorter than its parts and let them run
   over that padding. */
.content {
  display: contents;
}
.head {
  display: flex;
  align-items: center;
  gap: var(--space-3);
}

.head-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.title {
  margin: 0;
  font-size: 1.375rem;
  font-weight: var(--font-weight-black);
  line-height: 1.75rem;
  letter-spacing: -0.02em;
  overflow-wrap: anywhere;
}

.viewer {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
}

.invite {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

/* Greyer than BaseButton's own disabled look: offline, as in the design. */
.invite-button:disabled,
.action:disabled {
  opacity: 0.45;
}

.hint {
  margin: 0;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-semibold);
  line-height: 1.125rem;
  text-align: center;
}

/* Close below the actions it explains. */
.actions + .hint,
.managers {
  margin-top: calc(-1 * var(--space-1));
}

.managers {
  display: flex;
  align-items: flex-start;
  justify-content: center;
  gap: var(--space-1-5);
}

.managers :deep(svg) {
  flex: none;
  margin-top: 2px;
}

.problem {
  margin-top: var(--space-1);
  font-size: var(--font-size-xs);
  line-height: 1.25rem;
}

.actions {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.625rem;
}

/* With a large font on the phone one below the other. 20rem as for the
   buttons of ItemForm: "Umbenennen" has no room to spare on a 320px phone. */
@media (width < 20rem) {
  .actions {
    grid-template-columns: minmax(0, 1fr);
  }
}

.action {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: 3.25rem;
  padding: 0 var(--space-3);
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
  text-decoration: none;
  cursor: pointer;
}

.action:disabled {
  cursor: not-allowed;
}

.action :deep(svg) {
  flex: none;
}

.invite-link {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

/* A narrow window: a label may take two lines, so the ends are only as round
   as those of one line, and an icon that does not fit beside it goes above. */
@media (width < 18rem) {
  .action {
    flex-wrap: wrap;
    gap: 2px var(--space-2);
    padding: var(--space-1) var(--space-2);
    text-align: center;
    border-radius: 1.625rem;
  }
}
</style>
