<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import ConfirmDialog from '@/components/settings/ConfirmDialog.vue'
import { useErrorText } from '@/composables/useErrorMessage'
import { apiErrorCode } from '@/services/api/client'
import { useGroupsStore } from '@/stores/groups'
import { useRecipesStore } from '@/stores/recipes'
import { useToastsStore } from '@/stores/toasts'
import type { Recipe } from '@/types/api'

// Deleting an own recipe (design "rezepte-zustand2-loeschen-a", without the
// sentence on copies, which comes with #411): who loses it, also those who
// saved it, and that it cannot be undone. Online only. Once it is deleted
// the toast says so and `deleted` lets the page move on.
const props = defineProps<{ recipe: Recipe }>()
const emit = defineEmits<{ deleted: [] }>()
const open = defineModel<boolean>('open', { required: true })

const { t, locale } = useI18n()
const recipes = useRecipesStore()
const groups = useGroupsStore()
const toasts = useToastsStore()
const errorText = useErrorText()
const busy = ref(false)
const error = ref<string | null>(null)

// The households are named; the page may be the first one after a reload.
onMounted(() => {
  if (groups.status === 'idle') void groups.load()
})

watch(open, (value) => {
  if (value) error.value = null
})

const message = computed(() => {
  const names = groups.groups.map((g) => g.name)
  if (props.recipe.visibility === 'private' || names.length === 0) {
    return t('recipes.delete.final')
  }
  const joined = new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names)
  return t('recipes.delete.households', { names: joined })
})

async function confirm() {
  if (busy.value) return
  busy.value = true
  error.value = null
  const { id, title } = props.recipe
  try {
    await recipes.remove(id)
  } catch (err) {
    error.value = errorText(apiErrorCode(err))
    return
  } finally {
    busy.value = false
  }
  open.value = false
  toasts.show({
    kind: 'success',
    icon: 'trash',
    text: t('recipes.delete.done'),
    detail: t('recipes.delete.doneDetail', { title }),
  })
  emit('deleted')
}
</script>

<template>
  <ConfirmDialog
    v-model:open="open"
    :title="t('recipes.delete.title', { title: recipe.title })"
    :message="message"
    :confirm-label="t('recipes.delete.confirm')"
    :cancel-label="t('recipes.delete.keep')"
    :loading="busy"
    :error="error"
    require-online
    @confirm="confirm"
  />
</template>
