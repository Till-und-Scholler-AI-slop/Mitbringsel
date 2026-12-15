<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseSticker from '@/components/base/BaseSticker.vue'
import ActivityPanel from '@/components/list/ActivityPanel.vue'
import ContextCard from '@/components/list/ContextCard.vue'
import OverviewTabs from '@/components/list/OverviewTabs.vue'
import SecondListPanel from '@/components/list/SecondListPanel.vue'
import { useActivityText } from '@/composables/useActivityText'
import { useContextOverview } from '@/composables/useContextOverview'
import { useLocale } from '@/composables/useLocale'
import { useNow } from '@/composables/useNow'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { useOpenCounts } from '@/composables/useOpenCounts'
import { entryTime } from '@/services/relativeTime'
import { useActivityStore } from '@/stores/activity'
import { useItemsStore } from '@/stores/items'
import { compareCreatedAt } from '@/stores/storeHelpers'
import type { Item } from '@/types/api'

// The top card of the context column: switches via ARIA tabs between the
// household activity feed ("Aktivität") and a second list pinned beside the
// open one ("Zweite Liste").
// collapsed: the form card below is open, this one is a bar.
defineProps<{ collapsed: boolean }>()
defineEmits<{ expand: []; collapse: [] }>()

const { t } = useI18n()
const { locale } = useLocale()
const { online } = useOnlineStatus()
const now = useNow()
const items = useItemsStore()
const activity = useActivityStore()
const { plain } = useActivityText()
const { openInList } = useOpenCounts()
const { groupId, tab, pinnedList } = useContextOverview()

const panelId = useId()
const tabIds = { activity: useId(), second: useId() }
const selectedTabId = computed(() => tabIds[tab.value])

const tabs = ref<InstanceType<typeof OverviewTabs> | null>(null)
const secondPanel = ref<InstanceType<typeof SecondListPanel> | null>(null)

const cardLabel = computed(() => {
  const name =
    tab.value === 'activity'
      ? t('list.context.tabs.activity')
      : (pinnedList.value?.name ?? t('list.context.tabs.second'))
  return t('list.context.overview.label', { name })
})

const barTitle = computed(() =>
  tab.value === 'activity' ? t('list.context.activity.title') : (pinnedList.value?.name ?? ''),
)

const activitySummary = computed(() => {
  const feed = activity.feedOf(groupId.value)
  const newest = feed.entries[0]
  if (newest) {
    return `${plain(newest)} · ${entryTime(new Date(newest.createdAt), now.value, locale.value)}`
  }
  if (feed.status === 'idle' || feed.status === 'loading') {
    return t('list.context.activity.barLoading')
  }
  if (feed.status === 'error') {
    return online.value
      ? t('list.context.activity.barFailed')
      : t('list.context.activity.barOffline')
  }
  return t('list.context.activity.barEmpty')
})

// "3 open · latest Brötchen": how many are open and what was added last.
// The newest by createdAt: the list is in shared order (ADR 0014), so the
// last item is not necessarily the newest one.
const secondSummary = computed(() => {
  const list = pinnedList.value
  if (!list) return ''
  const count = openInList(list.id)
  const open = count === null ? '' : t('list.context.second.open', count)
  const latest = items
    .openItems(list.id)
    .reduce<Item | undefined>(
      (newest, item) => (!newest || compareCreatedAt(item, newest) > 0 ? item : newest),
      undefined,
    )
  return latest && open ? t('list.context.second.summary', { open, name: latest.name }) : open
})

const barSummary = computed(() =>
  tab.value === 'activity' ? activitySummary.value : secondSummary.value,
)

// Focus goes to the active tab in Activity, or to quick-add in Second list.
defineExpose({
  focusStart: () => {
    if (tab.value === 'activity') tabs.value?.focusSelected()
    else secondPanel.value?.focusAdd()
  },
})
</script>

<template>
  <ContextCard
    :label="cardLabel"
    :collapsed="collapsed"
    collapsible
    :collapse-label="t('list.context.overview.collapse')"
    :bar-title="barTitle"
    :bar-summary="barSummary"
    bar-chevron="down"
    @expand="$emit('expand')"
    @collapse="$emit('collapse')"
  >
    <template #bar-icon>
      <span v-if="tab === 'activity'" class="activity-bar-icon" aria-hidden="true">
        <BaseIcon name="history" :size="20" :stroke-width="2.5" />
      </span>
      <BaseSticker v-else-if="pinnedList" :icon="pinnedList.icon" :size="48" />
    </template>
    <template #head>
      <OverviewTabs ref="tabs" :tab-ids="tabIds" :panel-id="panelId" />
    </template>
    <div
      :id="panelId"
      role="tabpanel"
      class="tabpanel"
      :aria-labelledby="selectedTabId"
      :tabindex="tab === 'activity' ? 0 : undefined"
    >
      <ActivityPanel v-if="tab === 'activity'" :group-id="groupId" />
      <SecondListPanel v-else-if="pinnedList" ref="secondPanel" />
    </div>
  </ContextCard>
</template>

<style scoped>
.tabpanel {
  border-radius: var(--radius-md);
}

.tabpanel:focus-visible {
  outline: var(--border-width-lg) solid var(--color-focus);
  outline-offset: var(--border-width-sm);
}

.activity-bar-icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
}
</style>
