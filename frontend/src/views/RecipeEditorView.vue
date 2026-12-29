<script setup lang="ts">
import { onMounted, ref, shallowRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import AppFrame from '@/components/layout/AppFrame.vue'
import type { FocusArea } from '@/components/recipe-editor/editorLayout'
import RecipeEditor from '@/components/recipe-editor/RecipeEditor.vue'
import { useBackToRecipes } from '@/composables/useBackToRecipes'
import { useLeaveDeletedRecipe } from '@/composables/useLeaveDeletedRecipe'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { usePageReplace } from '@/composables/usePageReplace'
import type { DraftSwap } from '@/composables/useRecipeSave'
import { wasDeletedHere } from '@/services/deletedRecipes'
import type { RecipeDraft } from '@/services/recipeContent'
import { useRecipesStore } from '@/stores/recipes'

// /recipes/:id/edit: opens a draft in the editor, from the store or from
// this device: the draft of a new recipe, or a change to a saved one, which
// starts from the recipe if there is no draft of it yet (startEdit). Such a
// new change starts from the newest version: online the recipe is loaded
// first, as the copy here may be older than the server's (another device);
// offline it starts from the copy. A draft that is here opens as it is.
// Neither here nor loadable (a draft thrown away, gone, offline) leads to
// the recipes (useBackToRecipes). A recipe deleted in this tab has no editor: back or forward to
// it skips it, without asking the server (#374). The ID comes as a prop,
// not from useRoute(), as the page may stay behind a window (App.vue).
const props = defineProps<{ id: string }>()

const { t } = useI18n()
const recipes = useRecipesStore()
const replacePage = usePageReplace()
const leaveDeleted = useLeaveDeletedRecipe()
const toRecipes = useBackToRecipes()
const { online } = useOnlineStatus()
const draft = shallowRef<RecipeDraft | null>(null)
// Remounts the editor for another draft with the same ID (reloaded).
const generation = ref(0)
const swap = ref<DraftSwap | null>(null)
// Where the editor puts the focus the one it replaced had.
const focus = ref<FocusArea | null>(null)

onMounted(async () => {
  if (wasDeletedHere(props.id)) {
    leaveDeleted()
    return
  }
  await recipes.loadLocal()
  if (!recipes.draft(props.id) && (online.value || !recipes.get(props.id))) {
    // Gone (404) removes the copy here, and the editor leads to the recipes.
    await recipes.fetch(props.id).catch(() => null)
  }
  const opened = await recipes.startEdit(props.id)
  if (!opened) {
    toRecipes.go()
    return
  }
  draft.value = opened
})

// The editor goes on with another draft: the reloaded version after a
// conflict or the version saved elsewhere it follows (same ID), or a new
// recipe after `gone` (new ID, which the address takes over without a
// history entry). The new editor puts the focus where `focus` says.
function replace(next: RecipeDraft, how: DraftSwap, at: FocusArea | null) {
  draft.value = next
  swap.value = how
  focus.value = at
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
      :reloaded="swap === 'reloaded' || swap === 'followed'"
      :focus="focus"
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
