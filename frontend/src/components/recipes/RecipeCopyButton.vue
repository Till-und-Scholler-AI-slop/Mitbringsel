<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import RecipeMoreMenu from '@/components/recipes/RecipeMoreMenu.vue'
import { useRecipesStore } from '@/stores/recipes'
import type { Recipe } from '@/types/api'

// "Kopieren und anpassen" on the page of someone else's recipe (#411): starts
// a copy, with the servings as saved and not as chosen on the page, and opens
// it in the editor. Works offline; only saving it needs the connection.
// On the phone it is the entry of "⋯" at the top (board
// "rezepte-ansicht-d-gescrollt-menue-hell"), on the desktop a button with
// its word in `place`, beside "Merken" (board "-desktop-hell").
const props = defineProps<{ recipe: Recipe; place: HTMLElement | null }>()

const { t } = useI18n()
const router = useRouter()
const recipes = useRecipesStore()
const root = ref<HTMLElement | null>(null)

// A second tap while the editor opens must not start another copy.
let opening = false

async function copy() {
  if (opening) return
  opening = true
  try {
    const { id } = recipes.startCopy(props.recipe)
    await router.push({ name: 'recipe-edit', params: { id } })
  } finally {
    opening = false
  }
}

// When the window's width changes, "⋯" and the button replace each other:
// the focus goes from one to the other (an open menu closes).
watch(
  () => props.place,
  async () => {
    if (!root.value?.contains(document.activeElement)) return
    await nextTick()
    root.value?.querySelector('button')?.focus({ preventScroll: true })
  },
)
</script>

<template>
  <Teleport :to="place" :disabled="!place">
    <div ref="root" class="copy">
      <BaseButton v-if="place" class="button" variant="secondary" size="lg" @click="copy">
        <BaseIcon name="copy" :size="20" />
        {{ t('recipes.read.copy') }}
      </BaseButton>
      <RecipeMoreMenu v-else entry="copy" @choose="copy" />
    </div>
  </Teleport>
</template>

<style scoped>
.copy {
  max-width: 100%;
}

/* As the other buttons of the row (RecipeSaveButton). */
.copy .button {
  max-width: 100%;
  padding: 0 var(--space-5) 0 var(--space-4);
}

.button svg {
  flex: none;
}
</style>
