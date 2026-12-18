<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'

// Offline in the editor (design "rezepte-weg3b-d4"): writing goes on, the
// draft stays on this device.
const { t } = useI18n()
</script>

<template>
  <div class="offline" role="status">
    <span class="icon" aria-hidden="true"><BaseIcon name="cloudOff" :size="20" /></span>
    <span class="text">
      <span class="title">{{ t('recipes.editor.offline.title') }}</span>
      <span>{{ t('recipes.editor.offline.text') }}</span>
    </span>
  </div>
</template>

<style scoped>
.offline {
  display: flex;
  gap: var(--space-3);
  padding: var(--space-3) 0.875rem;
  border-radius: 1.125rem;
  /* The ink card of the design: dark on the light page, light on the dark one. */
  background: var(--color-toast-bg);
  color: var(--color-toast-text);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
}

.icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.25rem;
  height: 2.25rem;
  border-radius: var(--radius-full);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
}

.text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
  overflow-wrap: break-word;
}

.title {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
}
</style>
