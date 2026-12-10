<script setup lang="ts">
import { ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useContextOverview } from '@/composables/useContextOverview'
import type { OverviewTab } from '@/services/contextOverview'

// ARIA tablist switching between the household activity feed and the pinned
// second list. Arrow/Home/End keys move focus and activate automatically; a
// disabled "Second list" tab stays focusable (aria-disabled, not disabled) so
// screen-reader and keyboard users can hear why it is unavailable.
defineProps<{
  tabIds: Record<OverviewTab, string>
  panelId: string
}>()

const { t } = useI18n()
const { tab, selectTab, secondAvailable } = useContextOverview()

const disabledReasonId = useId()
const activityBtn = ref<HTMLButtonElement | null>(null)
const secondBtn = ref<HTMLButtonElement | null>(null)

function buttonFor(target: OverviewTab): HTMLButtonElement | null {
  return target === 'activity' ? activityBtn.value : secondBtn.value
}

function focusSelected() {
  buttonFor(tab.value)?.focus()
}
defineExpose({ focusSelected })

function onSecondClick() {
  if (secondAvailable.value) selectTab('second')
}

function onKeydown(event: KeyboardEvent) {
  const current: OverviewTab = event.currentTarget === secondBtn.value ? 'second' : 'activity'
  let target: OverviewTab | null = null
  if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
    target = current === 'activity' ? 'second' : 'activity'
  } else if (event.key === 'Home') {
    target = 'activity'
  } else if (event.key === 'End') {
    target = 'second'
  }
  if (!target) return

  event.preventDefault()
  buttonFor(target)?.focus()
  if (target === 'activity' || secondAvailable.value) {
    selectTab(target)
  }
}
</script>

<template>
  <div class="tabs-wrap">
    <div role="tablist" class="tabs" :aria-label="t('list.context.tabs.label')">
      <button
        :id="tabIds.activity"
        ref="activityBtn"
        type="button"
        role="tab"
        class="tab press-inset"
        :aria-selected="tab === 'activity'"
        :aria-controls="panelId"
        :tabindex="tab === 'activity' ? 0 : -1"
        @click="selectTab('activity')"
        @keydown="onKeydown"
      >
        <BaseIcon name="history" :size="16" />
        <span>{{ t('list.context.tabs.activity') }}</span>
      </button>

      <button
        :id="tabIds.second"
        ref="secondBtn"
        type="button"
        role="tab"
        class="tab press-inset"
        :aria-selected="tab === 'second'"
        :aria-controls="panelId"
        :tabindex="tab === 'second' ? 0 : -1"
        :aria-disabled="!secondAvailable || undefined"
        :aria-describedby="!secondAvailable ? disabledReasonId : undefined"
        :title="!secondAvailable ? t('list.context.tabs.secondDisabled') : undefined"
        @click="onSecondClick"
        @keydown="onKeydown"
      >
        <BaseIcon name="pin" :size="16" />
        <span>{{ t('list.context.tabs.second') }}</span>
      </button>
    </div>

    <span v-if="!secondAvailable" :id="disabledReasonId" class="sr-only">
      {{ t('list.context.tabs.secondDisabled') }}
    </span>
  </div>
</template>

<style scoped>
.tabs-wrap {
  width: 100%;
  align-self: stretch;
}

.tabs {
  display: flex;
  gap: var(--space-1);
  padding: var(--space-1);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
}

.tab {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-1-5);
  min-height: 2.75rem;
  padding: 0 var(--space-3);
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
  cursor: pointer;
}

.tab[aria-selected='true'] {
  background: var(--color-selected-bg);
  color: var(--color-selected-text);
}

.tab[aria-disabled='true'] {
  opacity: 0.45;
  cursor: not-allowed;
}
</style>
