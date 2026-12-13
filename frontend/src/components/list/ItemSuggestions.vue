<script setup lang="ts">
import { computed, onMounted, ref, toRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import ItemSuggestionRow from '@/components/list/ItemSuggestionRow.vue'
import { useAnchoredPopover } from '@/composables/useAnchoredPopover'
import { useStackedPopoverHeight } from '@/composables/useSuggestionsBoundary'
import { useViewportChange } from '@/composables/useViewportChange'
import type { RankedSuggestion } from '@/services/suggestions'
import type { ItemSuggestion } from '@/types/api'

// Autocomplete popover for household item suggestions in the "Markt bunt"
// menu style. Follows the WAI-ARIA combobox listbox pattern; the rows live
// in ItemSuggestionRow. `@mousedown.prevent` on the root keeps focus in the
// text input for clicks on padding, divider and footer too, so the popover
// does not blur and close first.
// With an `anchor` the popover lives in the top layer (Popover API) next to
// that element, so dialogs, sheets and scrolling columns do not clip it.
// Without one the parent positions it in flow (phone quick-add stack) and
// only its height is limited to the space below the list header.
const props = withDefaults(
  defineProps<{
    suggestions: readonly RankedSuggestion[]
    activeIndex: number
    listboxId: string
    optionId: (index: number) => string
    /** Field the popover floats next to (left edge and width); null: parent positions it. */
    anchor?: HTMLElement | null
    /** Element whose top/bottom the popover sits against; defaults to `anchor`. */
    anchorBlock?: HTMLElement | null
    /** Smaller rows and radii, no key-hint footer (context column). */
    compact?: boolean
    /** Hide remembered quantities when the user typed their own quantity. */
    showQuantity?: boolean
    canForget?: (suggestion: ItemSuggestion) => boolean
    forgettingIds?: ReadonlySet<string>
  }>(),
  {
    anchor: null,
    anchorBlock: null,
    compact: false,
    showQuantity: true,
    canForget: () => false,
    forgettingIds: undefined,
  },
)

const emit = defineEmits<{
  select: [suggestion: ItemSuggestion]
  forget: [suggestion: ItemSuggestion]
}>()

const { t } = useI18n()

const root = ref<HTMLElement | null>(null)
const anchored = useAnchoredPopover(toRef(props, 'anchor'), root, {
  compact: () => props.compact,
  vertical: toRef(props, 'anchorBlock'),
})
const stacked = useStackedPopoverHeight(root, () => !props.anchor)

function updatePosition() {
  if (props.anchor) anchored.update()
  else stacked.update()
}

// One rAF-throttled listener set per popover, for whichever mode is active.
// The position does not depend on the content height (below: top edge,
// above: transform, stacked: bottom edge from layout), so results changing
// needs no new measurement.
useViewportChange(updatePosition, () =>
  props.anchor ? [props.anchor, props.anchorBlock] : [stacked.boundary.value],
)
onMounted(updatePosition)

const positionStyle = computed(() => (props.anchor ? anchored.style.value : stacked.style.value))

// On-list entries are sorted to the back; the first one gets a divider.
const firstOnListIndex = computed(() => props.suggestions.findIndex((entry) => entry.onList))
</script>

<template>
  <div
    ref="root"
    :popover="anchor && !anchored.fallback ? 'manual' : undefined"
    :class="[
      'suggestions',
      {
        'suggestions--compact': compact,
        'suggestions--anchored': anchor,
        'suggestions--fixed': anchor && anchored.fallback,
        'suggestions--above': anchor && anchored.placement.value === 'above',
        'suggestions--below': anchor && anchored.placement.value === 'below',
      },
    ]"
    :style="positionStyle"
    @mousedown.prevent
  >
    <ul :id="listboxId" role="listbox" :aria-label="t('list.suggestions.label')" class="listbox">
      <ItemSuggestionRow
        v-for="(entry, index) in suggestions"
        :key="entry.suggestion.id"
        :entry="entry"
        :option-id="optionId(index)"
        :active="index === activeIndex"
        :first-on-list="index === firstOnListIndex"
        :show-quantity="showQuantity"
        :can-forget="canForget(entry.suggestion)"
        :forgetting="forgettingIds?.has(entry.suggestion.id) ?? false"
        @select="emit('select', entry.suggestion)"
        @forget="emit('forget', entry.suggestion)"
      />
    </ul>
    <!-- Keyboard hints only make sense with a keyboard (desktop widths). -->
    <div v-if="!compact" class="keys" aria-hidden="true">
      <span class="key-group key-group--arrows">
        <kbd><BaseIcon name="arrowUp" :size="13" :stroke-width="3" /></kbd>
        <kbd><BaseIcon name="arrowDown" :size="13" :stroke-width="3" /></kbd>
        {{ t('list.suggestions.keys.select') }}
      </span>
      <span class="key-group">
        <kbd>{{ t('list.suggestions.keys.enter') }}</kbd>
        {{ t('list.suggestions.keys.apply') }}
      </span>
      <span class="key-group key-group--esc">
        <kbd>{{ t('list.suggestions.keys.esc') }}</kbd>
        {{ t('list.suggestions.keys.close') }}
      </span>
    </div>
  </div>
