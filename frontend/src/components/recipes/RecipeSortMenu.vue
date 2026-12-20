<script setup lang="ts" generic="T extends string">
import {
  computed,
  effectScope,
  nextTick,
  onScopeDispose,
  ref,
  useId,
  watch,
  type ComponentPublicInstance,
  type EffectScope,
} from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useAnchoredPopover } from '@/composables/useAnchoredPopover'
import { useViewportChange } from '@/composables/useViewportChange'

import type { SortMenuOption } from './sortMenuOption'

// Menu button (WAI-ARIA menu button with menuitemradio): the button shows the
// current choice, the menu lists the options with one line of explanation.
// The menu lives in the top layer next to the button (useAnchoredPopover),
// so a sticky row or a scrolling column does not clip it.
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
const itemElements: (HTMLElement | null)[] = []

const current = computed(
  () => props.options.find((option) => option.value === model.value) ?? props.options[0],
)
// The button and the menu both go by `current`, so they always agree.
const checkedIndex = computed(() => (current.value ? props.options.indexOf(current.value) : 0))

const anchored = useAnchoredPopover(
  computed(() => props.alignTo ?? button.value),
  popover,
  { compact: () => false, vertical: button, align: 'end' },
)

function setItem(element: Element | ComponentPublicInstance | null, index: number) {
  itemElements[index] = element instanceof HTMLElement ? element : null
}

function focusItem(index: number) {
  const count = props.options.length
  if (count === 0) return
  itemElements[(index + count) % count]?.focus()
}

function focusedIndex(): number {
  return itemElements.findIndex((element) => element === document.activeElement)
}

async function openMenu(focus: 'checked' | 'last') {
  open.value = true
  await nextTick()
  focusItem(focus === 'last' ? props.options.length - 1 : checkedIndex.value)
}

function close(returnFocus: boolean) {
  open.value = false
  if (returnFocus) button.value?.focus()
}

function toggle() {
  if (open.value) close(true)
  else void openMenu('checked')
}

function choose(option: SortMenuOption<T>) {
  if (option.value !== model.value) model.value = option.value
  close(true)
}

function onMenuKeydown(event: KeyboardEvent) {
  const index = focusedIndex()
  switch (event.key) {
    case 'ArrowDown':
      focusItem(index + 1)
      break
    case 'ArrowUp':
      focusItem(index - 1)
      break
    case 'Home':
      focusItem(0)
      break
    case 'End':
      focusItem(props.options.length - 1)
      break
    case 'Enter':
    case ' ': {
      const option = props.options[index]
      if (option) choose(option)
      break
    }
    case 'Tab':
      // Not prevented: the focus goes from the button to the next element.
      close(true)
      return
    default:
      return
  }
  event.preventDefault()
}

// Also prevented, so a dialog around the menu does not close with it.
function onEscape(event: KeyboardEvent) {
  if (!open.value) return
  event.preventDefault()
  event.stopPropagation()
  close(true)
}

// A press outside only closes, as on the boards: the click that belongs to
// it is swallowed, so it neither opens a tile nor switches the area. A field
// still takes the focus, because that happens on mousedown, not on click.
// The focus was in the menu; it goes back to the button unless the press put
// it somewhere else (a field, a link). On touch, pointerdown comes when the
// finger lands, mousedown and the focus change only after it lifts: the
// button holds the focus in between, which is not visible (:focus-visible
// does not apply after a press). preventScroll, because the press may start
// a scroll.
function onPointerDown(event: PointerEvent | Event) {
  if (!(event.target instanceof Node) || root.value?.contains(event.target)) return
  close(false)
  swallowClickOfPress()
  setTimeout(() => {
    if (!document.activeElement || document.activeElement === document.body) {
      button.value?.focus({ preventScroll: true })
    }
  })
}

// Swallows the next click on the page until the next press or key, or until
// half a second after the press ended (pointerup, or pointercancel when it
// became a scroll and no click comes). Timed from the end of the press, so a
// long press does not get its click through.
const CLICK_AFTER_PRESS_MS = 500
let stopSwallowing: (() => void) | undefined

function swallowClickOfPress() {
  stopSwallowing?.()
  let timer: ReturnType<typeof setTimeout> | undefined
  const swallow = (event: Event) => {
    event.preventDefault()
    event.stopPropagation()
    stop()
  }
  const pressEnded = () => {
    clearTimeout(timer)
    timer = setTimeout(stop, CLICK_AFTER_PRESS_MS)
  }
  const listeners: [string, EventListener][] = [
    ['click', swallow],
    ['pointerup', pressEnded],
    ['pointercancel', pressEnded],
    ['pointerdown', stop],
    ['keydown', stop],
  ]
  function stop() {
    clearTimeout(timer)
    for (const [type, listener] of listeners) document.removeEventListener(type, listener, true)
    stopSwallowing = undefined
  }
  // Capture on document: before any handler of the target (RouterLink, tile).
  for (const [type, listener] of listeners) document.addEventListener(type, listener, true)
  stopSwallowing = stop
}

// Listeners only while the menu is open; the button stays on the page.
let openScope: EffectScope | undefined
watch(open, (isOpen) => {
  openScope?.stop()
  openScope = undefined
  if (!isOpen) return
  openScope = effectScope(true)
  openScope.run(() => {
    useViewportChange(anchored.update, () => [button.value, props.alignTo, popover.value])
    document.addEventListener('pointerdown', onPointerDown)
    onScopeDispose(() => document.removeEventListener('pointerdown', onPointerDown))
  })
})
onScopeDispose(() => {
  openScope?.stop()
  stopSwallowing?.()
})

// The focused option may go away with the old options; Escape and the arrow
// keys would then no longer reach the menu.
watch(
  () => props.options,
  () => {
    if (open.value) close(true)
  },
)
</script>

<template>
  <div ref="root" class="sort" @keydown.esc="onEscape">
    <button
      ref="button"
      type="button"
      class="toggle press-sticker"
      aria-haspopup="menu"
      :aria-expanded="open"
      :aria-controls="open ? menuId : undefined"
      :aria-label="t('recipes.sort.label', { option: current?.label ?? '' })"
      @click="toggle"
      @keydown.down.prevent="openMenu('checked')"
      @keydown.up.prevent="openMenu('last')"
    >
      <BaseIcon name="arrowDownUp" />
      <span class="short">{{ current?.short }}</span>
      <span class="long">{{ current?.label }}</span>
      <BaseIcon class="chevron" name="chevronDown" :stroke-width="2.75" />
    </button>

    <div
      v-if="open"
      ref="popover"
      :popover="anchored.fallback ? undefined : 'manual'"
      :class="['popover', { 'popover--fixed': anchored.fallback }]"
      :style="anchored.style.value"
    >
      <!-- The menu has its own name; the heading is only what the eye sees. -->
      <span class="heading" aria-hidden="true">{{ t('recipes.sort.heading') }}</span>
      <div
        :id="menuId"
        role="menu"
        :aria-label="t('recipes.sort.menu')"
        class="menu"
        @keydown="onMenuKeydown"
      >
        <div
          v-for="(option, index) in options"
          :key="option.value"
          :ref="(element) => setItem(element, index)"
          role="menuitemradio"
          :aria-checked="option === current"
          tabindex="-1"
          :class="['item', 'press-inset', { 'item--checked': option === current }]"
          @click="choose(option)"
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
