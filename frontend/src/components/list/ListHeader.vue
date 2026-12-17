<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, useRouter } from 'vue-router'

import BaseAvatar from '@/components/base/BaseAvatar.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import HouseholdSwitcher from '@/components/list/HouseholdSwitcher.vue'
import SyncCloud from '@/components/list/SyncCloud.vue'
import CreateGroupDialog from '@/components/start/CreateGroupDialog.vue'
import JoinGroupDialog from '@/components/start/JoinGroupDialog.vue'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { useGroupsStore } from '@/stores/groups'
import type { Group } from '@/types/api'

const MAX_AVATARS = 4
const AVATAR_SIZE = 34

// The head of the list view, one row: on the phone a green bar with the way
// home, the household name and the sync cloud; on the desktop the name with
// up to four member avatars and the cloud at the right end. The default slot
// holds the list chips, which the view wires to its own dialogs.
// Without `group` (still loading) the row holds the way home and the cloud.
const props = defineProps<{ group?: Group }>()

const { t } = useI18n()
// Phone and desktop differ in what the row holds, not only in its look:
// v-if instead of CSS, so the desktop has no hidden link to tab through.
const desktop = useMediaQuery('(min-width: 48rem)')
const router = useRouter()
const groups = useGroupsStore()

const createGroupOpen = ref(false)
const joinOpen = ref(false)

const members = computed(() => props.group?.members ?? [])
const shownMembers = computed(() => members.value.slice(0, MAX_AVATARS))
const hiddenCount = computed(() => members.value.length - shownMembers.value.length)
// Names every member, also those behind "+n".
const memberNames = computed(() => members.value.map((m) => m.displayName).join(', '))

function openCreatedGroup(created: Group) {
  return router.push({ name: 'group', params: { groupId: created.id } })
}
</script>

<template>
  <!-- On the phone a green header; on the desktop the plain top of the
     page, as the sidebar holds the way back to the start page. -->
  <header class="bar">
    <div class="head">
      <RouterLink v-if="!desktop" class="back" :to="{ name: 'home' }" :aria-label="t('list.home')">
        <span class="back-circle" aria-hidden="true">
          <BaseIcon name="arrowLeft" :size="18" :stroke-width="2.75" />
        </span>
      </RouterLink>

      <template v-if="group">
        <HouseholdSwitcher
          class="household"
          :current="group"
          :groups="groups.groups"
          @create="createGroupOpen = true"
          @join="joinOpen = true"
        />
        <span
          v-if="desktop"
          class="members"
          role="img"
          :aria-label="t('list.membersLabel', { names: memberNames })"
        >
          <BaseAvatar
            v-for="member in shownMembers"
            :key="member.userId"
            class="member"
            :name="member.displayName"
            :src="member.avatarUrl"
            :size="AVATAR_SIZE"
          />
          <span v-if="hiddenCount > 0" class="member more" aria-hidden="true"
            >+{{ hiddenCount }}</span
          >
        </span>
      </template>

      <span class="spacer" aria-hidden="true" />
      <SyncCloud />
    </div>

    <slot />

    <CreateGroupDialog v-model:open="createGroupOpen" @created="openCreatedGroup" />
    <JoinGroupDialog v-model:open="joinOpen" />
  </header>
</template>

<style scoped>
.bar {
  /* The list chips in the slot scroll out to the screen edges. */
  --chips-bleed: 0.875rem;

  display: flex;
  flex-direction: column;
  padding: calc(var(--space-1-5) + env(safe-area-inset-top)) var(--chips-bleed) var(--space-3);
  border-radius: 0 0 1.5rem 1.5rem;
  background: var(--color-brand);
  color: var(--color-on-brand);
}

.head {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  min-height: 2.75rem;
}

/* A 44px tap area around a 38px ring, its ring aligned with the chips. */
.back {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  margin-left: -3px;
  border-radius: var(--radius-full);
  color: inherit;
}

.back-circle {
  display: grid;
  place-items: center;
  width: 2.375rem;
  height: 2.375rem;
  box-sizing: border-box;
  border: var(--border-width-sm) solid currentColor;
  border-radius: var(--radius-full);
}

/* The name takes the room left and shortens with "…" on the phone. */
.household {
  flex: 0 1 auto;
}

/* Phone: the switcher panel hangs from the row, not from the name behind
   the way home, so it keeps to the screen width. */
@media (max-width: 47.99rem) {
  .head {
    position: relative;
  }

  .head > .household {
    position: static;
  }
}

.spacer {
  flex: 1;
}

.members {
  flex: none;
  display: flex;
}

/* Overlapping, each with a ring in the page color to tell them apart. */
.member {
  box-shadow: 0 0 0 2.5px var(--color-bg);
}

.member + .member {
  margin-left: calc(-1 * var(--space-2));
}

.more {
  display: grid;
  place-items: center;
  min-width: 2.125rem;
  height: 2.125rem;
  padding: 0 var(--space-1-5);
  box-sizing: border-box;
  border-radius: var(--radius-full);
  background: var(--color-text);
  color: var(--color-bg);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-black);
  line-height: 1;
}

/* Desktop: no green header; the household name stands large on the page,
   above the chips, at most 820px wide like the items below. */
@media (min-width: 48rem) {
  .bar {
    gap: var(--space-5);
    width: 100%;
    max-width: 51.25rem;
    box-sizing: border-box;
    margin: 0 auto;
    padding: 2.25rem var(--space-6) 0;
    border-radius: 0;
    background: transparent;
    color: var(--color-text);
  }

  .head {
    flex-wrap: wrap;
    gap: var(--space-4);
  }
}

/* Large screens: across the list and the context column; ListView's grid
   sets the width and the space around (80rem: CONTEXT_COLUMN_QUERY). */
@media (min-width: 80rem) {
  .bar {
    max-width: none;
    padding: 0;
  }
}
</style>
