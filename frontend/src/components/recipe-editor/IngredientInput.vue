<script setup lang="ts">
import { computed, nextTick, ref, useId, useTemplateRef, watch, watchEffect } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useIngredientLines } from '@/composables/useIngredientLines'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import {
  ingredientLine,
  parseIngredientLine,
  type IngredientLineFields,
} from '@/services/ingredientLine'
import { trimSpace } from '@/services/recipeContent'
import { addIngredients, replaceIngredient } from '@/services/recipeEditor'
import type { RecipeIngredientInput } from '@/types/api'

// The field of the open step that takes an ingredient as one line ("2 EL
// Öl"): Enter or + adds it to the step, pasting several lines adds them
// all. correct() puts an ingredient's line into the field; the next Enter
// replaces it in its place. A line that names no ingredient, is too long or
// does not fit any more stays in the field with a message. commitLine()
// takes a typed line over as + would, before the editor opens another step
// or view, so no line is lost without a word. `missing` says what the
// recipe still lacks after a try to save; a message of the field itself
// goes first.
const props = defineProps<{ index: number; placeholder: string; missing?: string | null }>()

const { t } = useI18n()
const draft = useRecipeDraft()
const { format, problemText, roomText, readLines } = useIngredientLines()
const input = useTemplateRef<HTMLInputElement>('input')
const errorId = useId()

// The ingredient whose line is in the field, as it is in the content. The
// correction is kept by the draft control in memory, not in the stored
// draft: after a reload the ingredient is still in the list, and the line
// in the field would add it a second time. So it survives a change of
// layout, which builds this field anew.
const correcting = computed(() => draft.correction.value?.ingredient ?? null)
const error = ref<string | null>(null)
const shownError = computed(() => error.value ?? props.missing ?? null)
// Said by screen readers after an ingredient was added; the focus stays.
const announcement = ref('')

// A screen reader only speaks a change: the same text again ("Salz
// hinzugefügt" twice) needs the region empty in between.
async function announce(text: string) {
  if (text === announcement.value) {
    announcement.value = ''
    await nextTick()
  }
  announcement.value = text
}

const line = computed({
  get: () => draft.correction.value?.line ?? draft.editor.value.line,
  set: (value: string) => {
    error.value = null
    const running = draft.correction.value
    if (running) draft.correction.value = { ...running, line: value }
    else draft.setEditor({ line: value })
  },
})

// Whether the line of the correction says something else than its ingredient.
const corrected = computed(() => {
  const running = draft.correction.value
  return (
    running !== null &&
    trimSpace(running.line) !== trimSpace(ingredientLine(running.ingredient, format.value))
  )
})

// A correction that says something else is a change the stored draft does
// not hold: leaving asks about it (useRecipeDraft, `correcting`). It stays
// set while the field is gone for a change of layout.
watchEffect(() => (draft.correcting.value = corrected.value))

// Another step: a correction of this one ends.
watch(
  () => props.index,
  () => {
    draft.correction.value = null
    error.value = null
  },
)

// Where the ingredient being corrected is in the content; -1 without one.
const correctedAt = () =>
  correcting.value ? draft.content.value.ingredients.indexOf(correcting.value) : -1

// The ingredient the line names; null, with the message and the focus in the
// field, if it names none, is too long or, as a new one, does not fit.
function readLine(isNew: boolean): IngredientLineFields | null {
  const fields = parseIngredientLine(line.value, format.value.decimalSeparator)
  error.value = fields
    ? (problemText(fields) ?? (isNew ? roomText(1) : null))
    : t('recipes.editor.ingredient.unreadable')
  if (!error.value) return fields
  input.value?.focus()
  return null
}

/**
 * Adds the typed line to the step, or puts a corrected one in its place, as
 * + does. False if the line stays in the field with a message; an empty
 * field is fine.
 */
function commitLine(): boolean {
  if (trimSpace(line.value) === '') return true
  const at = correctedAt()
  const fields = readLine(at < 0)
  if (!fields) return false
  if (at >= 0) {
    draft.change(replaceIngredient(draft.content.value, at, fields))
    void announce(t('recipes.editor.ingredient.corrected', { name: fields.name }))
  } else {
    draft.change(addIngredients(draft.content.value, props.index, [fields]))
    void announce(t('recipes.editor.ingredient.added', { name: fields.name }))
  }
  draft.correction.value = null
  line.value = ''
  return true
}

