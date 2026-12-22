<script setup lang="ts">
import { nextTick, onScopeDispose, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import AddToListSheet from '@/components/add-to-list/AddToListSheet.vue'
import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import type { AddedResult } from '@/composables/useAddToList'
import { useFocusThroughMove } from '@/composables/useFocusThroughMove'
import { useToastsStore } from '@/stores/toasts'
import type { Recipe } from '@/types/api'

// "Auf die Liste" on the page of a recipe (#460, boards
// "rezepte-liste2-z-weg-*" and "-danach-hell"): the button, the sheet it
// opens and the message afterwards. On the phone the button is a bar at the
// bottom of the screen, on the desktop the first action in `place`; it moves
// there like RecipeActions.
//
// The page keeps this component also without a recipe: the sheet stays when
// the recipe is deleted while it is open, and it knows when it was closed
// last (it refuses to open again at once).
const props = defineProps<{
  recipeId: string
  /** null: there is nothing to put on a list, or not any more. */
  recipe: Recipe | null
  place: HTMLElement | null
}>()

/** The servings chosen on the page. Adding takes over those of the sheet. */
const servings = defineModel<number>('servings', { required: true })

const { t } = useI18n()
const router = useRouter()
const toasts = useToastsStore()

const root = useTemplateRef<HTMLElement>('root')
const sheet = useTemplateRef<InstanceType<typeof AddToListSheet>>('sheet')
const open = ref(false)

// The last one there was, for the sheet.
const held = shallowRef(props.recipe)
watch(
  () => props.recipe,
  (recipe) => {
    if (recipe) held.value = recipe
  },
)

// The page may stay for another recipe (the browser's back).
watch(
  () => props.recipeId,
  () => {
    open.value = false
  },
)

// No page is left while the ingredients are being stored: they would be on
// the list, but nobody would say so.
onScopeDispose(router.beforeEach(() => sheet.value?.stored()))

useFocusThroughMove(root, () => props.place)

function openSheet(event: MouseEvent) {
  // Safari does not focus a button on a click, and the sheet gives the focus
  // back to what had it.
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus()
  open.value = true
}

let added: AddedResult | null = null

function onAdded(result: AddedResult & { servings: number }) {
  servings.value = result.servings
  added = result
}

// The message comes once the sheet is gone, so it stands above the bar and
// not in the sheet.
watch(open, async (isOpen) => {
  if (isOpen || !added) return
  const { target, count, raised } = added
  added = null
  await nextTick()
  const { group, list } = target
  const details = [group.name]
  if (raised > 0) details.push(t('recipes.addToList.added.raised', { count: raised }, raised))
  toasts.show({
    kind: 'success',
    text: t('recipes.addToList.added.text', { count, name: list.name }, count),
    detail: details.join(' · '),
    actionLabel: t('recipes.addToList.added.open'),
    onEnd: (reason) => {
      if (reason !== 'action') return
      void router.push({ name: 'list', params: { groupId: group.id, listId: list.id } })
    },
  })
})
</script>

<template>
  <Teleport :to="place" :disabled="!place">
    <div v-if="recipe" ref="root" :class="place ? 'add-to-list' : 'bar'">
      <BaseButton class="button" size="lg" aria-haspopup="dialog" @click="openSheet">
        <BaseIcon name="listPlus" :size="20" :stroke-width="2.75" />
        {{ t('recipes.addToList.title') }}
      </BaseButton>
    </div>
  </Teleport>
  <!-- Outside of what moves: a dialog that moves in the document closes. -->
  <AddToListSheet
    v-if="held"
    ref="sheet"
    v-model:open="open"
    :recipe="held"
    :servings="servings"
    @added="onAdded"
  />
</template>

<style scoped>
/* Phone: at the bottom of the screen over the page that scrolls past below
   it, like the quick-add bar of a list. It is part of the page, so at its end
   nothing is hidden behind it, however high it is. AppToasts keeps clear of it
   (--size-quick-add-bar, AppFrame bottomBar). */
.bar {
  position: sticky;
  bottom: 0;
  z-index: 1;
  padding: 10px var(--space-3) calc(16px + env(safe-area-inset-bottom));
  background: var(--color-bg);
}

.bar .button {
  width: 100%;
  min-height: 3.625rem;
  font-size: var(--font-size-lg);
}

.add-to-list {
  max-width: 100%;
}

/* As the other buttons of the row (RecipeSaveButton). */
.add-to-list .button {
  max-width: 100%;
  padding: 0 var(--space-5) 0 var(--space-4);
}
</style>
