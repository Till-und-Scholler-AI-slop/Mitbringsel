<script setup lang="ts">
import { computed, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, RouterView, useRoute, useRouter } from 'vue-router'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import SettingsNav from '@/components/app-settings/SettingsNav.vue'
import { DESKTOP_SETTINGS_QUERY, sectionByRouteName } from '@/components/app-settings/sections'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { closeSettings } from '@/router/settingsReturn'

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
  void closeSettings(router)
}
</script>

<template>
  <div v-if="isDesktop" class="desktop-shell">
    <div class="frame">
      <SettingsNav />

      <main class="desktop-content">
        <header class="desktop-head">
          <div class="head-copy">
            <h1 class="desktop-title">{{ sectionTitle }}</h1>
            <p v-if="sectionSubtitle" class="desktop-sub">{{ sectionSubtitle }}</p>
          </div>
          <BaseButton class="close-btn" variant="secondary" size="sm" @click="onClose">
            <BaseIcon name="close" :size="18" :stroke-width="2.75" /> {{ t('common.close') }}
          </BaseButton>
        </header>

        <RouterView />
      </main>
    </div>
  </div>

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
        <RouterLink
          v-else
          :to="{ name: 'settings' }"
          class="circle-action press-inset"
          :aria-label="t('appSettings.back')"
        >
          <BaseIcon name="arrowLeft" :size="22" :stroke-width="2.75" />
        </RouterLink>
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
.desktop-shell {
  min-height: 100vh;
  min-height: 100dvh;
  padding: var(--space-8) var(--space-6) var(--space-12);
  display: flex;
  justify-content: center;
  align-items: flex-start;
}

.frame {
  width: 100%;
  max-width: 67.5rem;
  min-height: 48.75rem;
  display: flex;
  flex-wrap: wrap;
  border: var(--border-width-lg) solid var(--color-border);
  border-radius: var(--radius-2xl);
  background: var(--color-surface);
  box-shadow: var(--shadow-sticker-lg);
  overflow: hidden;
}

.desktop-content {
  flex: 999 1 32.5rem;
  min-width: 0;
  padding: 1.875rem var(--space-10) var(--space-10);
  display: flex;
  flex-direction: column;
  gap: var(--space-7);
}

.desktop-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
}

.head-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

.desktop-title {
  margin: 0;
  font-size: var(--font-size-2xl);
  line-height: 2.5rem;
  font-weight: var(--font-weight-black);
  letter-spacing: -0.03em;
}

.desktop-sub {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-md);
  line-height: 1.375rem;
  font-weight: var(--font-weight-medium);
}

.close-btn {
  flex: none;
}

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
  padding: 0.625rem var(--space-4) 1.375rem;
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
