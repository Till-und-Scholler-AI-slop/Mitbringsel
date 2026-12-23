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
import { useRecipeImageResults } from '@/composables/useRecipeImageResults'
import { isOverlayRoute, overlayBackground, overlayFallback } from '@/router/overlayReturn'
import { applyTheme } from '@/services/theme'
import { useAuthStore } from '@/stores/auth'
import { usePreferencesStore } from '@/stores/preferences'

const { locale: i18nLocale } = useI18n({ useScope: 'global' })
const preferences = usePreferencesStore()
const auth = useAuthStore()
const { hasSidebar, hasBottomBar } = provideAppFrameLayout()
const { topDialog } = provideModalStack()
useItemRejections()
usePreferenceRejections()
useRecipeImageResults()

const router = useRouter()
const route = useRoute()
const isDesktop = useMediaQuery(DESKTOP_SETTINGS_QUERY)
const storedBackground = overlayBackground(router)

// The page behind a window opened directly (meta.overlay), memoized per path
// so switching settings sections neither re-resolves nor re-renders it. Route
// components are eager, so the resolved location has its matched components.
let fallback: RouteLocationNormalizedLoaded | null = null
function fallbackFor(overlay: RouteLocationNormalizedLoaded): RouteLocationNormalizedLoaded {
  const target = router.resolve(overlayFallback(overlay))
  if (fallback?.fullPath !== target.fullPath) {
    fallback = target as unknown as RouteLocationNormalizedLoaded
  }
  return fallback
}

// Background route pattern (#264, #352): while an overlay route (settings,
// manage household) is open on desktop, the first RouterView stays pinned to
// the origin route (or the route's fallback on direct entry) so it stays
// mounted with its state and scroll position, and the second RouterView
// renders the overlay view as a modal window on top.
// Components rendered in the background must not call useRoute() (it returns
// the overlay route there); they receive route params through props. They
// must not navigate on their own either (router.replace would act on the
// overlay route): BackgroundScope marks them, and usePageReplace moves only
// the background route instead.
const background = computed<RouteLocationNormalizedLoaded | null>(() =>
  isDesktop.value && isOverlayRoute(route) ? (storedBackground.value ?? fallbackFor(route)) : null,
)

// Keep vue-i18n, <html lang>, and the document theme in step with the store.
watchEffect(() => {
  i18nLocale.value = preferences.locale
  document.documentElement.lang = preferences.locale
  applyTheme(preferences.theme)
})
</script>

<template>
  <!-- The keys: pages load their data when they are built. If the user is only
       known afterwards (auth.lateStarts, #489), they are built once more. -->
  <RouterView v-slot="{ Component }" :route="background ?? undefined">
    <BackgroundScope :active="background !== null">
      <component :is="Component" :key="auth.lateStarts" />
    </BackgroundScope>
  </RouterView>
  <RouterView v-if="background" :key="auth.lateStarts" />
  <AppToasts
    :sidebar="hasSidebar && !topDialog"
    :bottom-bar="hasBottomBar && !topDialog"
    :teleport-to="topDialog"
  />
</template>
