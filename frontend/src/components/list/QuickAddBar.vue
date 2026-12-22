<script setup lang="ts">
import { computed, onScopeDispose, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import ItemSuggestions from '@/components/list/ItemSuggestions.vue'
import { useItemSuggestions } from '@/composables/useItemSuggestions'
import { useKeyboardInset } from '@/composables/useKeyboardInset'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { useQuantityText } from '@/composables/useQuantityText'
import { ITEM_NAME_MAX_LENGTH } from '@/services/itemForm'
import { decimalSeparatorFor, parseQuickAdd } from '@/services/quickAdd'
import { deriveQuickAddQuery, resolveQuickAddSelection } from '@/services/suggestions'
import { type NewItem, useItemsStore } from '@/stores/items'
import type { ItemSuggestion, Unit } from '@/types/api'

const DETECTED_ANNOUNCE_DELAY_MS = 500

// Adds an item with just its name, or extracts a leading quantity and unit
// (e.g. "7 Äpfel", "500 g Mehl") with a live preview.
// On the phone the bar sits at the bottom and the preview floats above it so
// the input field does not jump; from 48rem up the preview sits below the bar.
// "With details" hands what was typed (plus recognized quantity/unit unless
// kept as a plain name) to the item form; opensDialog is false when that form
// is a card next to the list; there the button shows with `pressed` whether
// the card offers a new item. Without `pressed` it is no toggle and gets no
// aria-pressed.
// compact: the bar of the pinned list in the context column: only the pill,
// without the details button and the Enter hint. label: what the field is
// called for screen readers, e.g. "Add item to Bakery" there.
const props = withDefaults(
  defineProps<{
    listId: string
    groupId?: string
    opensDialog?: boolean
    pressed?: boolean
    compact?: boolean
    label?: string
  }>(),
  { groupId: undefined, opensDialog: true, pressed: undefined, compact: false, label: undefined },
)
// added: the item is in the list, with its ID.
const emit = defineEmits<{
  details: [name: string, quantity?: number, unit?: Unit]
  added: [itemId: string]
}>()

const { t, locale } = useI18n()
const items = useItemsStore()
const formatQuantity = useQuantityText()
const name = ref('')
const input = ref<HTMLInputElement | null>(null)
const field = ref<HTMLElement | null>(null)
const body = ref<HTMLElement | null>(null)
const keptAsName = ref(false)
const liveMessage = ref('')
let announceTimer: ReturnType<typeof setTimeout> | undefined

function clearAnnounceTimer() {
  if (announceTimer !== undefined) {
    clearTimeout(announceTimer)
    announceTimer = undefined
  }
}

onScopeDispose(clearAnnounceTimer)

// Reset the "keep as name" override whenever the user edits the text or switches lists.
watch([name, () => props.listId], () => {
  keptAsName.value = false
})

const decimalSeparator = computed(() => decimalSeparatorFor(locale.value))
const parsed = computed(() => parseQuickAdd(name.value, decimalSeparator.value))
const quickAddQuery = computed(() =>
  deriveQuickAddQuery(name.value, decimalSeparator.value, keptAsName.value),
)

const suggestions = useItemSuggestions({
  groupId: () => props.groupId,
  listId: () => props.listId,
  query: () => quickAddQuery.value.query,
  onSelect: selectSuggestion,
})

// From 48rem and in the context column the suggestions float below the pill
// (as wide as the pill, below the preview if there is one) in the top layer;
// on the phone they stack in flow above the bottom bar.
const wide = useMediaQuery('(min-width: 48rem)')
// Phone: the bar sits at the bottom of the screen; keep it above the keyboard
// instead of letting iOS push the whole page up.
useKeyboardInset(
  () => input.value,
  () => !wide.value && !props.compact,
)
const suggestionsAnchor = computed(() => (wide.value || props.compact ? field.value : null))

const preview = computed(() => {
  if (keptAsName.value) return null
  const result = parsed.value
  if (result.quantity === undefined) return null
  const quantityText = formatQuantity({
    quantity: result.quantity,
    unit: result.unit ?? null,
  })
  if (!quantityText) return null
  return {
    name: result.name,
    quantity: result.quantity,
    unit: result.unit,
    quantityText,
  }
})

// Debounce recognition announcements so typing the item name does not queue an
// announcement on every keystroke; "Keep as name" announces immediately.
watch(
  preview,
  (now) => {
    clearAnnounceTimer()
    if (!now) {
      if (!keptAsName.value) liveMessage.value = ''
      return
    }
    announceTimer = setTimeout(() => {
      announceTimer = undefined
      if (!preview.value) return
      liveMessage.value = t('list.quickAdd.detectedStatus', {
        quantity: preview.value.quantityText,
        name: preview.value.name,
      })
    }, DETECTED_ANNOUNCE_DELAY_MS)
  },
  { immediate: true },
)

// The field empties at once, so the next item can be typed while this one
// is on its way; the item shows at once.
function openDetails() {
  clearAnnounceTimer()
  suggestions.close()
  const recognized = preview.value
  const raw = name.value.trim()
  name.value = ''
  keptAsName.value = false
  if (recognized) {
    emit('details', recognized.name, recognized.quantity, recognized.unit)
  } else {
    emit('details', raw)
  }
}

const detailsLabel = computed(() =>
  t(props.opensDialog ? 'list.quickAdd.details' : 'list.quickAdd.detailsCard'),
)

function focus() {
  input.value?.focus()
}
defineExpose({ focus })

function keepAsName() {
  clearAnnounceTimer()
  keptAsName.value = true
  liveMessage.value = t('list.quickAdd.keptAsNameStatus', { raw: name.value.trim() })
  focus()
}

async function create(item: NewItem) {
  const id = await items.create(props.listId, item)
  if (id) emit('added', id)
}

function selectSuggestion(suggestion: ItemSuggestion) {
  clearAnnounceTimer()
  const resolved = resolveQuickAddSelection(suggestion, quickAddQuery.value)
  name.value = ''
  keptAsName.value = false
  if (resolved.quantity !== null) {
    void create({
      name: resolved.name,
      quantity: resolved.quantity,
      unit: resolved.unit,
    })
  } else {
    void create({ name: resolved.name })
  }
  focus()
}

function add() {
  const trimmed = name.value.trim()
  if (!trimmed) return
  clearAnnounceTimer()
  suggestions.close()
  const recognized = preview.value
  name.value = ''
  keptAsName.value = false
  if (recognized) {
    void create({
      name: recognized.name,
      quantity: recognized.quantity,
      unit: recognized.unit ?? null,
    })
  } else {
    void create({ name: trimmed })
  }
}
</script>

<template>
  <!-- A form, so Enter (and the Enter key of a phone keyboard) adds, and
       the browser leaves Enter alone while an input method composes text. -->
  <form :class="['quick-add-wrap', { 'quick-add-wrap--compact': compact }]" @submit.prevent="add">
    <div ref="body" class="quick-add-body">
      <div class="quick-add">
        <!-- The whole pill focuses the field. -->
        <label ref="field" class="field">
          <BaseIcon name="plus" :size="compact ? 18 : 22" />
          <input
            ref="input"
            v-model="name"
            type="text"
            :aria-label="label ?? t('list.quickAdd.label')"
            :placeholder="t('list.quickAdd.placeholder')"
            :maxlength="ITEM_NAME_MAX_LENGTH"
            enterkeyhint="done"
            autocomplete="off"
            v-bind="suggestions.inputAttrs.value"
            @focus="suggestions.onFocus"
            @blur="suggestions.onBlur"
            @input="suggestions.onInput"
            @compositionstart="suggestions.onCompositionStart"
            @compositionend="suggestions.onCompositionEnd"
            @keydown="suggestions.onKeydown"
          />
          <span v-if="!compact" class="hint" aria-hidden="true">{{
            t('list.quickAdd.enterHint')
          }}</span>
        </label>
        <button
          v-if="!compact"
          type="button"
          class="details press-sticker"
          :aria-label="detailsLabel"
          :title="detailsLabel"
          :aria-haspopup="opensDialog ? 'dialog' : undefined"
          :aria-pressed="pressed"
          @click="openDetails"
        >
          <BaseIcon name="sliders" :size="22" />
        </button>
      </div>

      <div v-if="preview || suggestions.isOpen.value" class="attachments">
        <ItemSuggestions
          v-if="suggestions.isOpen.value"
          class="suggestions-popover"
          :suggestions="suggestions.results.value"
          :active-index="suggestions.activeIndex.value"
          :listbox-id="suggestions.listboxId"
          :option-id="suggestions.optionId"
          :anchor="suggestionsAnchor"
          :anchor-block="body"
          :compact="compact"
          :show-quantity="quickAddQuery.typedQuantity === undefined"
          :can-forget="suggestions.canForget"
          :forgetting-ids="suggestions.forgettingIds.value"
          @select="suggestions.select"
          @forget="suggestions.forget"
        />

        <div v-if="preview" class="preview-row">
          <button
            type="button"
            class="preview press-inset"
            :aria-label="t('list.quickAdd.keepAsNameLabel', { raw: name.trim() })"
            @click="keepAsName"
          >
            <span class="preview-qty">{{ preview.quantityText }}</span>
            <span class="preview-name">{{ preview.name }}</span>
            <span class="preview-sep" aria-hidden="true">·</span>
            <span class="preview-action">
              {{ t('list.quickAdd.keepAsName') }}
              <BaseIcon name="close" :size="14" :stroke-width="2.75" />
            </span>
          </button>
        </div>
      </div>
    </div>

    <span class="sr-only" aria-live="polite" aria-atomic="true">{{ liveMessage }}</span>
    <span class="sr-only suggestions-live" aria-live="polite" aria-atomic="true">{{
      suggestions.liveMessage.value
    }}</span>
  </form>
</template>

<style scoped>
.quick-add-wrap {
  display: flex;
  flex-direction: column;
}

.quick-add-body {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.quick-add {
  display: flex;
  align-items: center;
  gap: 10px;
}

.field {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--size-quick-add);
  padding: 0 18px;
  box-sizing: border-box;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  cursor: text;
}

/* The pill shows the focus, with a gap in the page color. */
.field:focus-within {
  box-shadow:
    0 0 0 3px var(--color-bg),
    0 0 0 6px var(--color-focus);
}

input {
  flex: 1;
  min-width: 0;
  height: 2.75rem;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-semibold);
}

