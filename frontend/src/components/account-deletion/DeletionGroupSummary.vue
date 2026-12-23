<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

import MemberRoleChip from '@/components/settings/MemberRoleChip.vue'
import IconBadge from './IconBadge.vue'
import type { DeletionGroup, DeletionLeave } from '@/types/api'

// The two quiet parts of the preview: households that are deleted with the
// account (only the user was in them) and households the user just leaves.
defineProps<{ deletions: DeletionGroup[]; leaves: DeletionLeave[] }>()

const { t } = useI18n()
const deletionsId = useId()
const leavesId = useId()
</script>

<template>
  <section v-if="deletions.length > 0" class="block" :aria-labelledby="deletionsId">
    <h3 :id="deletionsId" class="title">{{ t('accountDeletion.deletions.title') }}</h3>
    <ul class="cards">
      <li v-for="group in deletions" :key="group.groupId" class="card">
        <IconBadge icon="trash" tone="soft-danger" />
        <span class="card-text">
          <span class="name">{{ group.groupName }}</span>
          <span class="text">{{ t('accountDeletion.deletions.body', group.listCount) }}</span>
        </span>
      </li>
    </ul>
  </section>

  <section v-if="leaves.length > 0" class="block" :aria-labelledby="leavesId">
    <h3 :id="leavesId" class="title">{{ t('accountDeletion.leaves.title') }}</h3>
    <ul class="chips">
      <li v-for="leave in leaves" :key="leave.groupId" class="chip">
        <IconBadge icon="home" tone="muted" small />
        <span class="name">{{ leave.groupName }}</span>
        <MemberRoleChip :role="leave.role" />
      </li>
    </ul>
  </section>
</template>

<style scoped>
.block {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.title {
  margin: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
}

.cards,
.chips {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.card {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: 0.625rem var(--space-3);
  border: var(--border-width-md) solid var(--color-danger);
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.card-text {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.name {
  min-width: 0;
  font-weight: var(--font-weight-black);
  overflow-wrap: anywhere;
}

.text {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
  line-height: 1.3125rem;
}

.chips {
  flex-direction: row;
  flex-wrap: wrap;
}

.chip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 2.5rem;
  padding: 0 0.875rem 0 0.3125rem;
  border: var(--border-width-sm) solid var(--color-divider);
  border-radius: var(--radius-full);
  background: var(--color-bg);
  font-size: var(--font-size-xs);
}

/* The role keeps its word; a long name takes a second line instead. */
.chip :deep(.role) {
  flex: none;
}

/* A narrow dialog (its body is the container), as with a large font on the
   phone: the name has a line of its own, icon and role stand above it. */
@container (width < 15rem) {
  .card,
  .chip {
    flex-wrap: wrap;
    row-gap: var(--space-1);
  }

  .chip {
    padding: var(--space-2) var(--space-3);
    border-radius: var(--radius-lg);
  }

  .card-text,
  .chip .name {
    order: 1;
    flex-basis: 100%;
  }
}
</style>
