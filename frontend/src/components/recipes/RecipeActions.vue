<script setup lang="ts">
import { nextTick, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import RecipeMoreMenu from '@/components/recipes/RecipeMoreMenu.vue'

// What one can do with an own recipe on its page: "Bearbeiten" and "⋯".
// It stands where it is used, as round buttons (the top of the page on the
// phone), or with its word in `place` (below the title on the desktop). It
// moves there instead of standing in both, so that it is read where it is
// seen, and an open menu and the focus stay when the window changes.
const props = defineProps<{
  recipeId: string
  place: HTMLElement | null
}>()
defineEmits<{ delete: [] }>()

const { t } = useI18n()
const root = ref<HTMLElement | null>(null)
const menu = ref<InstanceType<typeof RecipeMoreMenu> | null>(null)

// An element that moves in the document loses the focus and leaves the top
// layer. The watcher runs before the move, the rest after it: the menu
// first, as a hidden entry takes no focus. It closes when "⋯" is out of
// sight now and has the focus on "⋯" then.
watch(
  () => props.place,
  async () => {
    const focused = document.activeElement
    await nextTick()
    menu.value?.moved()
    const lost = document.activeElement === document.body
    if (lost && focused instanceof HTMLElement && root.value?.contains(focused)) {
      focused.focus({ preventScroll: true })
    }
  },
)
</script>

<template>
  <Teleport :to="place" :disabled="!place">
    <div ref="root" :class="['actions', { 'actions--page': place }]">
      <RouterLink
        class="edit press-sticker"
        :to="{ name: 'recipe-edit', params: { id: recipeId } }"
        :aria-label="place ? undefined : t('recipes.read.edit')"
      >
        <BaseIcon name="pencil" :size="20" />
        <span v-if="place">{{ t('recipes.read.edit') }}</span>
      </RouterLink>
      <RecipeMoreMenu ref="menu" :on-page="place !== null" @delete="$emit('delete')" />
    </div>
  </Teleport>
</template>

<style scoped>
.actions {
  display: flex;
  gap: var(--space-2);
}

/* White with an ink edge in both themes, as it also stands on the picture
   (like the way back in RecipeTopBar). */
.edit {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size-button-sm);
  height: var(--size-button-sm);
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-white);
  color: var(--color-on-accent);
  box-shadow: var(--shadow-sticker);
}

.actions--page {
  flex-wrap: wrap;
  gap: var(--space-3);
  padding: 0 var(--space-1);
}

.actions--page .edit {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: auto;
  height: auto;
  min-height: var(--size-button-lg);
  padding: 0 var(--space-5) 0 var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: var(--font-size-button-lg);
  font-weight: var(--font-weight-black);
  text-decoration: none;
}
</style>