input:focus-visible {
  outline: none;
}

input::placeholder {
  color: var(--color-text-muted);
}

/* Round, in the sticker look of a primary button (press-sticker). */
.details {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size-quick-add);
  height: var(--size-quick-add);
  box-sizing: border-box;
  border: var(--border-width-md) solid var(--color-primary-contrast);
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
  cursor: pointer;
}

/* A keyboard hint only makes sense with a keyboard. */
.hint {
  display: none;
}

/* Phone: stack suggestions and preview above the sticky bottom bar so the
   input field does not jump and the bottom bar keeps its fixed height for
   toasts. */
.attachments {
  position: absolute;
  left: 0;
  right: 0;
  bottom: calc(100% + var(--space-2));
  z-index: 5;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  pointer-events: none;
}

.suggestions-popover {
  pointer-events: auto;
}

.preview-row {
  display: flex;
  align-items: flex-start;
  pointer-events: none;
}

.preview {
  pointer-events: auto;
  display: inline-flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1-5) var(--space-2);
  max-width: 100%;
  min-height: 2.75rem;
  padding: var(--space-1) var(--space-3) var(--space-1) var(--space-1-5);
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-sticker-sm);
  color: var(--color-text);
  font-size: var(--font-size-xs);
  line-height: 1.25;
  text-align: left;
  cursor: pointer;
}

