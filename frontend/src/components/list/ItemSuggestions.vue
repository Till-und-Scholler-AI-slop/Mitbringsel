<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import ItemSuggestionRow from '@/components/list/ItemSuggestionRow.vue'
import type { RankedSuggestion } from '@/services/suggestions'
import type { ItemSuggestion } from '@/types/api'

// Autocomplete popover for household item suggestions in the "Markt bunt"
// menu style. Follows the WAI-ARIA combobox listbox pattern; the rows live
// in ItemSuggestionRow. `@mousedown.prevent` on the root keeps focus in the
// text input for clicks on padding, divider and footer too, so the popover
// does not blur and close first.
const props = withDefaults(
  defineProps<{
    suggestions: readonly RankedSuggestion[]
    activeIndex: number
    listboxId: string
    optionId: (index: number) => string
    placement?: 'above' | 'below'
    /** When false, the parent controls positioning (e.g. phone overlay stack). */
    floating?: boolean
    /** Smaller rows and radii, no key-hint footer (context column). */
    compact?: boolean
    /** Hide remembered quantities when the user typed their own quantity. */
    showQuantity?: boolean
    canForget?: (suggestion: ItemSuggestion) => boolean
    forgettingIds?: ReadonlySet<string>
  }>(),
  {
    placement: 'below',
    floating: true,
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

// On-list entries are sorted to the back; the first one gets a divider.
const firstOnListIndex = computed(() => props.suggestions.findIndex((entry) => entry.onList))
</script>

<template>
  <div
    :class="[
      'suggestions',
      {
        'suggestions--compact': compact,
        'suggestions--floating': floating,
        'suggestions--above': floating && placement === 'above',
        'suggestions--below': floating && placement === 'below',
      },
    ]"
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
      <span class="key-group">
        <kbd><BaseIcon name="arrowUp" :size="13" :stroke-width="3" /></kbd>
        <kbd><BaseIcon name="arrowDown" :size="13" :stroke-width="3" /></kbd>
        {{ t('list.suggestions.keys.select') }}
      </span>
      <span class="key-group">
        <kbd>{{ t('list.suggestions.keys.enter') }}</kbd>
        {{ t('list.suggestions.keys.apply') }}
      </span>
      <span class="key-group">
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

  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  max-height: min(18rem, 40dvh);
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

.suggestions--floating {
  position: absolute;
  left: 0;
  right: 0;
  z-index: 10;
}

.suggestions--below {
  top: calc(100% + var(--space-2));
}

.suggestions--above {
  bottom: calc(100% + var(--space-2));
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
  .suggestions {
    max-height: min(26rem, 60dvh);
  }

  .keys {
    flex: none;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-1-5) 10px;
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
