<script setup lang="ts">
import { computed, ref, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { completeSource, sourceProblem } from '@/services/recipeSource'

import OptionalRow from './OptionalRow.vue'

// Where the recipe comes from, optional (#648): a field for the link to the
// original. The draft keeps what is typed; on leaving the field "https://"
// is added if it is missing, or the field says that this is no link. Such a
// text keeps the recipe from being saved (missingForSave).
const { t } = useI18n()
const draft = useRecipeDraft()
const id = useId()
const input = useTemplateRef<HTMLInputElement>('input')

const text = computed(() => draft.content.value.sourceUrl ?? '')
// Half a link is no mistake yet.
const typing = ref(false)
const problem = computed(() => (typing.value ? null : sourceProblem(text.value)))

function set(value: string) {
  if (value !== text.value) draft.change({ ...draft.content.value, sourceUrl: value || null })
}

function onInput(event: Event) {
  typing.value = true
  set((event.target as HTMLInputElement).value)
}

function onSettle() {
  typing.value = false
  set(completeSource(text.value))
}

defineExpose({ focus: () => input.value?.focus() })
</script>

<template>
  <OptionalRow
    class="source"
    icon="link"
    :label="t('recipes.editor.source.label')"
    :note="t('recipes.editor.source.optional')"
    :field-id="id"
    stacked
  >
    <!-- No maxlength: it would cut a pasted link short without a word. -->
    <input
      :id="id"
      ref="input"
      :value="text"
      type="text"
      inputmode="url"
      autocomplete="off"
      autocapitalize="off"
      autocorrect="off"
      spellcheck="false"
      :placeholder="t('recipes.editor.source.placeholder')"
      :aria-invalid="problem ? true : undefined"
      :aria-describedby="problem ? `${id}-hint ${id}-problem` : `${id}-hint`"
      @input="onInput"
      @change="onSettle"
      @blur="onSettle"
    />
    <span v-if="problem" :id="`${id}-problem`" class="problem" role="alert">
      <BaseIcon name="alert" :size="18" />
      {{ t(`recipes.editor.source.${problem}`) }}
    </span>
  </OptionalRow>
</template>

<style scoped>
input {
  flex: 1 1 100%;
  min-width: 0;
  width: 100%;
  height: var(--size-touch);
  box-sizing: border-box;
  padding: 0 var(--space-3);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-menu-item);
  background: var(--color-field);
  color: var(--color-text);
  font: inherit;
  /* Not smaller: iOS would zoom into the field. */
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-bold);
}

input::placeholder {
  color: var(--color-text-muted);
  opacity: 1;
}

input[aria-invalid='true'] {
  border-color: var(--color-danger);
  background: var(--color-danger-surface);
}

.problem {
  display: flex;
  align-items: flex-start;
  gap: var(--space-2);
  min-width: 0;
  color: var(--color-danger-text);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
}

.problem svg {
  flex: none;
}
</style>
