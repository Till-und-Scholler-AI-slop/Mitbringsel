<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { useLocale } from '@/composables/useLocale'
import type { Person } from '@/services/personName'
import { formatWhen, timeAgo } from '@/services/relativeTime'

// The box of the edit card (design "KontextDesktop"): who added the item and
// when, and who changed it last. `updated` is missing for an item nobody
// changed since it was added: then only the first line shows.
export interface Action {
  who: Person
  /** ISO date-time. */
  at: string
}
const props = defineProps<{ created: Action; updated?: Action }>()

const { t } = useI18n()
const { locale } = useLocale()

// "4 min. ago" must not stand still while the card stays open.
const TICK_MS = 30_000
const now = ref(new Date())
const timer = setInterval(() => (now.value = new Date()), TICK_MS)
onBeforeUnmount(() => clearInterval(timer))

// The name is a separate part, so it can be bold.
function nameOf(who: Person): string {
  if (who.kind === 'member') return who.name
  return t(
    who.kind === 'former' ? 'list.context.form.formerMember' : 'list.context.form.deletedAccount',
  )
}

const createdWhen = computed(() => formatWhen(new Date(props.created.at), now.value, locale.value))
const updatedWhen = computed(() =>
  props.updated ? timeAgo(new Date(props.updated.at), now.value, locale.value, 'short') : '',
)
</script>

<template>
  <div class="meta-box">
    <span>
      {{ t('list.context.form.createdBy') }}
      <strong>{{ nameOf(created.who) }}</strong>
      · {{ createdWhen }}
    </span>
    <span v-if="updated">
      {{ t('list.context.form.updatedBy') }}
      <strong>{{ nameOf(updated.who) }}</strong>
      · {{ updatedWhen }}
    </span>
  </div>
</template>

<style scoped>
.meta-box {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0.75rem 0.875rem;
  border-radius: var(--radius-md);
  background: var(--color-bg);
  color: var(--color-text-muted);
  font-size: 0.875rem;
  line-height: 1.25rem;
  font-weight: var(--font-weight-semibold);
}

strong {
  color: var(--color-text);
  font-weight: var(--font-weight-heavy);
}
</style>
