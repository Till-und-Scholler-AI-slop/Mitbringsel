<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseAvatar from '@/components/base/BaseAvatar.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import { sortMembers } from '@/services/groupRoles'
import { firstName } from '@/services/personName'
import type { GroupMember } from '@/types/api'

/** Two full rows of four; from one more on, the list scrolls. */
const VISIBLE_MEMBERS = 8
/** How close to the end of the list counts as "scrolled to the end". */
const END_TOLERANCE_PX = 4
/**
 * One entry below the avatar, in rem so it grows with the root font size:
 * 2px margin, 4px gap, name 18px, 4px gap, role 16px.
 */
const ENTRY_TEXT = '2px + 2 * var(--space-1) + 1.125rem + 1rem'

// The members of a household in rows of four, owner first, then admins,
// then members. Up to eight all show; with more the list scrolls inside its
// box (and only the list: the menu around it stays in view), its third row
// cut off under a fade that says how many more there are. On a low screen
// the box shrinks and the list scrolls with any number of members.
const props = defineProps<{
  members: GroupMember[]
  currentUserId: string | null
  avatarSize: number
}>()

const { t } = useI18n()
const list = useTemplateRef<HTMLElement>('list')

const sorted = computed(() => sortMembers(props.members))

// The tiles are narrow, so they show first names: "Anna". Members who share
// a first name (ignoring case) add the initial of their last word,
// "Anna S."; if that is still the same, or there is no last word, it stays
// so. The full name is in the tile's title.
const shortNames = computed(() => {
  const key = (member: GroupMember) => firstName(member.displayName).toLocaleLowerCase()
  const counts = new Map<string, number>()
  for (const member of props.members) {
    counts.set(key(member), (counts.get(key(member)) ?? 0) + 1)
  }
  const names = new Map<string, string>()
  for (const member of props.members) {
    const first = firstName(member.displayName)
    const words = member.displayName.trim().split(/\s+/)
    const initial = words.length > 1 ? Array.from(words[words.length - 1]!)[0] : undefined
    names.set(
      member.userId,
      (counts.get(key(member)) ?? 0) > 1 && initial ? `${first} ${initial}.` : first,
    )
  }
  return names
})

const scrolls = computed(() => props.members.length > VISIBLE_MEMBERS)
const atEnd = ref(false)

// Two full rows and half of the third, so the cut shows there is more:
// 254px with 48px avatars (sheet), 244px with 44px (popover), at a 16px
// root font size. The text part is in rem, the avatar in px (BaseAvatar).
const maxHeight = computed(() => {
  const row = `(${props.avatarSize}px + ${ENTRY_TEXT})`
  return `calc(var(--space-3) + 2 * (${row} + var(--space-1-5)) + ${row} / 2)`
})

function updateAtEnd() {
  const el = list.value
  if (!el) return
  atEnd.value = el.scrollTop + el.clientHeight >= el.scrollHeight - END_TOLERANCE_PX
}

// Members that join (or leave) live change how far the end is, without a
// scroll event: measure again once the list has its new rows.
watch(
  () => props.members.length,
  async () => {
    await nextTick()
    updateAtEnd()
  },
)
</script>

<template>
  <div :class="['grid-box', { 'grid-box--scrolls': scrolls }]">
    <!-- tabindex: a list that scrolls must be reachable by keyboard to scroll it. -->
    <ul
      ref="list"
      class="grid"
      :aria-label="t('householdMenu.membersLabel', { count: members.length }, members.length)"
      :tabindex="scrolls ? 0 : undefined"
      :style="scrolls ? { maxHeight } : undefined"
      @scroll.passive="updateAtEnd"
    >
      <li v-for="member in sorted" :key="member.userId" class="member" :title="member.displayName">
        <BaseAvatar
          class="avatar"
          :name="member.displayName"
          :src="member.avatarUrl"
          :size="avatarSize"
        />
        <span class="name">{{ shortNames.get(member.userId) }}</span>
        <!-- The viewer's own role is in the menu's head already. -->
        <span class="role">{{
          member.userId === currentUserId
            ? t('householdMenu.you')
            : t(`settings.roles.${member.role}`)
        }}</span>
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
  box-sizing: border-box;
  /* Always a scroll container, so the list can scroll when the box shrinks
     on a low screen, not only from nine members on. */
  overflow-y: auto;
  padding: var(--space-3) var(--space-1-5);
  list-style: none;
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

.role {
  color: var(--color-text-muted);
  font-size: 0.75rem;
  font-weight: var(--font-weight-semibold);
  line-height: 1rem;
}

/* A narrow window, as with a large font on the phone: as many columns as the
   longest role ("Gründer:in") leaves room for, instead of four. */
@media (width < 18rem) {
  .grid {
    grid-template-columns: repeat(auto-fill, minmax(4.25rem, 1fr));
  }

  .role {
    max-width: 100%;
    overflow-wrap: anywhere;
    text-align: center;
  }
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