.preview-qty {
  flex: none;
  padding: 2px 10px;
  border: var(--border-width-sm) solid var(--color-qty-border);
  border-radius: var(--radius-full);
  background: var(--color-qty-bg);
  color: var(--color-qty-text);
  font-weight: var(--font-weight-heavy);
  font-variant-numeric: tabular-nums;
  white-space: nowrap;
}

.preview-name {
  min-width: 0;
  font-weight: var(--font-weight-bold);
  overflow-wrap: anywhere;
}

.preview-sep {
  color: var(--color-text-muted);
  font-weight: var(--font-weight-bold);
}

.preview-action {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1);
  color: var(--color-text-muted);
  font-weight: var(--font-weight-bold);
  white-space: nowrap;
}

@media (hover: hover) {
  .preview:hover {
    background: var(--color-bg);
  }
}

@media (min-width: 48rem) {
  .quick-add {
    gap: var(--space-3);
  }

  .details {
    width: var(--size-quick-add-desktop);
    height: var(--size-quick-add-desktop);
  }

  .field {
    gap: 10px;
    min-height: var(--size-quick-add-desktop);
    padding: 0 var(--space-3) 0 var(--space-5);
  }

  input {
    font-size: var(--font-size-lg);
  }

  .hint {
    display: inline;
    flex: none;
    padding: var(--space-1) 10px;
    border-radius: 10px;
    background: var(--color-bg);
    color: var(--color-text-muted);
    font-size: 0.8125rem;
    font-weight: var(--font-weight-heavy);
  }

  .attachments {
    display: contents;
  }

  .preview-row {
    position: static;
    pointer-events: auto;
  }

  .preview {
    min-height: 2.375rem;
    box-shadow: none;
  }
}

/* Large screens: the icon as large as in the design (80rem:
   CONTEXT_COLUMN_QUERY in contextColumn.ts). */
@media (min-width: 80rem) {
  .details :deep(svg) {
    width: 1.5rem;
    height: 1.5rem;
  }
}

/* The pinned list: a smaller pill. After the media queries, so it wins at
   every width. */
.quick-add-wrap--compact .quick-add {
  gap: var(--space-2);
}

.quick-add-wrap--compact .field {
  gap: var(--space-2);
  min-height: 3.25rem;
  padding: 0 var(--space-3) 0 var(--space-4);
  border-width: var(--border-width-sm);
}

.quick-add-wrap--compact input {
  height: 2.5rem;
  font-size: var(--font-size-md);
}

.quick-add-wrap--compact .attachments {
  display: contents;
}

.quick-add-wrap--compact .preview {
  min-height: 2.25rem;
}
</style>
