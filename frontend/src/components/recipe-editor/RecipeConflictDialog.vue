<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { savedAt, startOfDay } from '@/services/relativeTime'
import type { Recipe } from '@/types/api'

import ChoiceSheet from './ChoiceSheet.vue'
import DialogChoice from './DialogChoice.vue'

const DAY_MS = 24 * 60 * 60 * 1000

// The recipe was saved elsewhere while this draft was written (design
// "rezepte-zustand2-konflikt-a"): save this version over that one, or throw
// the draft away and go on from the other version. Closing the sheet keeps
// the draft as it is. Saving over it is locked offline.
const props = defineProps<{ current: Recipe | null; locked: boolean }>()
const emit = defineEmits<{ keep: []; reload: []; close: [] }>()

const { t, locale } = useI18n()
const open = computed({
  get: () => props.current !== null,
  set: (value: boolean) => {
    if (!value) emit('close')
  },
})

const at = computed(() => new Date(props.current?.updatedAt ?? 0))
// "Heute um 18:42", "Gestern um 18:42", "Am 3. Dez. um 18:42".
const when = computed(() => {
  const format = (options: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale.value, options).format(at.value)
  const time = format({ hour: '2-digit', minute: '2-digit' })
  const days = Math.round((startOfDay(new Date()) - startOfDay(at.value)) / DAY_MS)
  if (days === 0) return t('recipes.editor.conflict.today', { time })
  if (days === 1) return t('recipes.editor.conflict.yesterday', { time })
  return t('recipes.editor.conflict.earlier', {
    date: format({ day: 'numeric', month: 'short' }),
    time,
  })
})
const version = computed(() => savedAt(at.value, new Date(), locale.value))
</script>

<template>
  <ChoiceSheet
    v-model:open="open"
    :title="t('recipes.editor.conflict.title')"
    :text="t('recipes.editor.conflict.text', { when })"
    icon="sync"
    tone="sun"
  >
    <DialogChoice
      primary
      :locked="locked"
      :title="t('recipes.editor.conflict.keep')"
      :detail="t('recipes.editor.conflict.keepDetail', { when: version })"
      @choose="emit('keep')"
    />
    <DialogChoice
      :title="t('recipes.editor.conflict.reload')"
      :detail="t('recipes.editor.conflict.reloadDetail')"
      @choose="emit('reload')"
    />
  </ChoiceSheet>
</template>
