<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import AppFrame from '@/components/layout/AppFrame.vue'
import RecipeEditor from '@/components/recipe-editor/RecipeEditor.vue'
import { usePageReplace } from '@/composables/usePageReplace'
import type { DraftSwap } from '@/composables/useRecipeSave'
import type { RecipeDraft } from '@/services/recipeContent'
import { useRecipesStore } from '@/stores/recipes'

// /recipes/:id/edit: opens a draft in the editor, from the store or from
// this device: the draft of a new recipe, or a change to a saved one, which
// starts from the recipe if there is no draft of it yet (startEdit). A
// recipe not on this device is loaded first. Neither here nor loadable (a
// draft thrown away, gone, offline) leads to the list. The ID comes as a
// prop, not from useRoute(), as the page may stay behind a window (App.vue).
const props = defineProps<{ id: string }>()

const { t } = useI18n()
const recipes = useRecipesStore()
const replacePage = usePageReplace()
const draft = shallowRef<RecipeDraft | null>(null)
// Remounts the editor for another draft with the same ID (reloaded).
const generation = ref(0)
const swap = ref<DraftSwap | null>(null)
// Whether the editor replaced another one, which had the focus.
const swapped = ref(false)

onMounted(async () => {
  await recipes.loadLocal()
  if (!recipes.get(props.id) && !recipes.draft(props.id)) {
    // E.g. a link on another device; offline it stays unknown.
    await recipes.fetch(props.id).catch(() => null)
  }
  const opened = await recipes.startEdit(props.id)
  if (!opened) {
    replacePage({ name: 'recipes' })
    return
  }
  draft.value = opened
})

// The editor goes on with another draft: the reloaded version after a
// conflict (same ID), or a new recipe after `gone` (new ID, which the
// address takes over without a history entry).
function replace(next: RecipeDraft, how: DraftSwap) {
  draft.value = next
  swap.value = how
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
      :save-at-start="swap === 'saveAsNew'"
      :reloaded="swap === 'reloaded'"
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
