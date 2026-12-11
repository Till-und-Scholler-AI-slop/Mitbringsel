<script setup lang="ts">
import { watchEffect } from 'vue'
import { RouterView } from 'vue-router'

import AppToasts from '@/components/layout/AppToasts.vue'
import { provideAppFrameLayout } from '@/composables/useAppFrameLayout'
import { useItemRejections } from '@/composables/useItemRejections'
import { useLocale } from '@/composables/useLocale'

const { locale } = useLocale()
const { hasSidebar, hasBottomBar } = provideAppFrameLayout()
useItemRejections()

// Screen readers and hyphenation follow <html lang>, so it tracks the app language.
watchEffect(() => {
  document.documentElement.lang = locale.value
})
</script>

<template>
  <RouterView />
  <AppToasts :sidebar="hasSidebar" :bottom-bar="hasBottomBar" />
</template>
