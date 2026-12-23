<script setup lang="ts">
import { computed, nextTick, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseStepper from '@/components/base/BaseStepper.vue'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { trimSpace } from '@/services/recipeContent'
import { SERVINGS_MAX, SERVINGS_MIN, TITLE_MAX } from '@/services/recipeEditor'

// The name of the recipe and its servings. Once a later step is open it
// folds into one row with a pencil; a tap opens it again. Folded, its label
// says what the button does and the name and servings describe it. `error`
// (no name after a try to save, or the server refused it) stands at the field.
// `wide` (two columns, design "rezepte-weg3b-d6"): the servings stand right
// of the name.
const props = defineProps<{ open: boolean; error?: string | null; wide?: boolean }>()
const emit = defineEmits<{ open: [] }>()

const { t } = useI18n()
const draft = useRecipeDraft()
const id = useId()
const input = useTemplateRef<HTMLInputElement>('input')
const card = useTemplateRef<HTMLElement>('card')
const fold = useTemplateRef<HTMLButtonElement>('fold')

const title = computed({
  get: () => draft.content.value.title,
  set: (value: string) => draft.change({ ...draft.content.value, title: value }),
})
const servings = computed({
  get: () => draft.content.value.servings,
  set: (value: number) => draft.change({ ...draft.content.value, servings: value }),
})
const shownTitle = computed(() => trimSpace(title.value) || t('recipes.list.untitled'))

defineExpose({
  focus: () => input.value?.focus(),
  /** Whether the focus is in the card, open or folded. */
  hasFocus: () => [card.value, fold.value].some((el) => el?.contains(document.activeElement)),
})

async function unfold() {
  emit('open')
  await nextTick()
  if (props.open) input.value?.focus()
}
</script>

<template>
  <section v-if="open" ref="card" :class="['card', { 'card--wide': wide }]">
    <label :for="id" class="label">
      {{ t('recipes.editor.name.label') }}
      <span class="required">{{ t('recipes.editor.name.required') }}</span>
    </label>
    <input
      :id="id"
      ref="input"
      v-model="title"
      type="text"
      class="title"
      :placeholder="t('recipes.editor.name.placeholder')"
      :maxlength="TITLE_MAX"
      autocomplete="off"
      :aria-invalid="error ? true : undefined"
      :aria-describedby="error ? `${id}-error` : undefined"
    />
    <p v-if="error" :id="`${id}-error`" class="error">
      <BaseIcon name="alert" :size="18" />
      <span>{{ error }}</span>
    </p>
    <i18n-t keypath="recipes.editor.servings.row" tag="div" class="servings" scope="global">
      <template #stepper>
        <BaseStepper
          v-model="servings"
          :label="t('recipes.editor.servings.label')"
          :decrease-label="t('recipes.editor.servings.less')"
          :increase-label="t('recipes.editor.servings.more')"
          :min="SERVINGS_MIN"
          :max="SERVINGS_MAX"
        />
      </template>
    </i18n-t>
  </section>
  <button
    v-else
    ref="fold"
    type="button"
    class="folded"
    :aria-label="t('recipes.editor.name.edit')"
    :aria-describedby="`${id}-title ${id}-servings`"
    @click="unfold"
  >
    <span class="folded-text">
      <span :id="`${id}-title`" class="folded-title">{{ shownTitle }}</span>
      <span :id="`${id}-servings`" class="folded-servings">{{
        t('recipes.list.servings', { count: servings })
      }}</span>
    </span>
    <BaseIcon class="pencil" name="pencil" :size="20" />
  </button>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  padding: 0.875rem;
  border-radius: 1.375rem;
  background: var(--color-surface);
}

.card--wide {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  column-gap: var(--space-6);
  padding: var(--space-4);
}

/* Right of the name field, as high as it. */
.card--wide .servings {
  grid-column: 2;
  grid-row: 2;
  min-height: 3.5rem;
  flex-wrap: nowrap;
}

.card--wide .label,
.card--wide .title,
.card--wide .error {
  grid-column: 1;
}

.label {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  margin-bottom: calc(var(--space-1-5) - var(--space-3));
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
}

.required {
  flex: none;
  padding: 1px 9px;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  font-size: 0.75rem;
  font-weight: var(--font-weight-black);
}

.title {
  width: 100%;
  min-width: 0;
  height: 3.5rem;
  box-sizing: border-box;
  padding: 0 var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-field);
  color: var(--color-text);
  font: inherit;
  font-size: 1.375rem;
  font-weight: var(--font-weight-black);
  letter-spacing: -0.02em;
}

.title[aria-invalid='true'] {
  border-color: var(--color-danger-text);
}

.error {
  display: flex;
  align-items: flex-start;
  gap: var(--space-1-5);
  margin: calc(var(--space-2) - var(--space-3)) 0 0;
  color: var(--color-danger-text);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
}

.title::placeholder {
  color: var(--color-text-muted);
  opacity: 1;
}

.servings {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.625rem;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-heavy);
}

/* A narrow window, as with a large font on the phone: "Pflicht" goes below
   the label, and the stepper gets the room of the card's edges. */
@media (width < 18rem) {
  .card {
    padding-inline: var(--space-2);
  }

  .label {
    flex-wrap: wrap;
  }
}

.folded {
  display: flex;
  align-items: center;
  gap: 0.625rem;
  width: 100%;
  min-height: 3.625rem;
  box-sizing: border-box;
  padding: var(--space-2) 0.875rem var(--space-2) var(--space-4);
  border: 0;
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.folded-text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.folded-title {
  overflow: hidden;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-black);
  letter-spacing: -0.01em;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.folded-servings {
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-bold);
}

.pencil {
  flex: none;
  color: var(--color-text-muted);
}
</style>
