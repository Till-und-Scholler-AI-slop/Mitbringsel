<script setup lang="ts">
import { computed, ref, shallowRef, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useLineFormat } from '@/composables/useLineFormat'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import {
  INGREDIENT_NAME_MAX,
  INGREDIENT_NOTE_MAX,
  ingredientLine,
  ingredientLineProblem,
  parseIngredientLine,
  parseIngredientLines,
  type IngredientLineFields,
} from '@/services/ingredientLine'
import { trimSpace } from '@/services/recipeContent'
import {
  addIngredients,
  INGREDIENTS_MAX,
  ingredientRoom,
  replaceIngredient,
} from '@/services/recipeEditor'
import type { RecipeIngredientInput } from '@/types/api'

// The field of the open step that takes an ingredient as one line ("2 EL
// Öl"): Enter or + adds it to the step, pasting several lines adds them
// all. correct() puts an ingredient's line into the field; the next Enter
// replaces it in its place. A line that names no ingredient, is too long or
// does not fit any more stays in the field with a message. commitLine()
// takes a typed line over as + would, before the editor opens another step
// or view, so no line is lost without a word.
const props = defineProps<{ index: number; placeholder: string }>()

const { t } = useI18n()
const draft = useRecipeDraft()
const format = useLineFormat()
const input = useTemplateRef<HTMLInputElement>('input')
const errorId = useId()

// The ingredient whose line is in the field, as it is in the content.
const correcting = shallowRef<RecipeIngredientInput | null>(null)
// The line of a running correction. It stays here and not in the draft:
// after a reload the ingredient is still in the list, and the line in the
// field would add it a second time.
const correctionLine = ref('')
const error = ref<string | null>(null)
// Said by screen readers after an ingredient was added; the focus stays.
const announcement = ref('')

const line = computed({
  get: () => (correcting.value ? correctionLine.value : draft.editor.value.line),
  set: (value: string) => {
    error.value = null
    if (correcting.value) correctionLine.value = value
    else draft.setEditor({ line: value })
  },
})

// Another step: a correction of this one ends.
watch(
  () => props.index,
  () => {
    correcting.value = null
    error.value = null
  },
)

function problemText(fields: IngredientLineFields): string | null {
  const problem = ingredientLineProblem(fields)
  if (problem === 'nameTooLong') {
    return t('recipes.editor.ingredient.nameTooLong', { max: INGREDIENT_NAME_MAX })
  }
  if (problem === 'noteTooLong') {
    return t('recipes.editor.ingredient.noteTooLong', { max: INGREDIENT_NOTE_MAX })
  }
  return null
}

function roomText(wanted: number): string | null {
  const room = ingredientRoom(draft.content.value)
  if (wanted <= room) return null
  return room === 0
    ? t('recipes.editor.ingredient.full', { max: INGREDIENTS_MAX })
    : t('recipes.editor.ingredient.room', room)
}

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
    announcement.value = t('recipes.editor.ingredient.corrected', { name: fields.name })
  } else {
    draft.change(addIngredients(draft.content.value, props.index, [fields]))
    announcement.value = t('recipes.editor.ingredient.added', { name: fields.name })
  }
  correcting.value = null
  line.value = ''
  return true
}

/** Adds every ingredient of `text` (one per line) to the step; false if none was added. */
function addLines(text: string): boolean {
  const all = parseIngredientLines(text, format.value.decimalSeparator)
  if (all.length === 0) {
    error.value = t('recipes.editor.ingredient.unreadable')
    return false
  }
  error.value = all.map(problemText).find((p) => p !== null) ?? roomText(all.length)
  if (error.value) return false
  draft.change(addIngredients(draft.content.value, props.index, all))
  announcement.value = t('recipes.editor.ingredient.addedMany', all.length)
  return true
}

// Several lines go in as several ingredients at once; one line is typed
// into the field as usual.
function onPaste(event: ClipboardEvent) {
  const text = event.clipboardData?.getData('text') ?? ''
  if (!/\n/.test(trimSpace(text))) return
  event.preventDefault()
  addLines(text)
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

defineExpose({ correct, commitLine, addLines, focus, correcting })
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
        :aria-invalid="error ? true : undefined"
        :aria-describedby="error ? errorId : undefined"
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
  <p v-if="error" :id="errorId" class="error" role="alert">
    <BaseIcon name="alert" :size="18" />
    <span>{{ error }}</span>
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
