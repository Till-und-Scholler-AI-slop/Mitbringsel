<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterView, useRoute, useRouter } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import SettingsNav from '@/components/app-settings/SettingsNav.vue'
import { DESKTOP_SETTINGS_QUERY, sectionByRouteName } from '@/components/app-settings/sections'
import RouteWindow from '@/components/layout/RouteWindow.vue'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { backToSettingsIndex, closeOverlay } from '@/router/overlayReturn'

const { t } = useI18n()
const route = useRoute()
const router = useRouter()
const isDesktop = useMediaQuery(DESKTOP_SETTINGS_QUERY)

const isIndex = computed(() => route.name === 'settings')
const section = computed(() => sectionByRouteName(route.name))
const sectionTitle = computed(() =>
  section.value ? t(section.value.titleKey) : t('appSettings.title'),
)
const sectionSubtitle = computed(() =>
  section.value ? t(section.value.subtitleKey, { app: t('app.name') }) : '',
)

// When resizing from phone to desktop while on /settings, replace the index
// entry so /settings is not left behind as a dead end in browser history.
watch(isDesktop, (desktop) => {
  if (desktop && route.name === 'settings') {
    void router.replace({ name: 'settings-general' })
  }
})

function onClose() {
  void closeOverlay(router)
}

function onBack() {
  void backToSettingsIndex(router)
}
</script>

<template>
  <RouteWindow v-if="isDesktop" :title="sectionTitle" :subtitle="sectionSubtitle" @close="onClose">
    <template #aside><SettingsNav /></template>
    <RouterView />
  </RouteWindow>

  <div v-else class="phone-shell">
    <header class="phone-bar">
      <div class="phone-top">
        <button
          v-if="isIndex"
          type="button"
          class="circle-action press-inset"
          :aria-label="t('common.close')"
          @click="onClose"
        >
          <BaseIcon name="close" :size="22" :stroke-width="2.75" />
        </button>
        <button
          v-else
          type="button"
          class="circle-action press-inset"
          :aria-label="t('appSettings.back')"
          @click="onBack"
        >
          <BaseIcon name="arrowLeft" :size="22" :stroke-width="2.75" />
        </button>
      </div>

      <h1 class="phone-title">{{ sectionTitle }}</h1>
      <p v-if="!isIndex && sectionSubtitle" class="phone-sub">{{ sectionSubtitle }}</p>
    </header>

    <main :class="['phone-content', { 'phone-content--index': isIndex }]">
      <RouterView />
    </main>
  </div>
</template>

<style scoped>
.phone-shell {
  min-height: 100vh;
  min-height: 100dvh;
  display: flex;
  flex-direction: column;
}

.phone-bar {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  padding: calc(0.625rem + env(safe-area-inset-top)) var(--space-4) 1.375rem;
  border-radius: 0 0 var(--radius-xl) var(--radius-xl);
  background: var(--color-brand);
  color: var(--color-on-brand);
}

.phone-top {
  display: flex;
  align-items: center;
  min-height: var(--size-touch);
}

/* White in both themes, matching the circular back button on GroupSettingsView. */
.circle-action {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size-touch);
  height: var(--size-touch);
  padding: 0;
  border: var(--border-width-md) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-white);
  color: var(--color-on-accent);
  text-decoration: none;
}

.phone-title {
  margin: 0;
  padding-left: var(--space-1);
  font-size: 1.875rem;
  line-height: 2.125rem;
  font-weight: var(--font-weight-black);
  letter-spacing: -0.03em;
  /* "Einstellungen" at a large font is wider than the phone: it breaks
     (with a hyphen where the browser can) instead of widening the page. */
  overflow-wrap: break-word;
  hyphens: auto;
}

.phone-sub {
  margin: calc(-1 * var(--space-1)) 0 0;
  padding-left: var(--space-1);
  font-size: var(--font-size-sm);
  line-height: 1.3125rem;
  font-weight: var(--font-weight-semibold);
}

.phone-content {
  padding: 1.125rem var(--space-4) var(--space-8);
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.phone-content--index {
  padding-top: 1.375rem;
}
</style>
