<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseDialog from '@/components/base/BaseDialog.vue'
import { trimSpace } from '@/services/recipeContent'

import DialogChoice from './DialogChoice.vue'

// The recipe was deleted elsewhere while this draft was written (plan of
// the editor, #285): save the draft as a new recipe, or throw it away.
// Closing the sheet keeps the draft as it is. Saving is locked offline.
const props = defineProps<{ title: string; locked: boolean }>()
const emit = defineEmits<{ keep: []; discard: [] }>()
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
// Only a recipe with a name gets this far: saving asks for one first.
const text = computed(() => t('recipes.editor.gone.text', { title: trimSpace(props.title) }))
</script>

<template>
  <BaseDialog v-model:open="open" :title="t('recipes.editor.gone.title')">
    <p class="text">{{ text }}</p>
    <div class="choices">
      <DialogChoice
        primary
        :locked="locked"
        :title="t('recipes.editor.gone.keep')"
        :detail="t('recipes.editor.gone.keepDetail')"
        @choose="emit('keep')"
      />
      <DialogChoice
        :title="t('recipes.editor.gone.discard')"
        :detail="t('recipes.editor.gone.discardDetail')"
        @choose="emit('discard')"
      />
    </div>
  </BaseDialog>
</template>

<style scoped>
.text {
  margin: 0;
  padding: var(--space-3) 0.875rem;
  border-radius: var(--radius-md);
  background: var(--color-bg);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: 1.375rem;
  overflow-wrap: break-word;
}

.choices {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}
</style>
