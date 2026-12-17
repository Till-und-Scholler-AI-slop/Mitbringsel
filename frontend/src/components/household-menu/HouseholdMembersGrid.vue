<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseAvatar from '@/components/base/BaseAvatar.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import { sortMembers } from '@/services/groupRoles'
import type { GroupMember } from '@/types/api'

/** Two full rows of four; from one more on, the list scrolls. */
const VISIBLE_MEMBERS = 8
/** How close to the end of the list counts as "scrolled to the end". */
const END_TOLERANCE_PX = 4
/** One entry below the avatar: 2px margin, 4px gap, name 18px, 4px gap, role 16px. */
const ENTRY_TEXT_PX = 44
/** The space above the first row and between the rows (padding, gap). */
const PADDING_TOP_PX = 12
const ROW_GAP_PX = 6

// The members of a household in rows of four, owner first, then admins,
// then members. Up to eight all show; with more the list scrolls inside its
// box (and only the list: the menu around it stays in view), its third row
// cut off under a fade that says how many more there are.
const props = defineProps<{
  members: GroupMember[]
  currentUserId: string | null
  avatarSize: number
}>()

const { t } = useI18n()

const sorted = computed(() => sortMembers(props.members))
const scrolls = computed(() => props.members.length > VISIBLE_MEMBERS)
const atEnd = ref(false)

// Two full rows and half of the third, so the cut shows there is more:
// 254px with 48px avatars (sheet), 244px with 44px (popover).
const maxHeight = computed(() => {
  const row = props.avatarSize + ENTRY_TEXT_PX
  return `${PADDING_TOP_PX + 2 * (row + ROW_GAP_PX) + row / 2}px`
})

function onScroll(event: Event) {
  const list = event.target as HTMLElement
  atEnd.value = list.scrollTop + list.clientHeight >= list.scrollHeight - END_TOLERANCE_PX
}
</script>

<template>
  <div :class="['grid-box', { 'grid-box--scrolls': scrolls }]">
    <!-- tabindex: a list that scrolls must be reachable by keyboard to scroll it. -->
    <ul
      class="grid"
      :aria-label="t('householdMenu.membersLabel', { count: members.length }, members.length)"
      :tabindex="scrolls ? 0 : undefined"
      :style="scrolls ? { maxHeight } : undefined"
      @scroll.passive="onScroll"
    >
      <li v-for="member in sorted" :key="member.userId" class="member">
        <BaseAvatar
          class="avatar"
          :name="member.displayName"
          :src="member.avatarUrl"
          :size="avatarSize"
        />
        <!-- Only the name shortens with "…": "(du)" always stays in view. -->
        <i18n-t
          v-if="member.userId === currentUserId"
          keypath="householdMenu.you"
          tag="span"
          class="name name--you"
        >
          <template #name>
            <span class="you-name">{{ member.displayName }}</span>
          </template>
        </i18n-t>
        <span v-else class="name">{{ member.displayName }}</span>
        <span class="role">{{ t(`settings.roles.${member.role}`) }}</span>
      </li>
    </ul>
    <!-- Screen readers read the whole list, so "n more" is for the eye only. -->
    <span v-if="scrolls && !atEnd" class="fade" aria-hidden="true">
      <span class="more">
        <BaseIcon name="chevronDown" :size="14" :stroke-width="2.75" />
        {{
          t(
            'householdMenu.more',
            { count: members.length - VISIBLE_MEMBERS },
            members.length - VISIBLE_MEMBERS,
          )
        }}
      </span>
    </span>
  </div>
</template>

<style scoped>
/* The box may shrink on a short screen; the list inside then scrolls. */
.grid-box {
  position: relative;
  flex: 0 1 auto;
  min-height: 7.5rem;
  display: flex;
  flex-direction: column;
  border-radius: var(--radius-lg);
  background: var(--color-bg);
  overflow: hidden;
}

.grid {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: var(--space-1-5);
  margin: 0;
  padding: var(--space-3) var(--space-1-5);
  list-style: none;
}

.grid-box--scrolls .grid {
  box-sizing: border-box;
  overflow-y: auto;
  scrollbar-width: thin;
}

.member {
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: var(--space-1);
}

.avatar {
  margin-bottom: 2px;
}

.name {
  max-width: 100%;
  overflow: hidden;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  line-height: 1.125rem;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.name--you {
  display: flex;
  white-space: pre;
}

.you-name {
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
}

.role {
  color: var(--color-text-muted);
  font-size: 0.75rem;
  font-weight: var(--font-weight-semibold);
  line-height: 1rem;
}

/* From transparent to the box color, so the cut-off row fades out. */
.fade {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  height: 3.5rem;
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding-bottom: var(--space-1-5);
  box-sizing: border-box;
  background: linear-gradient(to bottom, transparent, var(--color-bg) 70%);
  pointer-events: none;
}

.more {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 2px 10px;
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: 0.75rem;
  font-weight: var(--font-weight-heavy);
  line-height: 1.125rem;
}
</style>
