<script setup lang="ts">
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import type { RecipeSaver } from '@/composables/useRecipeSave'

import RecipeConflictDialog from './RecipeConflictDialog.vue'
import RecipeGoneDialog from './RecipeGoneDialog.vue'

// The sheets of the editor when saving did not work out (plan of the
// editor, #285): the recipe was saved elsewhere meanwhile (conflict) or
// deleted there (gone). Their ways out live in useRecipeSave; closing
// either sheet keeps the draft as it is. Saving from them is locked offline.
defineProps<{ saver: RecipeSaver; title: string; newPhoto: boolean }>()

const { online } = useOnlineStatus()
</script>

<template>
  <RecipeConflictDialog
    :current="saver.conflict.value"
    :locked="!online"
    :new-photo="newPhoto"
    @keep="saver.overwrite"
    @reload="saver.reload"
    @close="saver.dismiss"
  />
  <RecipeGoneDialog
    :open="saver.gone.value"
    :title="title"
    :locked="!online"
    @update:open="(open) => open || saver.dismiss()"
    @keep="saver.keepAsNew"
    @discard="saver.discard"
  />
</template>
