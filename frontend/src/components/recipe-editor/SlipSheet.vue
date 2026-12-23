<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseDialog from '@/components/base/BaseDialog.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { slipCount, slipOf } from '@/services/recipeEditor'

import IngredientSlip from './IngredientSlip.vue'

// "Zettel · 8" in the bar of the steps and the sheet it opens with the
// ingredient slip. "ändern" closes the sheet and asks for that step.
const emit = defineEmits<{ change: [step: number] }>()

const { t } = useI18n()
const draft = useRecipeDraft()
const open = ref(false)
const count = computed(() => slipCount(slipOf(draft.content.value, draft.locale.value)))

function change(step: number) {
  open.value = false
  emit('change', step)
}
</script>

<template>
  <button type="button" class="open" aria-haspopup="dialog" @click="open = true">
    <BaseIcon name="stickyNote" :size="20" :stroke-width="2.5" />
    {{ t('recipes.editor.slip.open', { count }) }}
    <span class="sr-only">{{ t('recipes.editor.slip.openUnit', count) }}</span>
  </button>
  <BaseDialog v-model:open="open" :title="t('recipes.editor.slip.title')">
    <template #subtitle>
      <p class="intro">{{ t('recipes.editor.slip.intro') }}</p>
    </template>
    <IngredientSlip
      v-if="open"
      :content="draft.content.value"
      :recipe-locale="draft.locale.value"
      @change="change"
    />
  </BaseDialog>
</template>

<style scoped>
.open {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 3.625rem;
  box-sizing: border-box;
  padding: 0 0.875rem 0 0.75rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: 0.625rem 0.625rem 1.125rem 0.625rem;
  background: var(--color-paper);
  color: var(--color-text);
  box-shadow: var(--shadow-sticker);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  white-space: nowrap;
  transform: rotate(-2deg);
  cursor: pointer;
}

.intro {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
}
</style>
