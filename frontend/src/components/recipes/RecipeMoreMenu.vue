<script setup lang="ts">
import { ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useMenuButton } from '@/composables/useMenuButton'

// "⋯" on the recipe view (board "rezepte-ansicht-d-gescrollt-menue-hell"):
// what one rarely does with a recipe. One entry for now: "Rezept löschen" of
// an own recipe, "Kopieren und anpassen" of someone else's.
const props = defineProps<{
  entry: 'delete' | 'copy'
  /**
   * The button stands on the page beside a button with a word, not round on
   * the picture: in the colors of the page and larger, and the menu starts
   * at its left edge, away from the sidebar.
   */
  onPage?: boolean
}>()
const emit = defineEmits<{ choose: [] }>()

const { t } = useI18n()
const menuId = useId()

const root = ref<HTMLElement | null>(null)
const button = ref<HTMLButtonElement | null>(null)
const popover = ref<HTMLElement | null>(null)
const open = ref(false)

const menu = useMenuButton({
  root,
  button,
  popover,
  open,
  count: () => 1,
  choose: () => emit('choose'),
  align: () => (props.onPage ? 'start' : 'end'),
})

defineExpose({
  /** After the button moved in the document: an open menu stays open if one sees the button. */
  moved: menu.moved,
})
</script>

<template>
  <div ref="root" @keydown.esc="menu.onEscape">
    <button
      ref="button"
      type="button"
      :class="['toggle', 'press-sticker', { 'toggle--page': onPage }]"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="open ? menuId : undefined"
      :aria-label="t('recipes.read.more')"
      @click="menu.toggle"
      @keydown.down.prevent="menu.openMenu('initial')"
      @keydown.up.prevent="menu.openMenu('last')"
    >
      <BaseIcon name="ellipsis" :size="22" />
    </button>

    <div
      v-if="open"
      ref="popover"
      :popover="menu.fallback ? undefined : 'manual'"
      :class="['popover', { 'popover--fixed': menu.fallback }]"
      :style="menu.style.value"
    >
      <div
        :id="menuId"
        role="menu"
        :aria-label="t('recipes.read.more')"
        @keydown="menu.onMenuKeydown"
      >
        <div
          :ref="(element) => menu.setItem(element, 0)"
          role="menuitem"
          tabindex="-1"
          :class="['item', 'press-inset', { 'item--danger': entry === 'delete' }]"
          @click="menu.choose(0)"
        >
          <BaseIcon :name="entry === 'delete' ? 'trash' : 'copy'" :size="20" />
          <span class="text">
            <span class="label">{{ t(`recipes.read.${entry}`) }}</span>
            <span v-if="entry === 'copy'" class="detail">{{ t('recipes.read.copyDetail') }}</span>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
/* White with an ink edge in both themes, like the other round buttons of
   the page (RecipeTopBar): it also stands on the picture. */
.toggle {
  display: grid;
  place-items: center;
  width: var(--size-button-sm);
  height: var(--size-button-sm);
  box-sizing: border-box;
  padding: 0;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-white);
  color: var(--color-on-accent);
  box-shadow: var(--shadow-sticker);
}

.toggle--page {
  width: var(--size-button-lg);
  height: var(--size-button-lg);
  border: var(--border-width-md) solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text);
}

.popover {
  /* Reset the browser's popover styles; top, left and max-height come
     inline from useMenuButton. */
  position: fixed;
  inset: auto;
  margin: 0;
  /* The note under "Kopieren und anpassen" fits on one line. */
  width: 20.5rem;
  /* 8px from both window edges, also at 200 % font size. */
  max-width: calc(100vw - 2 * var(--space-2));
  box-sizing: border-box;
  padding: var(--space-2);
  overflow-y: auto;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-menu);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-menu);
}

/* Without the Popover API: fixed above menus (11), below toasts (20), as
   RecipeSortMenu. */
.popover--fixed {
  z-index: 15;
}

.item {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: 3.25rem;
  box-sizing: border-box;
  padding: var(--space-1) var(--space-3);
  border-radius: var(--radius-menu-item);
  font-weight: var(--font-weight-heavy);
  cursor: pointer;
}

.item:hover {
  background: var(--color-bg);
}

.item--danger {
  color: var(--color-danger);
}

.item--danger:hover {
  background: var(--color-danger-surface);
}

.item svg {
  flex: none;
}

.text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
  overflow-wrap: anywhere;
  hyphens: auto;
}

.detail {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.0625rem;
  font-weight: var(--font-weight-bold);
}
</style>
