<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  ref,
  shallowRef,
  useId,
  useTemplateRef,
  watch,
  watchEffect,
} from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useIngredientLines } from '@/composables/useIngredientLines'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { ingredientLine, parseIngredientLine } from '@/services/ingredientLine'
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

// The ingredient whose line is in the field, as it is in the content.
const correcting = shallowRef<RecipeIngredientInput | null>(null)
// The line of a running correction. It stays here and not in the draft:
// after a reload the ingredient is still in the list, and the line in the
// field would add it a second time.
const correctionLine = ref('')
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
  get: () => (correcting.value ? correctionLine.value : draft.editor.value.line),
  set: (value: string) => {
    error.value = null
    if (correcting.value) correctionLine.value = value
    else draft.setEditor({ line: value })
  },
})

// A correction that says something else is a change the draft does not
// hold: leaving asks about it (useRecipeDraft, `correcting`).
watchEffect(() => {
  const ingredient = correcting.value
  draft.correcting.value =
    ingredient !== null &&
    trimSpace(correctionLine.value) !== trimSpace(ingredientLine(ingredient, format.value))
})
onBeforeUnmount(() => {
  draft.correcting.value = false
})

// Another step: a correction of this one ends.
watch(
  () => props.index,
  () => {
    correcting.value = null
    error.value = null
  },
)

/**
 * Adds the typed line to the step, or puts a corrected one in its place, as
 * + does. False if the line stays in the field with a message; an empty
 * field is fine.
 */
function commitLine(): boolean {
  if (trimSpace(line.value) === '') return true
  const fields = parseIngredientLine(line.value, format.value.decimalSeparator)
  if (!fields) {
    error.value = t('recipes.editor.ingredient.unreadable')
    input.value?.focus()
    return false
  }
  const at = correcting.value ? draft.content.value.ingredients.indexOf(correcting.value) : -1
  error.value = problemText(fields) ?? (at < 0 ? roomText(1) : null)
  if (error.value) {
    input.value?.focus()
    return false
  }
  if (at >= 0) {
    draft.change(replaceIngredient(draft.content.value, at, fields))
    void announce(t('recipes.editor.ingredient.corrected', { name: fields.name }))
  } else {
    draft.change(addIngredients(draft.content.value, props.index, [fields]))
    void announce(t('recipes.editor.ingredient.added', { name: fields.name }))
  }
  correcting.value = null
  line.value = ''
  return true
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
  correcting.value = null
  line.value = ''
}

/**
 * Puts the line of an ingredient of this step into the field to correct it.
 * A line typed before is taken over first; if it cannot be, it stays.
 */
function correct(ingredient: RecipeIngredientInput) {
  if (!correcting.value && !commitLine()) return
  if (draft.editor.value.line !== '') draft.setEditor({ line: '' })
  correcting.value = ingredient
  line.value = ingredientLine(ingredient, format.value)
  input.value?.focus()
}

function focus() {
  input.value?.focus()
}

defineExpose({ correct, commitLine, focus, correcting })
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
