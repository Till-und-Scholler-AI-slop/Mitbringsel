<script setup lang="ts">
import { computed, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterView, useRoute, useRouter, type RouteLocationNormalizedLoaded } from 'vue-router'

import { DESKTOP_SETTINGS_QUERY } from '@/components/app-settings/sections'
import BackgroundScope from '@/components/layout/BackgroundScope.vue'
import AppToasts from '@/components/layout/AppToasts.vue'
import { provideAppFrameLayout } from '@/composables/useAppFrameLayout'
import { useItemRejections } from '@/composables/useItemRejections'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { provideModalStack } from '@/composables/useModalStack'
import { usePreferenceRejections } from '@/composables/usePreferenceRejections'
import { isSettingsRoute, settingsBackground } from '@/router/settingsReturn'
import { applyTheme } from '@/services/theme'
import { usePreferencesStore } from '@/stores/preferences'

const { locale: i18nLocale } = useI18n({ useScope: 'global' })
const preferences = usePreferencesStore()
const { hasSidebar, hasBottomBar } = provideAppFrameLayout()
const { topDialog } = provideModalStack()
useItemRejections()
usePreferenceRejections()

const router = useRouter()
const route = useRoute()
const isDesktop = useMediaQuery(DESKTOP_SETTINGS_QUERY)
const storedBackground = settingsBackground(router)

// Memoized once so direct links to /settings keep a stable fallback route and
// do not re-render StartView across section switches. Route components are
// eager, so the resolved location already has its matched components.
let homeFallback: RouteLocationNormalizedLoaded | null = null
function getHomeFallback(): RouteLocationNormalizedLoaded {
  if (!homeFallback) {
    homeFallback = router.resolve({ name: 'home' }) as unknown as RouteLocationNormalizedLoaded
  }
  return homeFallback
}

// Background route pattern (#264): while settings are open on desktop, the
// first RouterView stays pinned to the origin route (or home on direct entry)
// so it stays mounted with its state and scroll position, and the second
// RouterView renders SettingsView as a modal window on top.
// Components rendered in the background must not call useRoute() (it returns
// the settings route there); they receive route params through props. They
// must not navigate on their own either (router.replace would act on the
// settings route): BackgroundScope marks them, and usePageReplace moves only
// the background route instead.
const background = computed<RouteLocationNormalizedLoaded | null>(() =>
  isDesktop.value && isSettingsRoute(route) ? (storedBackground.value ?? getHomeFallback()) : null,
)

// Keep vue-i18n, <html lang>, and the document theme in step with the store.
watchEffect(() => {
  i18nLocale.value = preferences.locale
  document.documentElement.lang = preferences.locale
  applyTheme(preferences.theme)
})
</script>

<template>
  <RouterView v-slot="{ Component }" :route="background ?? undefined">
    <BackgroundScope :active="background !== null">
      <component :is="Component" />
    </BackgroundScope>
  </RouterView>
  <RouterView v-if="background" />
  <AppToasts
    :sidebar="hasSidebar && !topDialog"
    :bottom-bar="hasBottomBar && !topDialog"
    :teleport-to="topDialog"
  />
</template>
