<script setup lang="ts" generic="T extends string">
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useMenuButton } from '@/composables/useMenuButton'

import type { SortMenuOption } from './sortMenuOption'

// Menu button (WAI-ARIA menu button with menuitemradio): the button shows the
// current choice, the menu lists the options with one line of explanation.
// Keys, focus and place of the menu are in useMenuButton.
const props = withDefaults(
  defineProps<{
    /** At least one option; with none the button has no text and the menu no entries. */
    options: readonly SortMenuOption<T>[]
    /**
     * Element whose right edge the menu ends at; defaults to the button. On
     * phones the board ends it at the row's last button (the filter).
     */
    alignTo?: HTMLElement | null
  }>(),
  { alignTo: null },
)

/**
 * The chosen value. One that is not among `options` (an old or broken stored
 * value, or one another area offers) shows the first option on the button
 * and in the menu; the caller (useRecipeArea) must then set the value to the
 * first option, so the list is sorted the way the button says.
 */
const model = defineModel<T>({ required: true })

/** Whether the menu is open; the page dims itself behind it on phones. */
const open = defineModel<boolean>('open', { default: false })

const { t } = useI18n()
const menuId = useId()

const root = ref<HTMLElement | null>(null)
const button = ref<HTMLButtonElement | null>(null)
const popover = ref<HTMLElement | null>(null)

const current = computed(
  () => props.options.find((option) => option.value === model.value) ?? props.options[0],
)
// The button and the menu both go by `current`, so they always agree.
const checkedIndex = computed(() => (current.value ? props.options.indexOf(current.value) : 0))

const menu = useMenuButton({
  root,
  button,
  popover,
  open,
  count: () => props.options.length,
  initial: () => checkedIndex.value,
  alignTo: () => props.alignTo,
  choose(index) {
    const option = props.options[index]
    if (option && option.value !== model.value) model.value = option.value
  },
})

// The focused option may go away with the old options; Escape and the arrow
// keys would then no longer reach the menu.
watch(
  () => props.options,
  () => {
    if (open.value) menu.close(true)
  },
)
</script>

<template>
  <div ref="root" class="sort" @keydown.esc="menu.onEscape">
    <button
      ref="button"
      type="button"
      class="toggle press-sticker"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="open ? menuId : undefined"
      :aria-label="t('recipes.sort.label', { option: current?.label ?? '' })"
      @click="menu.toggle"
      @keydown.down.prevent="menu.openMenu('initial')"
      @keydown.up.prevent="menu.openMenu('last')"
    >
      <BaseIcon name="arrowDownUp" />
      <span class="short">{{ current?.short }}</span>
      <span class="long">{{ current?.label }}</span>
      <BaseIcon class="chevron" name="chevronDown" :stroke-width="2.75" />
    </button>

    <div
      v-if="open"
      ref="popover"
      :popover="menu.fallback ? undefined : 'manual'"
      :class="['popover', { 'popover--fixed': menu.fallback }]"
      :style="menu.style.value"
    >
      <!-- The menu has its own name; the heading is only what the eye sees. -->
      <span class="heading" aria-hidden="true">{{ t('recipes.sort.heading') }}</span>
      <div
        :id="menuId"
        role="menu"
        :aria-label="t('recipes.sort.menu')"
        class="menu"
        @keydown="menu.onMenuKeydown"
      >
        <div
          v-for="(option, index) in options"
          :key="option.value"
          :ref="(element) => menu.setItem(element, index)"
          role="menuitemradio"
          :aria-checked="option === current"
          tabindex="-1"
          :class="['item', 'press-inset', { 'item--checked': option === current }]"
          @click="menu.choose(index)"
        >
          <span class="dot" aria-hidden="true">
            <BaseIcon v-if="option === current" name="check" :size="13" :stroke-width="3.5" />
          </span>
          <span class="text">
            <span class="label">{{ option.label }}</span>
            <span class="description">{{ option.description }}</span>
          </span>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped>
.toggle {
  display: flex;
  align-items: center;
  gap: 7px;
  min-height: 3.375rem;
  padding: 0 var(--space-4) 0 13px;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-sticker);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
  white-space: nowrap;
}

.toggle svg {
  flex: none;
}

.long,
.chevron {
  display: none;
}

@media (min-width: 48rem) {
  .toggle {
    gap: var(--space-2);
    padding-left: 14px;
    font-size: var(--font-size-md);
  }

  .short {
    display: none;
  }

  .long,
  .chevron {
    display: inline;
  }
}

.popover {
  /* Reset the browser's popover styles; top, left and max-height come
     inline from useAnchoredPopover. */
  position: fixed;
  inset: auto;
  margin: 0;
  width: 16.75rem;
  /* 8px from both window edges, also at 200 % font size. */
  max-width: calc(100vw - 2 * var(--space-2));
  display: flex;
  flex-direction: column;
  gap: 2px;
  padding: var(--space-2);
  overflow-y: auto;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-menu);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-menu);
}

@media (min-width: 48rem) {
  .popover {
    width: 18.75rem;
  }
}

/* Without the Popover API: fixed above menus (11), below toasts (20), as
   ItemSuggestions. */
.popover--fixed {
  z-index: 15;
}

.heading {
  padding: var(--space-1) 10px var(--space-1-5);
  color: var(--color-text-muted);
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: var(--font-weight-black);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.menu {
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.item {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  min-height: var(--space-14);
  padding: var(--space-2) var(--space-3);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.item:hover,
.item--checked {
  background: var(--color-bg);
}

.dot {
  flex: none;
  display: grid;
  place-items: center;
  width: 1.375rem;
  height: 1.375rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  color: var(--color-selected-text);
}

.item--checked .dot {
  background: var(--color-selected-bg);
}

.text {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.label {
  font-size: var(--font-size-md);
  line-height: 1.25rem;
  font-weight: var(--font-weight-heavy);
  overflow-wrap: anywhere;
}

.description {
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  line-height: 1.0625rem;
  font-weight: var(--font-weight-semibold);
  overflow-wrap: anywhere;
}
</style>