</template>

<style scoped>
.suggestions {
  /* Row sizes, read by ItemSuggestionRow. */
  --suggestion-row-height: 48px;
  --suggestion-row-radius: var(--radius-menu-item);
  --suggestion-name-size: 1.0625rem;
  --suggestion-name-line: 1.375rem;
  --suggestion-forget-size: 44px;

  /* The key hints drop out by width of the popover, not of the viewport
     (see `.key-group--esc`). */
  container-type: inline-size;
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  padding: var(--space-1-5);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-menu);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-menu);
}

.suggestions--compact {
  --suggestion-row-height: 44px;
  --suggestion-row-radius: var(--radius-menu-item-compact);
  --suggestion-name-size: 1rem;
  --suggestion-name-line: 1.3125rem;
  --suggestion-forget-size: 40px;

  border-radius: var(--radius-menu-compact);
}

.suggestions--anchored {
  /* Reset the browser's popover styles; top/bottom/left/width/max-height
     come inline from useAnchoredPopover. */
  position: fixed;
  inset: auto;
  margin: 0;
  overflow: visible;
}

/* Without the Popover API: fixed above menus (11), below toasts (20).
   With it the top layer is above everything, toasts included. */
.suggestions--fixed {
  z-index: 15;
}

/* The list scrolls, the footer stays visible. */
.listbox {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-height: 0;
  margin: 0;
  padding: 0;
  overflow-y: auto;
  list-style: none;
}

.keys {
  display: none;
}

@media (min-width: 48rem) {
  .keys {
    flex: none;
    display: flex;
    align-items: center;
    gap: var(--space-1-5) 10px;
    overflow: hidden;
    white-space: nowrap;
    margin: var(--space-1-5) var(--space-1) 2px;
    padding: 10px 10px var(--space-1);
    border-top: 1.5px solid var(--color-divider);
    color: var(--color-text-muted);
    font-size: 0.8125rem;
    line-height: 1.0625rem;
    font-weight: var(--font-weight-semibold);
  }
}

.key-group {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
}

/* One line in every language: when the popover is too narrow, Esc goes
   first, then the arrows; Enter always stays. Thresholds are the popover
   content width (German, the longest label set so far: all three groups
   need 420px, Enter plus arrows 307px) plus a little headroom. Longer
   languages (#143) may need larger values. */
@container (max-width: 26.5rem) {
  .key-group--esc {
    display: none;
  }
}

@container (max-width: 19.5rem) {
  .key-group--arrows {
    display: none;
  }
}

kbd {
  display: inline-flex;
  align-items: center;
  min-height: 21px;
  box-sizing: border-box;
  padding: 2px 7px;
  border-radius: 8px;
  background: var(--color-bg);
  color: var(--color-text-muted);
  font-family: inherit;
  font-size: 0.8125rem;
  line-height: 1.0625rem;
  font-weight: var(--font-weight-heavy);
}
</style>
