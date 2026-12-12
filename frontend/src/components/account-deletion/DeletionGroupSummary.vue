<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import MemberRoleChip from '@/components/settings/MemberRoleChip.vue'
import type { DeletionGroup, DeletionLeave } from '@/types/api'

// The two quiet parts of the preview: households that are deleted with the
// account (only the user was in them) and households the user just leaves.
defineProps<{ deletions: DeletionGroup[]; leaves: DeletionLeave[] }>()

const { t } = useI18n()
</script>

<template>
  <section v-if="deletions.length > 0" class="block" aria-labelledby="deletions-title">
    <h3 id="deletions-title" class="title">{{ t('accountDeletion.deletions.title') }}</h3>
    <ul class="cards">
      <li v-for="group in deletions" :key="group.groupId" class="card">
        <span class="name">{{ group.groupName }}</span>
        <span class="text">{{ t('accountDeletion.deletions.body', group.listCount) }}</span>
      </li>
    </ul>
  </section>

  <section v-if="leaves.length > 0" class="block" aria-labelledby="leaves-title">
    <h3 id="leaves-title" class="title">{{ t('accountDeletion.leaves.title') }}</h3>
    <ul class="chips">
      <li v-for="leave in leaves" :key="leave.groupId" class="chip">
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
  flex-direction: column;
  gap: 2px;
  padding: var(--space-3) 0.875rem;
  border: var(--border-width-md) solid var(--color-divider);
  border-radius: var(--radius-md);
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
  padding: var(--space-1-5) var(--space-3);
  border: var(--border-width-sm) solid var(--color-divider);
  border-radius: var(--radius-full);
  font-size: var(--font-size-xs);
}
</style>
