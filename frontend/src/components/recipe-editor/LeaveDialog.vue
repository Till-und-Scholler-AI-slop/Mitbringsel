<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseDialog from '@/components/base/BaseDialog.vue'
import { trimSpace } from '@/services/recipeContent'

// Leaving a recipe that is not saved (design "rezepte-weg3b-c3"). A new
// one: keep the draft on this device, go on writing, or throw it away. A
// change to a saved recipe (`edit`): save and close, keep the changes as a
// draft, or throw them away; going on writing is closing the sheet (X,
// Escape). Saving is locked offline (`locked`) and then says why. Closing
// the sheet goes on writing in either case.
const props = withDefaults(defineProps<{ title: string; edit?: boolean; locked?: boolean }>(), {
  edit: false,
  locked: false,
})
const emit = defineEmits<{ keep: []; discard: []; save: [] }>()
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const hintId = useId()
const name = computed(() => trimSpace(props.title))
const text = computed(() => {
  if (props.edit) return t('recipes.editor.leaveEdit.text', { title: name.value })
  return name.value
    ? t('recipes.editor.leave.text', { title: name.value })
    : t('recipes.editor.leave.textUntitled')
})
</script>

<template>
  <BaseDialog
    v-model:open="open"
    :title="edit ? t('recipes.editor.leaveEdit.title') : t('recipes.editor.leave.title')"
  >
    <p class="text">{{ text }}</p>
    <div v-if="edit" class="buttons">
      <BaseButton
        size="lg"
        :class="['save', { 'save--locked': locked }]"
        :aria-disabled="locked || undefined"
        :aria-describedby="locked ? hintId : undefined"
        @click="!locked && emit('save')"
      >
        {{ t('recipes.editor.leaveEdit.save') }}
      </BaseButton>
      <p v-if="locked" :id="hintId" class="hint">{{ t('recipes.editor.end.hintOffline') }}</p>
      <BaseButton variant="secondary" size="lg" class="keep" @click="emit('keep')">
        {{ t('recipes.editor.leaveEdit.keep') }}
      </BaseButton>
      <button type="button" class="discard" @click="emit('discard')">
        {{ t('recipes.editor.leaveEdit.discard') }}
      </button>
    </div>
    <div v-else class="buttons">
      <BaseButton size="lg" class="keep" @click="emit('keep')">
        {{ t('recipes.editor.leave.keep') }}
      </BaseButton>
      <BaseButton variant="secondary" size="lg" class="continue" @click="open = false">
        {{ t('recipes.editor.leave.continue') }}
      </BaseButton>
      <button type="button" class="discard" @click="emit('discard')">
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

/* Offline: kept focusable, but dashed and without the sticker. */
.save.save--locked {
  border-style: dashed;
  border-color: var(--color-text-muted);
  background: transparent;
  color: var(--color-text-muted);
  box-shadow: none;
  cursor: default;
}

.hint {
  margin: calc(-1 * var(--space-1)) 0 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  text-align: center;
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
