<script setup lang="ts">
import { toRef } from 'vue'

import { provideBackgroundScope } from '@/composables/useBackgroundScope'

const props = defineProps<{ active: boolean }>()

// Always rendered (never behind v-if), so opening or closing the settings
// window keeps the component tree below, and with it the page instance.
provideBackgroundScope(toRef(() => props.active))
</script>

<template>
  <slot />
</template>
