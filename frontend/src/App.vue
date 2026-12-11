<script setup lang="ts">
import { watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterView } from 'vue-router'

import AppToasts from '@/components/layout/AppToasts.vue'
import { provideAppFrameLayout } from '@/composables/useAppFrameLayout'
import { useItemRejections } from '@/composables/useItemRejections'
import { usePreferenceRejections } from '@/composables/usePreferenceRejections'
import { applyTheme } from '@/services/theme'
import { usePreferencesStore } from '@/stores/preferences'

const { locale: i18nLocale } = useI18n({ useScope: 'global' })
const preferences = usePreferencesStore()
const { hasSidebar, hasBottomBar } = provideAppFrameLayout()
useItemRejections()
usePreferenceRejections()

// Keep vue-i18n, <html lang>, and the document theme in step with the store.
watchEffect(() => {
  i18nLocale.value = preferences.locale
  document.documentElement.lang = preferences.locale
  applyTheme(preferences.theme)
})
</script>

<template>
  <RouterView />
  <AppToasts :sidebar="hasSidebar" :bottom-bar="hasBottomBar" />
</template>
