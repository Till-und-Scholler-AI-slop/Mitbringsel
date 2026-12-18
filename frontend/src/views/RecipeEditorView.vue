<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import AppFrame from '@/components/layout/AppFrame.vue'
import RecipeEditor from '@/components/recipe-editor/RecipeEditor.vue'
import { usePageReplace } from '@/composables/usePageReplace'
import type { RecipeDraft } from '@/services/recipeContent'
import { useRecipesStore } from '@/stores/recipes'

// /recipes/:id/edit: opens the draft of a new recipe in the editor, from
// the store or from this device. The ID comes as a prop, not from
// useRoute(), as the page may stay behind a window (App.vue).
//
// Starting to edit a saved recipe comes with PR 5 of the recipes editor
// plan (#285): such a recipe without a draft leads to the list, as does a
// draft that is not here (thrown away, another device). A draft of a saved
// recipe that exists (e.g. reloaded after a conflict) opens.
const props = defineProps<{ id: string }>()

const { t } = useI18n()
const recipes = useRecipesStore()
const replacePage = usePageReplace()
const draft = shallowRef<RecipeDraft | null>(null)
// Remounts the editor for another draft with the same ID (reloaded).
const generation = ref(0)
const saveAtStart = ref(false)
// Whether the editor replaced another one, which had the focus.
const swapped = ref(false)

onMounted(async () => {
  await recipes.loadLocal()
  const unopened = recipes.get(props.id) && !recipes.draft(props.id)
  const opened = unopened ? null : await recipes.startEdit(props.id)
  if (!opened) {
    replacePage({ name: 'recipes' })
    return
  }
  draft.value = opened
})

// The editor goes on with another draft: the reloaded version after a
// conflict (same ID), or a new recipe after `gone` (new ID, which the
// address takes over without a history entry).
function replace(next: RecipeDraft, save: boolean) {
  draft.value = next
  saveAtStart.value = save
  swapped.value = true
  generation.value++
  if (next.id !== props.id) replacePage({ name: 'recipe-edit', params: { id: next.id } })
}
</script>

<template>
  <AppFrame section="recipes" bottom-bar>
    <RecipeEditor
      v-if="draft"
      :key="`${draft.id}-${generation}`"
      :draft="draft"
      :save-at-start="saveAtStart"
      :take-focus="swapped"
      @replace="replace"
    />
    <BaseLoadingState v-else class="loading" :text="t('recipes.editor.loading')" />
  </AppFrame>
</template>

<style scoped>
.loading {
  padding: var(--space-8) var(--space-4);
}
</style>
