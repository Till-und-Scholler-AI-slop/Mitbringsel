<script setup lang="ts">
import { computed, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseDialog from '@/components/base/BaseDialog.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import { useIngredientLines } from '@/composables/useIngredientLines'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { readIngredientLines } from '@/services/ingredientLine'
import { addIngredients } from '@/services/recipeEditor'

// "Mehrere Zeilen einfügen" under the open step and its sheet (design board
// "rezepte-weg3b-a5"): a text with one ingredient per line, how many it
// reads, and "An Schritt 2 legen" as the only way (the slip alone comes
// with the suggestions). Nothing is added if one line does not fit; the
// message names that line. The text stays when the sheet closes, until its
// ingredients were added. `concealed` takes only the button away, for a time
// when something else stands there: without this component the text is gone.
const props = defineProps<{ index: number; concealed?: boolean }>()
const emit = defineEmits<{ added: [count: number] }>()

const { t } = useI18n()
const draft = useRecipeDraft()
const { format, readLines } = useIngredientLines()
const errorId = useId()

const open = ref(false)
const text = ref('')
const error = ref<string | null>(null)

const count = computed(() => readIngredientLines(text.value, format.value.decimalSeparator).length)
// Without any ingredient the message says so; the count would repeat it.
const countText = computed(() =>
  error.value && count.value === 0 ? '' : t('recipes.editor.paste.count', count.value),
)

function show() {
  error.value = null
  open.value = true
}

function add() {
  const read = readLines(text.value)
  if (!read.ingredients) {
    if (count.value === 0) error.value = t('recipes.editor.paste.none')
    else if (read.line !== null) {
      error.value = t('recipes.editor.paste.lineProblem', { line: read.line, problem: read.error })
    } else error.value = read.error
    return
  }
  draft.change(addIngredients(draft.content.value, props.index, read.ingredients))
  // Kept at once, not only after the delay of typing: the sheet closes now.
  draft.flush()
  text.value = ''
  error.value = null
  open.value = false
  emit('added', read.ingredients.length)
}
</script>

<template>
  <button v-show="!concealed" type="button" class="open" aria-haspopup="dialog" @click="show">
    <BaseIcon name="clipboard" :size="18" :stroke-width="2.5" />
    {{ t('recipes.editor.paste.open') }}
  </button>
  <BaseDialog v-model:open="open" :title="t('recipes.editor.paste.open')">
    <p class="text">{{ t('recipes.editor.paste.text') }}</p>
    <label class="field">
      <span class="sr-only">{{ t('recipes.editor.paste.label') }}</span>
      <!-- The focus starts here, not on the sheet's close button. -->
      <textarea
        v-model="text"
        class="lines"
        rows="5"
        autofocus
        :placeholder="t('recipes.editor.paste.placeholder')"
        autocapitalize="off"
        :aria-invalid="error ? true : undefined"
        :aria-describedby="error ? errorId : undefined"
        @input="error = null"
      />
    </label>
    <div class="messages">
      <p v-if="error" :id="errorId" class="error" role="alert">{{ error }}</p>
      <!-- Always there, so a screen reader hears every change of the count. -->
      <p class="count" role="status">{{ countText }}</p>
    </div>
    <BaseButton size="lg" class="add" @click="add">
      {{ t('recipes.editor.paste.add', { n: index + 1 }) }}
    </BaseButton>
  </BaseDialog>
</template>

<style scoped>
.open {
  align-self: flex-start;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: var(--size-touch);
  padding: 0 var(--space-1);
  border: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  text-decoration: underline;
  text-underline-offset: 0.2em;
  cursor: pointer;
}

.text {
  margin: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
}

.lines {
  display: block;
  width: 100%;
  min-height: 9rem;
  box-sizing: border-box;
  padding: 0.75rem var(--space-3);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-field);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
  line-height: 1.5rem;
  resize: none;
  field-sizing: content;
  /* Many lines scroll inside, so the button stays near. */
  max-height: 50dvh;
}

.lines::placeholder {
  color: var(--color-text-muted);
}

.messages {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.count,
.error {
  margin: 0;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-black);
}

.error {
  color: var(--color-danger-text);
}
</style>
