<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import BaseSpinner from '@/components/base/BaseSpinner.vue'
import ActivityRow from '@/components/list/ActivityRow.vue'
import { useErrorMessage } from '@/composables/useErrorMessage'
import { useLocale } from '@/composables/useLocale'
import { useNow } from '@/composables/useNow'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { dayLabel, startOfDay } from '@/services/relativeTime'
import { useActivityStore } from '@/stores/activity'
import type { ActivityEntry } from '@/types/api'

const props = defineProps<{ groupId: string }>()

const { t } = useI18n()
const { locale } = useLocale()
const { online } = useOnlineStatus()
const now = useNow()
const activity = useActivityStore()

const feed = computed(() => activity.feedOf(props.groupId))
const errorMessage = useErrorMessage(() => feed.value.errorCode)

interface DayGroup {
  day: number
  label: string
  entries: ActivityEntry[]
}

const groups = computed<DayGroup[]>(() => {
  const result: DayGroup[] = []
  for (const entry of feed.value.entries) {
    const at = new Date(entry.createdAt)
    const day = startOfDay(at)
    const last = result[result.length - 1]
    if (last && last.day === day) {
      last.entries.push(entry)
    } else {
      result.push({
        day,
        label: dayLabel(at, now.value, locale.value),
        entries: [entry],
      })
    }
  }
  return result
})

const sentinel = ref<HTMLElement | null>(null)
const sentinelVisible = ref(false)

watch(sentinel, (el, _prev, onCleanup) => {
  if (!el || typeof IntersectionObserver === 'undefined') {
    sentinelVisible.value = false
    return
  }
  const observer = new IntersectionObserver((entries) => {
    sentinelVisible.value = entries.some((e) => e.isIntersecting)
  })
  observer.observe(el)
  onCleanup(() => {
    sentinelVisible.value = false
    observer.disconnect()
  })
})

watch(
  [
    sentinelVisible,
    () => feed.value.loadingMore,
    () => feed.value.loadMoreFailed,
    () => feed.value.status,
    () => feed.value.nextCursor,
  ],
  ([visible, loadingMore, loadMoreFailed, status, nextCursor]) => {
    if (visible && !loadingMore && !loadMoreFailed && status === 'ready' && nextCursor !== null) {
      void activity.loadMore(props.groupId)
    }
  },
)
</script>

<template>
  <div class="panel">
    <h2 class="heading">{{ t('list.context.activity.heading') }}</h2>

    <template v-if="feed.entries.length === 0">
      <p v-if="feed.status === 'idle' || feed.status === 'loading'" class="notice" role="status">
        <BaseSpinner /> {{ t('list.context.activity.loading') }}
      </p>
      <BaseOfflineNotice
        v-else-if="feed.status === 'error' && !online"
        variant="inline"
        :text="t('list.context.activity.offline')"
      />
      <div v-else-if="feed.status === 'error'" class="notice notice--failed" role="alert">
        <p>{{ t('list.context.activity.loadFailed') }} {{ errorMessage }}</p>
        <BaseButton variant="secondary" @click="activity.retry(groupId)">
          <BaseIcon name="retry" /> {{ t('common.retry') }}
        </BaseButton>
      </div>
      <p v-else class="notice">{{ t('list.context.activity.empty') }}</p>
    </template>

    <template v-else>
      <section v-for="group in groups" :key="group.day" class="day-group">
        <h3 class="day-heading">{{ group.label }}</h3>
        <ol class="entries">
          <ActivityRow v-for="entry in group.entries" :key="entry.id" :entry="entry" :now="now" />
        </ol>
      </section>

      <div v-if="feed.status === 'error'" class="notice notice--failed" role="alert">
        <p>{{ t('list.context.activity.loadFailed') }}</p>
        <BaseButton variant="secondary" @click="activity.retry(groupId)">
          <BaseIcon name="retry" /> {{ t('common.retry') }}
        </BaseButton>
      </div>
      <template v-else-if="feed.nextCursor !== null">
        <div ref="sentinel" class="sentinel" aria-hidden="true" />
        <p v-if="feed.loadingMore" class="notice" role="status">
          <BaseSpinner /> {{ t('list.context.activity.loadingMore') }}
        </p>
        <div v-else-if="feed.loadMoreFailed" class="notice notice--failed" role="alert">
          <p>{{ t('list.context.activity.loadMoreFailed') }}</p>
          <BaseButton variant="secondary" @click="activity.loadMore(groupId)">
            <BaseIcon name="retry" /> {{ t('common.retry') }}
          </BaseButton>
        </div>
      </template>
      <p v-else-if="feed.status === 'ready'" class="end">{{ t('list.context.activity.end') }}</p>
    </template>
  </div>
</template>

<style scoped>
.panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

.heading {
  margin: 0;
  font-size: var(--font-size-xl);
  line-height: 1.875rem;
  font-weight: var(--font-weight-display);
  letter-spacing: -0.02em;
}

.day-heading {
  margin: 0;
  padding: var(--space-3) 0 var(--space-1-5);
  color: var(--color-text-muted);
  font-size: 0.75rem;
  font-weight: var(--font-weight-black);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.entries {
  display: flex;
  flex-direction: column;
  margin: 0;
  padding: 0;
  list-style: none;
}

.sentinel {
  height: 1px;
}

.notice {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin: var(--space-2) 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
}

.notice--failed {
  flex-direction: column;
  align-items: flex-start;
}

.notice--failed p {
  margin: 0;
}

.end {
  margin: var(--space-3) 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-medium);
}
</style>
