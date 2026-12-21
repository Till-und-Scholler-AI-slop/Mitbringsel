<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter, type RouteLocationRaw } from 'vue-router'

import { DESKTOP_SETTINGS_QUERY } from '@/components/app-settings/sections'
import BaseIcon from '@/components/base/BaseIcon.vue'
import RouteWindow from '@/components/layout/RouteWindow.vue'
import GroupSettingsContent from '@/components/settings/GroupSettingsContent.vue'
import { useLeaveRemovedGroup } from '@/composables/useLeaveRemovedGroup'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { backOrReplace } from '@/router/historyNav'
import { closeOverlay } from '@/router/overlayReturn'
import { useGroupsStore } from '@/stores/groups'

/**
 * "Manage household". On desktop a window over the page the user came from
 * (the route has meta.overlay; App.vue keeps that page mounted behind it),
 * with the same head as the settings window. On the phone its own page with
 * the green head and "Back".
 */
const props = defineProps<{ groupId: string }>()

const { t } = useI18n()
const router = useRouter()
const groups = useGroupsStore()
const isDesktop = useMediaQuery(DESKTOP_SETTINGS_QUERY)
const groupName = computed(() => groups.byId(props.groupId)?.name ?? '')

// Leaving, deletion or removal closes the window (or the page) onto the
// start page; usePageReplace takes the household out of the history. The
// window goes at once (RouteWindow closes the dialog when it unmounts), not
// only after the browser went back: until then it would show "not found" and
// shrink to that.
const { leaving } = useLeaveRemovedGroup(() => props.groupId)

function groupBackTarget(): RouteLocationRaw {
  const back = router.options.history.state?.back
  if (typeof back === 'string' && back.startsWith('/')) {
    const resolved = router.resolve(back)
    if (
      (resolved.name === 'group' || resolved.name === 'list') &&
      resolved.params.groupId === props.groupId
    ) {
      return back
    }
  }
  return { name: 'group', params: { groupId: props.groupId } }
}

function goBack() {
  return backOrReplace(router, groupBackTarget())
}

function closeWindow() {
  void closeOverlay(router)
}
</script>

<template>
  <RouteWindow
    v-if="!leaving && isDesktop"
    :title="t('settings.title')"
    :subtitle="groupName"
    fit
    @close="closeWindow"
  >
    <GroupSettingsContent :group-id="groupId" />
  </RouteWindow>

  <div v-else-if="!leaving" class="settings">
    <header class="bar">
      <div class="bar-inner">
        <div class="top">
          <button type="button" class="back" :aria-label="t('settings.back')" @click="goBack">
            <BaseIcon name="arrowLeft" :size="24" :stroke-width="2.75" />
          </button>
        </div>
        <h1 class="title">{{ t('settings.title') }}</h1>
      </div>
    </header>

    <main class="content">
      <GroupSettingsContent :group-id="groupId" />
    </main>
  </div>
</template>

<style scoped>
.settings {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
  min-height: 100dvh;
}

.bar {
  padding: calc(0.625rem + env(safe-area-inset-top)) var(--space-4) 1.375rem;
  border-radius: 0 0 var(--radius-xl) var(--radius-xl);
  background: var(--color-brand);
  color: var(--color-on-brand);
}

.bar-inner {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 0.625rem;
  width: 100%;
  max-width: 68rem;
  margin: 0 auto;
}

.top {
  display: flex;
  align-items: center;
  justify-content: flex-start;
  gap: var(--space-3);
  align-self: stretch;
}

/* White in both themes, like the header it sits on. */
.back {
  display: grid;
  place-items: center;
  width: var(--size-touch);
  height: var(--size-touch);
  padding: 0;
  border: var(--border-width-md) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-white);
  color: var(--color-on-accent);
  cursor: pointer;
}

.title {
  margin: 0;
  padding-left: var(--space-1);
  font-size: 1.875rem;
  font-weight: var(--font-weight-black);
  line-height: 2.125rem;
  letter-spacing: -0.03em;
  /* At most as wide as the bar: "verwalten" at a large font on a small
     phone breaks (with a hyphen where the browser can) instead of widening
     the page. */
  max-width: 100%;
  box-sizing: border-box;
  overflow-wrap: break-word;
  hyphens: auto;
}

.content {
  width: 100%;
  max-width: 40rem;
  margin: 0 auto;
  padding: 1.125rem var(--space-4) var(--space-8);
}
</style>
