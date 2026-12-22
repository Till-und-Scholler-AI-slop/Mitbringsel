<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { resolveCategory, useItemCategories } from '@/composables/useItemCategories'
import type { CategoryChoice } from '@/composables/useItemForm'
import {
  ITEM_CATEGORIES,
  ITEM_CATEGORY_ICONS,
  type ItemCategory,
} from '@/services/itemCategory/categories'

// The category of the item name in the item form (design "kat-form-*"). It
// follows the name while typing. The button opens the choices in place, below
// itself. A choice belongs to the name, for the whole household, and is only
// saved with the form. `name` is the one the item has after saving.
const props = defineProps<{ name: string; groupId: string }>()
/** undefined = not touched, null = back to automatic. */
const choice = defineModel<CategoryChoice>()

const { t } = useI18n()
const { categoryOf } = useItemCategories(() => props.groupId)

const id = useId()
const labelId = `${id}-label`
const valueId = `${id}-value`
const choicesId = `${id}-choices`
const scopeId = `${id}-scope`

const open = ref(false)
const button = ref<HTMLButtonElement | null>(null)

const trimmedName = computed(() => props.name.trim())
const automatic = computed(() => resolveCategory(trimmedName.value, null))
const current = computed(() =>
  choice.value === undefined
    ? categoryOf(trimmedName.value)
    : resolveCategory(trimmedName.value, choice.value),
)
const byHand = computed(() => current.value.source === 'hand')
// Without a name there is nothing to recognize yet, so not "not recognized".
const waiting = computed(() => !byHand.value && trimmedName.value === '')

const label = (category: ItemCategory) => t(`itemCategories.${category}`)

const value = computed(() =>
  waiting.value ? t('list.itemForm.category.noName') : label(current.value.category),
)
const how = computed(() => {
  if (waiting.value) return t('list.itemForm.category.noNameHow')
  if (byHand.value) return t('list.itemForm.category.byHand')
  return t(`list.itemForm.category.${current.value.source === 'words' ? 'automatic' : 'unknown'}`)
})
// Whom a choice affects, also for one that is not saved yet, and for going
// back to automatic from what the household assigned. It always says the name,
// as the choice counts for the name at the time of saving.
const showScope = computed(() => {
  if (trimmedName.value === '') return false
  if (open.value || byHand.value) return true
  return choice.value === null && categoryOf(trimmedName.value).source === 'hand'
})

// Safari does not focus a button on click; without the focus in here, Escape
// would close the whole form.
function toggle() {
  open.value = !open.value
  button.value?.focus()
}

// The pressed choice goes away with the others, so the focus returns to the
// button, whose name then says the new category.
function close() {
  open.value = false
  button.value?.focus()
}

// Automatic is a choice only against an assignment by hand. Otherwise it takes
// back a choice: null would delete what someone else assigns before saving, or
// the assignment of a name typed afterwards.
function pick(category: ItemCategory | null) {
  const nothingToUndo = category === null && categoryOf(trimmedName.value).source !== 'hand'
  choice.value = nothingToUndo ? undefined : category
  close()
}

// Prevented and stopped, so the dialog or card around the form stays open.
function onEscape(event: KeyboardEvent) {
  if (!open.value) return
  event.preventDefault()
  event.stopPropagation()
  close()
}
</script>

