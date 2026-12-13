<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useQuantityText } from '@/composables/useQuantityText'
import { splitHighlight, type RankedSuggestion } from '@/services/suggestions'

// One row of the suggestions popover. The forget button is a sibling of
// `role="option"` (never nested inside it) so screen readers announce a
// valid option. `@mousedown.prevent` keeps focus in the text input.
const props = defineProps<{
  entry: RankedSuggestion
  optionId: string
  active: boolean
  /** The first row already on the list gets a divider above it. */
  firstOnList: boolean
  showQuantity: boolean
  canForget: boolean
  forgetting: boolean
}>()

const emit = defineEmits<{
  select: []
  forget: []
}>()

const { t } = useI18n()
const formatQuantity = useQuantityText()

const name = computed(() => props.entry.suggestion.name)
// Rendered as text plus <b>, never v-html: names are user input.
const highlight = computed(() => splitHighlight(name.value, props.entry.match))
const quantityText = computed(() =>
  props.showQuantity ? formatQuantity(props.entry.suggestion) : '',
)
</script>

<template>
  <li
    role="presentation"
    :class="[
      'row',
      {
        'row--active': active,
        'row--on-list': entry.onList,
        'row--first-on-list': firstOnList,
        'row--no-forget': !canForget,
      },
    ]"
  >
    <div
      :id="optionId"
      role="option"
      :aria-selected="active"
      class="option"
      @mousedown.prevent
      @click="emit('select')"
    >
      <span class="main">
        <span :class="['name', { 'name--plain': !highlight }]"
          ><template v-if="highlight"
            >{{ highlight.before }}<b>{{ highlight.hit }}</b
            >{{ highlight.after }}</template
          ><template v-else>{{ name }}</template></span
        >
        <span v-if="entry.onList" class="on-list">
          <BaseIcon name="check" :size="12" :stroke-width="3.5" />
          {{ t('list.suggestions.onList') }}
        </span>
      </span>
      <span v-if="quantityText" class="qty">{{ quantityText }}</span>
    </div>
    <button
      v-if="canForget"
      type="button"
      class="forget"
      tabindex="-1"
      aria-hidden="true"
      :disabled="forgetting"
      :aria-label="t('list.suggestions.forget', { name })"
      :title="t('list.suggestions.forgetTitle')"
      @mousedown.prevent
      @click.stop="emit('forget')"
    >
      <span class="forget-circle">
        <BaseIcon name="close" :size="16" :stroke-width="2.75" />
      </span>
    </button>
  </li>
</template>

<style scoped>
/* Sizes come from CSS variables on the popover root (regular / compact). */
.row {
  position: relative;
  display: flex;
  align-items: center;
  gap: 10px;
  /* An explicit min-height disables the automatic flex minimum, so without
     this rows would shrink below their content when the listbox scrolls. */
  flex-shrink: 0;
  min-height: var(--suggestion-row-height, 48px);
  box-sizing: border-box;
  padding-right: 2px;
  border-radius: var(--suggestion-row-radius, var(--radius-menu-item));
}

.row--no-forget {
  padding-right: 14px;
}

/* Divider before the first row already on the list, drawn by the row
   itself so the listbox only contains options. Spacing as in the design:
   2px list gap + 4px + 1.5px line + 4px + 2px. */
.row--first-on-list {
  margin-top: calc(2 * var(--space-1) + 1.5px + 2px);
}

.row--first-on-list::before {
  content: '';
  position: absolute;
  top: calc(-1 * (var(--space-1) + 1.5px + 2px));
  left: 10px;
  right: 10px;
  border-top: 1.5px solid var(--color-divider);
  pointer-events: none;
}

@media (hover: hover) {
  .row:hover {
    background: var(--color-bg);
  }
}

/* Active (keyboard) wins over hover. */
.row--active,
.row--active:hover {
  background: var(--color-row-selected-bg);
  box-shadow: inset 0 0 0 var(--border-width-md) var(--color-primary);
}

.option {
  flex: 1;
  min-width: 0;
  align-self: stretch;
  display: flex;
  align-items: center;
  gap: 10px;
  padding: var(--space-1) 0 var(--space-1) 14px;
  border-radius: inherit;
  cursor: pointer;
}

.main {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  padding: var(--space-1) 0;
}

.name {
  display: -webkit-box;
  -webkit-line-clamp: 2;
  -webkit-box-orient: vertical;
  max-width: 100%;
  overflow: hidden;
  overflow-wrap: break-word;
  font-size: var(--suggestion-name-size, 1.0625rem);
  line-height: var(--suggestion-name-line, 1.375rem);
  font-weight: var(--font-weight-medium);
}

.name--plain {
  font-weight: var(--font-weight-bold);
}

.name b {
  font-weight: var(--font-weight-heavy);
}

.row--on-list .name {
  color: var(--color-text-muted);
  font-weight: var(--font-weight-semibold);
}

.on-list {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  padding: 1px var(--space-2) 1px 5px;
  border-radius: var(--radius-full);
  background: var(--color-muted-bg);
  color: var(--color-done-text);
  font-size: 0.75rem;
  line-height: 1rem;
  font-weight: var(--font-weight-heavy);
  white-space: nowrap;
}

.qty {
  flex: none;
  padding: 2px 9px;
  border: var(--border-width-sm) solid var(--color-qty-border);
  border-radius: var(--radius-full);
  background: var(--color-qty-bg);
  color: var(--color-qty-text);
  font-size: 0.8125rem;
  line-height: 1.0625rem;
  font-weight: var(--font-weight-heavy);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.row--on-list .qty {
  border-color: var(--color-divider);
  background: transparent;
  color: var(--color-text-muted);
}

.forget {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--suggestion-forget-size, 44px);
  height: var(--suggestion-forget-size, 44px);
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text-muted);
  cursor: pointer;
}

.forget-circle {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: var(--radius-full);
}

.forget:disabled {
  opacity: 0.4;
  cursor: default;
}

@media (hover: hover) {
  .forget:not(:disabled):hover .forget-circle {
    background: var(--color-suggestion-forget-hover);
  }
}
</style>
