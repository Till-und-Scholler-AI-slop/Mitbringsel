<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { trimSpace } from '@/services/recipeContent'

import ChoiceSheet from './ChoiceSheet.vue'
import DialogChoice from './DialogChoice.vue'

// The recipe was deleted elsewhere while this draft was written (plan of
// the editor, #285): save the draft as a new recipe, or throw it away.
// Closing the sheet keeps the draft as it is. Saving is locked offline and
// then says why.
const props = defineProps<{ title: string; locked: boolean }>()
const emit = defineEmits<{ keep: []; discard: [] }>()
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
// Only a recipe with a name gets this far: saving asks for one first.
const text = computed(() => t('recipes.editor.gone.text', { title: trimSpace(props.title) }))
</script>

<template>
  <ChoiceSheet
    v-model:open="open"
    :title="t('recipes.editor.gone.title')"
    :text="text"
    icon="trash"
    tone="tomato"
  >
    <DialogChoice
      primary
      :locked="locked"
      :title="t('recipes.editor.gone.keep')"
      :detail="locked ? t('recipes.editor.end.hintOffline') : t('recipes.editor.gone.keepDetail')"
      @choose="emit('keep')"
    />
    <DialogChoice
      :title="t('recipes.editor.gone.discard')"
      :detail="t('recipes.editor.gone.discardDetail')"
      @choose="emit('discard')"
    />
  </ChoiceSheet>
</template>