<template>
  <div class="field" @keydown.esc="onEscape">
    <div class="label-row">
      <span :id="labelId" class="label">{{ t('list.itemForm.category.label') }}</span>
      <span class="aside">{{ t('list.itemForm.category.aside') }}</span>
    </div>
    <button
      ref="button"
      type="button"
      class="current"
      :aria-labelledby="`${labelId} ${valueId}`"
      :aria-describedby="showScope ? scopeId : undefined"
      :aria-expanded="open"
      :aria-controls="open ? choicesId : undefined"
      @click="toggle"
    >
      <BaseIcon :name="waiting ? 'sync' : ITEM_CATEGORY_ICONS[current.category]" :size="20" />
      <span :id="valueId" class="value">
        <b class="value-name">{{ value }}</b
        ><span class="how"> · {{ how }}</span>
      </span>
      <BaseIcon :name="open ? 'chevronUp' : 'chevronDown'" :size="20" :stroke-width="2.5" />
    </button>
    <div
      v-if="open"
      :id="choicesId"
      class="choices"
      role="group"
      :aria-label="t('list.itemForm.category.choose')"
    >
      <button
        type="button"
        :class="['choice', 'choice--wide', byHand ? 'press-inset' : 'choice--on press-sticker']"
        :aria-pressed="!byHand"
        @click="pick(null)"
      >
        <BaseIcon name="sync" :size="20" />
        <span class="choice-name">{{
          trimmedName === ''
            ? t('list.itemForm.category.noName')
            : t('list.itemForm.category.automaticOption', { category: label(automatic.category) })
        }}</span>
      </button>
      <button
        v-for="category in ITEM_CATEGORIES"
        :key="category"
        type="button"
        :class="[
          'choice',
          byHand && category === current.category ? 'choice--on press-sticker' : 'press-inset',
        ]"
        :aria-pressed="byHand && category === current.category"
        @click="pick(category)"
      >
        <BaseIcon :name="ITEM_CATEGORY_ICONS[category]" :size="20" />
        <span class="choice-name">{{ label(category) }}</span>
      </button>
    </div>
    <p v-if="showScope" :id="scopeId" class="scope">
      {{ t('list.itemForm.category.scope', { name: trimmedName }) }}
    </p>
    <button v-if="byHand && !open" type="button" class="reset" @click="pick(null)">
      {{
        trimmedName === ''
          ? t('list.itemForm.category.resetNoName')
          : t('list.itemForm.category.reset', { category: label(automatic.category) })
      }}
    </button>
  </div>
</template>

<style scoped>
.field {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  min-width: 0;
}

/* The aside is a whole phrase here: with a large font it goes below. */
.label-row {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0 var(--space-2);
  font-size: var(--font-size-xs);
}

.label {
  font-weight: var(--font-weight-heavy);
}

.aside {
  margin-left: auto;
  color: var(--color-text-muted);
  font-weight: var(--font-weight-semibold);
}

.current {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  width: 100%;
  min-height: var(--size-touch);
  padding: var(--space-1-5) var(--space-3) var(--space-1-5) 0.875rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-md);
  line-height: 1.3;
  text-align: left;
  cursor: pointer;
}

.current svg,
.choice svg {
  flex: none;
}

.value {
  flex: 1;
  min-width: 0;
  overflow-wrap: break-word;
  hyphens: auto;
}

.value-name {
  font-weight: var(--font-weight-bold);
}

.how {
  color: var(--color-text-muted);
  font-weight: var(--font-weight-medium);
}

/* Two columns where they fit; one on a very small phone or with a large font. */
.choices {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(9.25rem, 100%), 1fr));
  gap: var(--space-2);
}

.choice {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-width: 0;
  min-height: var(--size-touch);
  padding: var(--space-1) 0.625rem var(--space-1) var(--space-3);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  line-height: 1.125rem;
  font-weight: var(--font-weight-bold);
  text-align: left;
  cursor: pointer;
}

.choice--wide {
  grid-column: 1 / -1;
}

/* Stays pressed down, as the picked unit (UnitPicker). */
.choice--on {
  border-width: var(--border-width-md);
  border-color: var(--color-primary-contrast);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  font-weight: var(--font-weight-black);
}

.choice-name {
  min-width: 0;
  overflow-wrap: break-word;
  hyphens: auto;
}

/* With a large font on the phone the category gets the whole width below the
   icon and the arrow, so it wraps between words and not after a few letters. */
@container (width < 12rem) {
  .current {
    flex-wrap: wrap;
    justify-content: space-between;
    row-gap: 0;
  }

  .value {
    order: 1;
    flex-basis: 100%;
  }
}

/* A 320 px phone at 200 %: only without its icon "Automatisch:" fits. */
@container (width < 9rem) {
  .choice--wide {
    padding-inline: var(--space-2);
  }

  .choice--wide svg {
    display: none;
  }
}

.scope {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.25rem;
  font-weight: var(--font-weight-medium);
  overflow-wrap: break-word;
}

.reset {
  align-self: flex-start;
  min-height: var(--size-button-sm);
  margin: calc(-1 * var(--space-1)) 0 calc(-1 * var(--space-1-5));
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  text-align: left;
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}
</style>
