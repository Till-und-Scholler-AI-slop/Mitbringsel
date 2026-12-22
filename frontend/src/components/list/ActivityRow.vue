<script setup lang="ts">
import { computed } from 'vue'

import BaseAvatar from '@/components/base/BaseAvatar.vue'
import BaseSticker from '@/components/base/BaseSticker.vue'
import { useActivityText } from '@/composables/useActivityText'
import { useLocale } from '@/composables/useLocale'
import { entryTime } from '@/services/relativeTime'
import { useListsStore } from '@/stores/lists'
import type { ActivityEntry } from '@/types/api'

const props = defineProps<{
  entry: ActivityEntry
  now: Date
}>()

const { format, actorOf } = useActivityText()
const { locale } = useLocale()
const lists = useListsStore()

const text = computed(() => format(props.entry))
const who = computed(() => actorOf(props.entry))
const list = computed(() => lists.byId(props.entry.listId))
const when = computed(() => entryTime(new Date(props.entry.createdAt), props.now, locale.value))
</script>

<template>
  <li class="row">
    <BaseAvatar
      :name="who.kind === 'person' ? who.name : ''"
      :src="who.kind === 'person' ? who.avatarUrl : null"
      :size="32"
    />
    <div class="content">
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
        <template v-if="text.params.recipe !== undefined" #recipe>{{
          text.params.recipe
        }}</template>
      </i18n-t>
      <div class="meta">
        <span v-if="list" class="list-chip">
          <BaseSticker :icon="list.icon" :size="18" />
          <span class="list-name">{{ list.name }}</span>
        </span>
        <time :datetime="entry.createdAt">{{ when }}</time>
      </div>
    </div>
  </li>
</template>

<style scoped>
.row {
  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
  padding: 0.625rem 0;
  border-bottom: 1.5px solid var(--color-divider);
}

.content {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.sentence {
  font-size: var(--font-size-md);
  line-height: 1.3125rem;
  font-weight: var(--font-weight-medium);
  overflow-wrap: anywhere;
}

.sentence :deep(strong) {
  font-weight: var(--font-weight-heavy);
}

.meta {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2);
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  line-height: 1.125rem;
  font-weight: var(--font-weight-semibold);
}

.list-chip {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  max-width: 100%;
  padding: 1px var(--space-2) 1px 2px;
  border-radius: var(--radius-full);
  background: var(--color-bg);
  color: var(--color-text);
}

.list-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}
</style>
