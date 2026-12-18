<script setup lang="ts">
import { onMounted, shallowRef } from 'vue'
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
// For now only drafts of recipes never saved: editing a saved recipe comes
// with PR 5 of the recipes editor plan (#285). Such a recipe, and a draft
// that is not here (thrown away, another device), lead to the list.
const props = defineProps<{ id: string }>()

const { t } = useI18n()
const recipes = useRecipesStore()
const replacePage = usePageReplace()
const draft = shallowRef<RecipeDraft | null>(null)

onMounted(async () => {
  await recipes.loadLocal()
  const opened = recipes.get(props.id) ? null : await recipes.startEdit(props.id)
  if (!opened || opened.baseSeq !== null) {
    replacePage({ name: 'recipes' })
    return
  }
  draft.value = opened
})
</script>

<template>
  <AppFrame section="recipes" bottom-bar>
    <RecipeEditor v-if="draft" :key="draft.id" :draft="draft" />
    <BaseLoadingState v-else class="loading" :text="t('recipes.editor.loading')" />
  </AppFrame>
</template>

<style scoped>
.loading {
  padding: var(--space-8) var(--space-4);
}
</style>
