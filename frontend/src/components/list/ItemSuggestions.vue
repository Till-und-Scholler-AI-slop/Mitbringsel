<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useQuantityText } from '@/composables/useQuantityText'
import type { RankedSuggestion } from '@/services/suggestions'
import type { ItemSuggestion } from '@/types/api'

// Autocomplete popover for household item suggestions in the "Markt bunt"
// menu style. Follows the WAI-ARIA combobox listbox pattern:
// - Each row places the forget button as a sibling next to `role="option"`
//   (never nested inside it) so screen readers announce valid options.
// - `@mousedown.prevent` keeps focus in the text input so clicking an option
//   or forgetting an entry does not blur and close the popover first.
withDefaults(
  defineProps<{
    suggestions: readonly RankedSuggestion[]
    activeIndex: number
    listboxId: string
    optionId: (index: number) => string
    placement?: 'above' | 'below'
    /** When false, the parent controls positioning (e.g. phone overlay stack). */
    floating?: boolean
    /** Hide remembered quantities when the user typed their own quantity. */
    showQuantity?: boolean
    canForget?: (suggestion: ItemSuggestion) => boolean
    forgettingIds?: ReadonlySet<string>
  }>(),
  {
    placement: 'below',
    floating: true,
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
const formatQuantity = useQuantityText()
</script>

<template>
  <ul
    :id="listboxId"
    role="listbox"
    :aria-label="t('list.suggestions.label')"
    :class="[
      'suggestions',
      {
        'suggestions--floating': floating,
        'suggestions--above': floating && placement === 'above',
        'suggestions--below': floating && placement === 'below',
      },
    ]"
  >
    <li
      v-for="(entry, index) in suggestions"
      :key="entry.suggestion.id"
      role="presentation"
      :class="['row', { 'row--active': index === activeIndex, 'row--on-list': entry.onList }]"
    >
      <div
        :id="optionId(index)"
        role="option"
        :aria-selected="index === activeIndex"
        class="option"
        @mousedown.prevent
        @click="emit('select', entry.suggestion)"
      >
        <span class="main">
          <span class="name">{{ entry.suggestion.name }}</span>
          <span v-if="entry.onList" class="on-list">{{ t('list.suggestions.onList') }}</span>
        </span>
        <span v-if="showQuantity && formatQuantity(entry.suggestion)" class="qty">
          {{ formatQuantity(entry.suggestion) }}
        </span>
      </div>
      <button
        v-if="canForget(entry.suggestion)"
        type="button"
        class="forget press-inset"
        tabindex="-1"
        aria-hidden="true"
        :disabled="forgettingIds?.has(entry.suggestion.id)"
        :aria-label="t('list.suggestions.forget', { name: entry.suggestion.name })"
        :title="t('list.suggestions.forgetTitle')"
        @mousedown.prevent
        @click.stop="emit('forget', entry.suggestion)"
      >
        <BaseIcon name="close" :size="16" :stroke-width="2.75" />
      </button>
    </li>
  </ul>
</template>

<style scoped>
.suggestions {
  box-sizing: border-box;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  max-height: min(18rem, 40dvh);
  margin: 0;
  padding: var(--space-1-5);
  overflow-y: auto;
  list-style: none;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-menu);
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

.row {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  border-radius: var(--radius-md);
}

.row--active {
  background: var(--color-row-selected-bg);
  box-shadow: inset 0 0 0 var(--border-width-sm) var(--color-primary);
}

@media (hover: hover) {
  .row:hover {
    background: var(--color-bg);
  }

  .row--active:hover {
    background: var(--color-row-selected-bg);
  }
}

.option {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: var(--size-touch);
  padding: var(--space-1-5) var(--space-3);
  border-radius: var(--radius-md);
  cursor: pointer;
}

.main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
}

.name {
  min-width: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
  line-height: 1.25;
  overflow-wrap: anywhere;
}

.row--on-list .name {
  color: var(--color-text-muted);
}

.on-list {
  flex: none;
  padding: 2px var(--space-2);
  border-radius: var(--radius-full);
  background: var(--color-muted-bg);
  color: var(--color-done-text);
  font-size: 0.75rem;
  font-weight: var(--font-weight-bold);
  line-height: 1.2;
  white-space: nowrap;
}

.qty {
  flex: none;
  padding: 2px 10px;
  border: var(--border-width-sm) solid var(--color-qty-border);
  border-radius: var(--radius-full);
  background: var(--color-qty-bg);
  color: var(--color-qty-text);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.forget {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size-button-sm);
  height: var(--size-button-sm);
  margin-right: var(--space-1);
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
}

.forget:disabled {
  opacity: 0.4;
  cursor: default;
}

@media (hover: hover) {
  .forget:not(:disabled):hover {
    background: var(--color-danger-surface-hover);
    color: var(--color-danger-text);
  }
}
</style>