/**
 * Ends the running correction because its ingredient moves to another step: a
 * line that says something else is taken over first, without a word, as the
 * caller says what happened. Returns where the ingredient is in the content;
 * null if there is none, or the line stays in the field with a message.
 */
function takeCorrection(): number | null {
  const at = correctedAt()
  if (at < 0) return null
  if (corrected.value) {
    const fields = readLine(false)
    if (!fields) return null
    draft.change(replaceIngredient(draft.content.value, at, fields))
  }
  error.value = null
  draft.correction.value = null
  return at
}

// Several lines go in as several ingredients at once; one line is typed
// into the field as usual.
function onPaste(event: ClipboardEvent) {
  const text = event.clipboardData?.getData('text') ?? ''
  if (!/\n/.test(trimSpace(text))) return
  event.preventDefault()
  const read = readLines(text)
  error.value = read.error
  if (!read.ingredients) return
  draft.change(addIngredients(draft.content.value, props.index, read.ingredients))
  void announce(t('recipes.editor.ingredient.addedMany', read.ingredients.length))
}

function cancelCorrection() {
  if (!correcting.value) return
  draft.correction.value = null
  line.value = ''
  input.value?.focus()
}

/**
 * Puts the line of an ingredient of this step into the field to correct it.
 * A line typed before is taken over first; if it cannot be, it stays.
 */
function correct(ingredient: RecipeIngredientInput) {
  if (!correcting.value && !commitLine()) return
  if (draft.editor.value.line !== '') draft.setEditor({ line: '' })
  draft.correction.value = { ingredient, line: ingredientLine(ingredient, format.value) }
  input.value?.focus()
}

function focus() {
  input.value?.focus()
}

defineExpose({
  correct,
  commitLine,
  takeCorrection,
  cancelCorrection,
  focus,
  hasFocus: () => document.activeElement === input.value,
  correcting,
})
</script>

<template>
  <div class="input-row">
    <label class="field">
      <span class="sr-only">{{ t('recipes.editor.ingredient.label') }}</span>
      <input
        ref="input"
        v-model="line"
        type="text"
        class="line"
        :placeholder="placeholder"
        enterkeyhint="done"
        autocapitalize="off"
        autocomplete="off"
        :aria-invalid="shownError ? true : undefined"
        :aria-describedby="shownError ? errorId : undefined"
        @keydown.enter.prevent="commitLine"
        @keydown.esc="cancelCorrection"
        @paste="onPaste"
      />
    </label>
    <button
      type="button"
      class="add press-sticker"
      :aria-label="
        correcting ? t('recipes.editor.ingredient.apply') : t('recipes.editor.ingredient.add')
      "
      @click="commitLine"
    >
      <BaseIcon :name="correcting ? 'check' : 'plus'" :size="24" :stroke-width="2.75" />
    </button>
  </div>
  <p v-if="shownError" :id="errorId" class="error" :role="error ? 'alert' : undefined">
    <BaseIcon name="alert" :size="18" />
    <span>{{ shownError }}</span>
  </p>
  <p class="sr-only" aria-live="polite">{{ announcement }}</p>
</template>

<style scoped>
.input-row {
  display: flex;
  align-items: center;
  gap: 0.625rem;
}

.field {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  min-height: 3.5rem;
  box-sizing: border-box;
  padding: 0 1.125rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-field);
}

.field:has(.line[aria-invalid='true']) {
  border-color: var(--color-danger-text);
}

.field:focus-within {
  outline: var(--border-width-lg) solid var(--color-focus);
  outline-offset: var(--border-width-lg);
}

.line {
  flex: 1;
  min-width: 0;
  height: 3.125rem;
  padding: 0;
  border: 0;
  outline: none;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-bold);
}

.line::placeholder {
  color: var(--color-text-muted);
  opacity: 1;
}

.add {
  flex: none;
  display: grid;
  place-items: center;
  width: 3.5rem;
  height: 3.5rem;
  box-sizing: border-box;
  padding: 0;
  border: var(--border-width-md) solid var(--color-primary-contrast);
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
  cursor: pointer;
}

.error {
  display: flex;
  align-items: flex-start;
  gap: var(--space-1-5);
  margin: 0;
  color: var(--color-danger-text);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
}
</style>
