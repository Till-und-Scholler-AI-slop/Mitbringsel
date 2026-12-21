<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseAvatar from '@/components/base/BaseAvatar.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import MemberRoleChip from '@/components/settings/MemberRoleChip.vue'
import type { GroupMember } from '@/types/api'

const AVATAR_SIZE = 44

// canAct: the viewer may do something with this member; the button then
// opens the actions, which the parent shows. offline disables it while the
// page shows its offline notice above.
withDefaults(
  defineProps<{ member: GroupMember; isMe: boolean; canAct: boolean; offline?: boolean }>(),
  { offline: false },
)
defineEmits<{ act: [] }>()

const { t } = useI18n()
</script>

<template>
  <li :class="['member', { 'member--me': isMe }]">
    <BaseAvatar :name="member.displayName" :src="member.avatarUrl" :size="AVATAR_SIZE" />
    <div class="text">
      <span class="name">
        {{ member.displayName }}
        <span v-if="isMe" class="you">{{ t('settings.members.you') }}</span>
      </span>
      <MemberRoleChip :role="member.role" />
    </div>
    <button
      v-if="canAct"
      type="button"
      class="act"
      :aria-label="t('settings.members.actionsFor', { name: member.displayName })"
      aria-haspopup="dialog"
      :disabled="offline"
      @click="$emit('act')"
    >
      <BaseIcon name="ellipsis" :size="22" :stroke-width="3" />
    </button>
  </li>
</template>

<style scoped>
.member {
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 4.25rem;
  padding: var(--space-2);
  border-radius: var(--radius-md);
}

/* The own row stands out a little. */
.member--me {
  background: var(--color-bg);
}

.text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-1);
}

.name {
  max-width: 100%;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-heavy);
  line-height: 1.375rem;
  overflow-wrap: anywhere;
}

.you {
  margin-left: var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
}

/* A narrow card (SettingsCard is the container), as with a large font on
   the phone: the avatar and the button keep the first line, the name and
   the role get the whole width below them, so the name wraps between words,
   not after every letter. */
@container (width < 15rem) {
  .member {
    flex-wrap: wrap;
  }

  .text {
    order: 1;
    flex-basis: 100%;
  }

  .act {
    margin-left: auto;
  }
}

.act {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size-touch);
  height: var(--size-touch);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
}
</style>
