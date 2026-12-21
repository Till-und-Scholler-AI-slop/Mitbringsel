<script setup lang="ts">
import { computed, onUnmounted, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseDialog from '@/components/base/BaseDialog.vue'
import { activeChips, emptyFilter, type RecipeFilter } from '@/services/recipeFilter'

import RecipeFilterGroups from './RecipeFilterGroups.vue'

// The filter as a sheet on the phone and a dialog from 48rem on (board
// "rezepte-bereich3-filter-sheet"; PLAN decision 4: no panel beside the
// grid). It works on a copy: the button counts along as one taps ("2
// Rezepte anzeigen", in the area and the search) and only it applies the
// copy. ×, Escape and a tap beside the sheet drop it; "Zurücksetzen"
// empties the copy. The first focus is on the × (owner decision on
// #428), not on "Zurücksetzen" before it.

const props = defineProps<{
  /** The filter in force; the sheet starts from a copy of it. */
  filter: RecipeFilter
  /** How many entries of the area and the search pass `filter`. */
  countOf: (filter: RecipeFilter) => number
}>()

const open = defineModel<boolean>('open', { required: true })

const emit = defineEmits<{
  /** The copy, applied with the button. */
  apply: [filter: RecipeFilter]
}>()

const { t } = useI18n()

const draft = shallowRef<RecipeFilter>(props.filter)

const count = computed(() => props.countOf(draft.value))
const applyText = computed(() =>
  count.value === 0
    ? t('recipes.filter.applyNone')
    : t('recipes.filter.apply', { count: count.value }, count.value),
)
const draftEmpty = computed(() => activeChips(draft.value).length === 0)

// The button's text for screen readers, 1 s after the last change in the
// sheet, so a tap on "Vegan" also tells whether anything still passes.
// Emptied first, so the same text after another change is said again.
const ANNOUNCE_DELAY_MS = 1000
const announced = ref('')
let announceTimer: ReturnType<typeof setTimeout> | undefined
onUnmounted(() => clearTimeout(announceTimer))

// Each opening starts again from the filter in force.
watch(open, (isOpen) => {
  if (isOpen) draft.value = props.filter
  clearTimeout(announceTimer)
  announced.value = ''
})

function change(next: RecipeFilter) {
  draft.value = next
  clearTimeout(announceTimer)
  announced.value = ''
  announceTimer = setTimeout(() => (announced.value = applyText.value), ANNOUNCE_DELAY_MS)
}

function reset() {
  change(emptyFilter())
}

function apply() {
  emit('apply', draft.value)
  open.value = false
}
</script>

<template>
  <BaseDialog
    v-model:open="open"
    class="filter-sheet"
    :title="t('recipes.filter.title')"
    :close-label="t('recipes.filter.close')"
    autofocus-close
    inner-scroll
  >
    <template #actions>
      <button type="button" :class="['reset', { 'reset--idle': draftEmpty }]" @click="reset">
        {{ t('recipes.filter.reset') }}
      </button>
    </template>
    <template v-if="open">
      <div class="body">
        <RecipeFilterGroups :model-value="draft" @update:model-value="change" />
      </div>
      <div class="footer">
        <button type="button" class="apply press-sticker" @click="apply">
          {{ applyText }}
        </button>
        <p class="count-status sr-only" role="status">{{ announced }}</p>
      </div>
    </template>
  </BaseDialog>
</template>

<style scoped>
/* The board's sheet reaches almost to the top: only the header's first
   line stays in view. */
.filter-sheet :deep(.panel--inner-scroll) {
  max-height: calc(100% - 2.5rem);
  padding-bottom: 0;
}

.reset {
  flex: none;
  min-height: 2.75rem;
  padding: 0 10px;
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

/* Nothing to reset: muted, but still a button (no surprise for the focus). */
.reset--idle {
  color: var(--color-text-muted);
}

/* The groups scroll; the title above and the button below stay. */
.body {
  flex: 0 1 auto;
  min-height: 0;
  overflow-y: auto;
  padding: 0 var(--space-1) var(--space-6);
}

.footer {
  flex: none;
  margin: calc(-1 * var(--space-4)) calc(-1 * var(--space-4)) 0;
  padding: var(--space-3) var(--space-4) calc(18px + env(safe-area-inset-bottom));
  border-top: var(--border-width-sm) solid var(--color-border);
}

.apply {
  width: 100%;
  min-height: var(--space-14);
  box-sizing: border-box;
  padding: var(--space-2) 18px;
  border: var(--border-width-md) solid var(--color-primary-contrast);
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
  font: inherit;
  font-size: var(--font-size-button-lg);
  font-weight: var(--font-weight-black);
  overflow-wrap: anywhere;
  cursor: pointer;
}

/* A narrow header (large text): × and title as in every dialog
   (BaseDialog), "Zurücksetzen" below the title instead of a line of its
   own above them. */
@container (width < 14rem) {
  .reset {
    order: 2;
  }
}

/* Large text or a low window (the phone at 200 %, on its side): title and
   button would leave the groups almost no room, so the whole sheet
   scrolls and the button sticks at its bottom. In em, so the media query
   follows the font size the user set. */
@media (max-height: 36em) {
  .body {
    flex: none;
    overflow: visible;
  }

  .footer {
    position: sticky;
    bottom: 0;
    background: var(--color-surface);
  }
}

/* As on the board: no scrollbar beside the chips on the phone, where it
   would take room from them. */
@media (max-width: 47.99rem) {
  .body {
    scrollbar-width: none;
  }
}

@media (min-width: 48rem) {
  .filter-sheet :deep(.panel--inner-scroll) {
    max-height: 100%;
  }

  .footer {
    padding-bottom: var(--space-4);
  }
}
</style>
