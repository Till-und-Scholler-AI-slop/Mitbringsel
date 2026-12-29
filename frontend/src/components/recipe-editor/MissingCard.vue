<script setup lang="ts">
import { useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useErrorText } from '@/composables/useErrorMessage'
import type { SaveProblem } from '@/services/recipeEditor'

// "Zum Speichern fehlt noch etwas" (design "rezepte-weg3b-c1"), after a try
// to save: one row per problem, each a button to the field that fixes it.
// A refusal of the server the editor cannot place at a field stands here
// as a row of its own, with the message of its error code.
defineProps<{ problems: SaveProblem[]; rejected: string | null }>()
defineEmits<{ fix: [problem: SaveProblem] }>()

const { t } = useI18n()
const errorText = useErrorText()
const heading = useTemplateRef<HTMLHeadingElement>('heading')

function label(problem: SaveProblem): string {
  if (problem.kind === 'title') return t('recipes.editor.missing.name')
  if (problem.kind === 'ingredients') return t('recipes.editor.missing.ingredients')
  if (problem.kind === 'source') return t('recipes.editor.missing.source')
  return t('recipes.editor.missing.stepText', { n: problem.index + 1 })
}

function action(problem: SaveProblem): string {
  if (problem.kind === 'title') return t('recipes.editor.missing.nameFix')
  if (problem.kind === 'source') return t('recipes.editor.missing.sourceFix')
  const n = problem.kind === 'stepText' ? problem.index + 1 : 1
  return t('recipes.editor.missing.toStep', { n })
}

defineExpose({ focus: () => heading.value?.focus() })
</script>

<template>
  <section class="missing">
    <h3 ref="heading" class="heading" tabindex="-1">
      <BaseIcon name="alert" :size="20" :stroke-width="2.75" />
      {{ t('recipes.editor.missing.title') }}
    </h3>
    <ul class="rows">
      <li v-for="problem in problems" :key="`${problem.kind}-${label(problem)}`">
        <button type="button" class="row" @click="$emit('fix', problem)">
          <!-- The colon keeps both parts apart in the button's name. -->
          <span class="label">{{ label(problem) }}<span class="sr-only">: </span></span>
          <span class="action">
            {{ action(problem) }}
            <BaseIcon name="chevronRight" :size="18" :stroke-width="2.75" />
          </span>
        </button>
      </li>
      <li v-if="rejected" class="row row--text">{{ errorText(rejected) }}</li>
    </ul>
  </section>
</template>

<style scoped>
.missing {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  padding: var(--space-3);
  border: var(--border-width-md) solid var(--color-danger-text);
  border-radius: var(--radius-lg);
  background: var(--color-danger-surface);
}

.heading {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  color: var(--color-danger-text);
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
}

.rows {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-2);
  width: 100%;
  min-height: var(--size-touch);
  box-sizing: border-box;
  padding: var(--space-2) var(--space-3);
  border: var(--border-width-sm) solid var(--color-danger-text);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.row--text {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  cursor: auto;
}

.label {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
}

.action {
  display: flex;
  align-items: center;
  gap: var(--space-1);
  margin-left: auto;
  color: var(--color-danger-text);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
}
</style>
