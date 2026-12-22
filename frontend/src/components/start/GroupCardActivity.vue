<script setup lang="ts">
import { computed } from 'vue'

import BaseAvatar from '@/components/base/BaseAvatar.vue'
import { useActivityText } from '@/composables/useActivityText'
import { useLocale } from '@/composables/useLocale'
import { isFreshActivity } from '@/services/freshActivity'
import { timeAgo } from '@/services/relativeTime'
import { useAuthStore } from '@/stores/auth'
import type { ActivityEntry } from '@/types/api'

// The last thing that happened in a household, one row on its card. The card
// label carries the text for screen readers, so this row is hidden from them.
const props = defineProps<{ entry: ActivityEntry; now: Date }>()

const { format, actorOf } = useActivityText()
const { locale } = useLocale()
const auth = useAuthStore()

const text = computed(() => format(props.entry))
const who = computed(() => actorOf(props.entry))
const when = computed(() =>
  timeAgo(new Date(props.entry.createdAt), props.now, locale.value, 'short'),
)
const fresh = computed(() => isFreshActivity(props.entry, props.now, auth.user?.id ?? null))
</script>

<template>
  <span class="activity" :class="{ 'activity--fresh': fresh }" aria-hidden="true">
    <BaseAvatar
      :name="who.kind === 'person' ? who.name : ''"
      :src="who.kind === 'person' ? who.avatarUrl : null"
      :size="28"
    />
    <i18n-t :keypath="text.keypath" tag="span" class="sentence">
      <template #name>
        <strong>{{ text.params.name }}</strong>
      </template>
      <template #item>
        <strong>{{ text.params.item }}</strong>
      </template>
      <template v-if="text.params.quantity !== undefined" #quantity>{{
        text.params.quantity
      }}</template>
      <template v-if="text.params.list !== undefined" #list>{{ text.params.list }}</template>
      <template v-if="text.params.from !== undefined" #from>{{ text.params.from }}</template>
      <template v-if="text.params.recipe !== undefined" #recipe>{{ text.params.recipe }}</template>
    </i18n-t>
    <time class="time" :datetime="entry.createdAt">{{ when }}</time>
  </span>
</template>

<style scoped>
.activity {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  padding: 0.5rem 0.75rem 0.5rem 0.5rem;
  border-radius: 0.875rem;
  background: var(--color-bg);
}

/* Another member changed something just now: the same highlight as a changed item row. */
.activity--fresh {
  background: var(--color-recent-bg);
  box-shadow: var(--shadow-recent);
}

.sentence {
  flex: 1;
  min-width: 0;
  font-size: 0.875rem;
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
  overflow-wrap: anywhere;
}

/* A narrow card (GroupCard is the container), as with a large font on the
   phone: the avatar and the time keep the first line, the sentence gets the
   whole width below them. */
@container (width < 15rem) {
  .activity {
    flex-wrap: wrap;
  }

  .sentence {
    order: 1;
    flex-basis: 100%;
  }

  .time {
    margin-left: auto;
  }
}

.sentence :deep(strong) {
  font-weight: var(--font-weight-black);
}

.time {
  flex: none;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-bold);
}
</style>
