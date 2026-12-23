<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseAvatar from '@/components/base/BaseAvatar.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import MemberRoleChip from '@/components/settings/MemberRoleChip.vue'
import IconBadge from './IconBadge.vue'
import type { DeletionTransfer } from '@/types/api'

const AVATAR_SIZE = 36

// One household the user owns with other members: who becomes the founder.
// Folded it shows the chosen person; "Change" opens the list of everybody.
// changed marks a household whose data changed since the user last looked.
const props = defineProps<{ transfer: DeletionTransfer; changed?: boolean }>()
const selected = defineModel<string>({ required: true })

const { t, d } = useI18n()
const expanded = ref(false)
const groupName = useId()
const options = useTemplateRef<HTMLFieldSetElement>('options')

// The "Change" button goes away on opening: the focus moves to the chosen radio.
async function expand() {
  expanded.value = true
  await nextTick()
  options.value?.querySelector<HTMLInputElement>('input:checked')?.focus()
}

const chosen = computed(
  () =>
    props.transfer.members.find((member) => member.userId === selected.value) ??
    props.transfer.members[0],
)

// The user counts as a member too, so one more than the possible successors.
const meta = computed(() =>
  t('accountDeletion.transfers.meta', {
    members: t('accountDeletion.transfers.members', props.transfer.members.length + 1),
    lists: t('accountDeletion.transfers.lists', props.transfer.listCount),
  }),
)

function since(joinedAt: string): string {
  return t('accountDeletion.transfers.memberSince', {
    date: d(new Date(joinedAt), { year: 'numeric', month: 'short' }),
  })
}
</script>

<template>
  <div :class="['card', { 'card--changed': changed }]">
    <div class="head">
      <IconBadge icon="home" tone="success" />
      <span class="head-text">
        <span :id="groupName" class="name">{{ transfer.groupName }}</span>
        <span class="meta">{{ meta }}</span>
      </span>
      <span v-if="changed" class="badge badge--changed">
        {{ t('accountDeletion.transfers.changed') }}
      </span>
    </div>

    <div v-if="!expanded && chosen" class="chosen">
      <BaseAvatar :name="chosen.displayName" :src="chosen.avatarUrl" :size="AVATAR_SIZE" />
      <div class="who">
        <span class="label">{{ t('accountDeletion.transfers.successorLabel') }}</span>
        <span class="person">
          <span class="person-name">{{ chosen.displayName }}</span>
          <MemberRoleChip :role="chosen.role" />
        </span>
      </div>
      <BaseButton variant="secondary" size="sm" @click="expand">
        {{ t('accountDeletion.transfers.change') }}
      </BaseButton>
    </div>

    <fieldset v-else ref="options" class="options" :aria-describedby="groupName">
      <legend class="label">{{ t('accountDeletion.transfers.successorLabel') }}</legend>
      <label
        v-for="member in transfer.members"
        :key="member.userId"
        :class="['option', { 'option--selected': member.userId === selected }]"
      >
        <input
          v-model="selected"
          class="radio"
          type="radio"
          :name="`successor-${transfer.groupId}`"
          :value="member.userId"
        />
        <BaseAvatar :name="member.displayName" :src="member.avatarUrl" :size="AVATAR_SIZE" />
        <span class="who">
          <span class="person">
            <span class="person-name">{{ member.displayName }}</span>
            <MemberRoleChip :role="member.role" />
            <span v-if="member.userId === transfer.suggestedSuccessorId" class="badge">
              {{ t('accountDeletion.transfers.suggested') }}
            </span>
          </span>
          <span class="since">{{ since(member.joinedAt) }}</span>
        </span>
      </label>
    </fieldset>
  </div>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: var(--space-3);
  border: var(--border-width-md) solid var(--color-divider);
  border-radius: var(--radius-lg);
  background: var(--color-bg);
}

/* A change since the user looked: dark frame and an orange ring. */
.card--changed {
  border-color: var(--color-border);
  box-shadow:
    0 0 0 3px var(--color-surface),
    0 0 0 6px var(--color-primary);
}

.head {
  display: flex;
  align-items: center;
  gap: 0.625rem;
}

.head-text {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
}

.name {
  min-width: 0;
  font-weight: var(--font-weight-black);
  overflow-wrap: anywhere;
}

.meta {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
}

.badge {
  flex: none;
  padding: 1px var(--space-2);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-heavy);
}

.badge--changed {
  background: var(--color-primary);
  color: var(--color-primary-contrast);
}

.chosen {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-2) var(--space-2) var(--space-2) 0.625rem;
  border-radius: var(--radius-md);
  background: var(--color-surface);
}

.who {
  min-width: 0;
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.label {
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-bold);
}

.person {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
}

.person-name {
  font-weight: var(--font-weight-black);
  overflow-wrap: anywhere;
}

.since {
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-medium);
}

.options {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

.options .label {
  padding: 0;
  margin-bottom: var(--space-1);
}

.option {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 3.25rem;
  padding: var(--space-2) var(--space-3);
  border: var(--border-width-md) solid transparent;
  border-radius: var(--radius-md);
  cursor: pointer;
}

.option--selected {
  border-color: var(--color-border);
  background: var(--color-surface);
}

.option:has(.radio:focus-visible) {
  outline: var(--border-width-md) solid var(--color-focus);
  outline-offset: 2px;
}

.radio {
  flex: none;
  width: 1.25rem;
  height: 1.25rem;
  margin: 0;
  accent-color: var(--color-border);
}

/* A narrow dialog (its body is the container), as with a large font on the
   phone: names have a line of their own, so they wrap between words; icons,
   avatar and button stand above it. */
@container (width < 15rem) {
  .head,
  .chosen,
  .option {
    flex-wrap: wrap;
  }

  .head-text,
  .who {
    order: 1;
    flex-basis: 100%;
  }

  /* So "Benedikt" and "Mitglied" fit a 320px phone at 200 %. */
  .card,
  .option {
    padding-inline: var(--space-2);
  }

  .badge--changed,
  .chosen > :last-child {
    margin-left: auto;
  }
}
</style>
