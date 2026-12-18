<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseSpinner from '@/components/base/BaseSpinner.vue'

// The bar at the bottom of the end (designs "rezepte-weg3b-a7", "c1",
// "d5"): a hint and "Speichern". Saving can always be tried, the editor
// then says what is missing; only offline it is locked (aria-disabled, so
// it keeps the focus and the hint says why).
defineProps<{ hint: string; locked: boolean; saving: boolean }>()
defineEmits<{ save: [] }>()

const { t } = useI18n()
const button = useTemplateRef<HTMLButtonElement>('button')

defineExpose({ focus: () => button.value?.focus() })
</script>

<template>
  <div class="footer">
    <p class="hint" aria-live="polite">{{ hint }}</p>
    <button
      ref="button"
      type="button"
      :class="['save', locked ? 'save--locked' : 'press-sticker']"
      :aria-disabled="locked || saving || undefined"
      :aria-busy="saving || undefined"
      @click="!locked && !saving && $emit('save')"
    >
      <BaseIcon v-if="locked" name="cloudOff" :size="20" :stroke-width="2.5" />
      <BaseSpinner v-else-if="saving" :size="20" />
      {{ t('recipes.editor.end.save') }}
    </button>
  </div>
</template>

<style scoped>
.footer {
  position: sticky;
  bottom: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.625rem var(--space-3);
  padding: 0.625rem var(--space-3) calc(0.875rem + env(safe-area-inset-bottom));
  border-top: 1.5px solid var(--color-divider);
  background: var(--color-bg);
}

.hint {
  flex: 1 1 10rem;
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  line-height: 1.25rem;
}

.save {
  flex: 0 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-width: 8.5rem;
  min-height: 3.625rem;
  box-sizing: border-box;
  margin-left: auto;
  padding: 0 var(--space-5);
  border: var(--border-width-md) solid var(--color-primary-contrast);
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
  font: inherit;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}

.save--locked {
  border-style: dashed;
  border-color: var(--color-text-muted);
  background: transparent;
  color: var(--color-text-muted);
  box-shadow: none;
  cursor: default;
}
</style>
