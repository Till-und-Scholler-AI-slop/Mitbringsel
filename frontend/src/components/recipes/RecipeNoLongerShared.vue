<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'

// On the page of someone else's recipe that was taken back while it is open
// (#652, ADR 0016): it stays until the page is left, and this says so. It
// looks like the hint for unsaved changes (RecipeDraftHint).
//
// The page always has it, so that a screen reader knows the live region
// before it says something. Until then it takes no room.
defineProps<{ shown: boolean }>()

const { t } = useI18n()
const root = useTemplateRef<HTMLElement>('root')

defineExpose({ focus: () => root.value?.focus({ preventScroll: true }) })
</script>

<template>
  <div ref="root" :class="shown ? 'hint' : 'sr-only'" role="status" tabindex="-1">
    <template v-if="shown">
      <BaseIcon class="icon" name="infoCircle" :size="20" />
      <p>
        <strong>{{ t('recipes.read.noLongerShared.title') }}</strong>
        {{ t('recipes.read.noLongerShared.text') }}
      </p>
    </template>
  </div>
</template>

<style scoped>
.hint {
  display: flex;
  align-items: flex-start;
  gap: 0.625rem;
  padding: 0.75rem 0.875rem;
  border-radius: 1.125rem;
  background: var(--color-muted-bg);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
}

.icon {
  flex: none;
}

.hint p {
  min-width: 0;
  margin: 0;
  overflow-wrap: break-word;
}

.hint strong {
  display: block;
  font-weight: var(--font-weight-black);
}
</style>
