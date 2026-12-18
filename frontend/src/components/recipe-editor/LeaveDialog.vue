<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseDialog from '@/components/base/BaseDialog.vue'
import { trimSpace } from '@/services/recipeContent'

// Leaving a new recipe that is not saved (design "rezepte-weg3b-c3"): keep
// the draft on this device, go on writing, or throw it away. Closing the
// sheet goes on writing.
const props = defineProps<{ title: string }>()
defineEmits<{ keep: []; discard: [] }>()
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const text = computed(() => {
  const title = trimSpace(props.title)
  return title ? t('recipes.editor.leave.text', { title }) : t('recipes.editor.leave.textUntitled')
})
</script>

<template>
  <BaseDialog v-model:open="open" :title="t('recipes.editor.leave.title')">
    <p class="text">{{ text }}</p>
    <div class="buttons">
      <BaseButton size="lg" class="keep" @click="$emit('keep')">
        {{ t('recipes.editor.leave.keep') }}
      </BaseButton>
      <BaseButton variant="secondary" size="lg" class="continue" @click="open = false">
        {{ t('recipes.editor.leave.continue') }}
      </BaseButton>
      <button type="button" class="discard" @click="$emit('discard')">
        {{ t('recipes.editor.leave.discard') }}
      </button>
    </div>
  </BaseDialog>
</template>

<style scoped>
.text {
  margin: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
  line-height: 1.4375rem;
  overflow-wrap: break-word;
}

.buttons {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.discard {
  min-height: var(--size-touch);
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-danger-text);
  font: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
  text-decoration: underline;
  cursor: pointer;
}
</style>
