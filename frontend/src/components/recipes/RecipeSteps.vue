<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import RecipeStepNeeds from '@/components/recipes/RecipeStepNeeds.vue'
import ScreenOnSwitch from '@/components/recipes/ScreenOnSwitch.vue'
import { useScaledIngredients } from '@/composables/useScaledIngredients'
import { canKeepScreenOn } from '@/composables/useWakeLock'
import type { Recipe } from '@/types/api'

// "Zubereitung" of the recipe view (boards "rezepte-ansicht-d-*" and
// "rezepte-kochen-mengen-a-*"): the steps with their numbers, which the slip
// names too ("Schritt 2"), below each what it needs for the chosen servings
// (#649), and the switch that keeps the screen on while one cooks.
const props = defineProps<{ recipe: Recipe; servings: number }>()

const { t } = useI18n()
const headingId = useId()
const canStayOn = canKeepScreenOn()

const groups = useScaledIngredients(
  () => props.recipe,
  () => props.servings,
)
// By the number of the step. With all ingredients at one step (or none) the
// lines would only repeat the slip.
const needs = computed(() => {
  const ofSteps = groups.value.filter((group) => group.step !== null)
  return new Map(ofSteps.length > 1 ? ofSteps.map((group) => [group.step, group.ingredients]) : [])
})
// The lines follow the chosen servings, a number in the text of a step does
// not. `count` picks singular or plural, as on the slip.
const scaledText = computed(() =>
  needs.value.size > 0 && props.servings !== props.recipe.servings
    ? t('recipes.read.stepAmounts', { chosen: props.servings, count: props.recipe.servings })
    : null,
)
</script>

<template>
  <section class="method" :aria-labelledby="headingId">
    <div class="head">
      <h2 :id="headingId" class="title">{{ t('recipes.read.steps') }}</h2>
      <ScreenOnSwitch v-if="canStayOn" />
    </div>
    <!-- On a line of its own, so the switch stays where it is when it comes. -->
    <p v-if="scaledText" class="scaled">{{ scaledText }}</p>
    <!-- role: Safari drops the list without its own numbers otherwise. -->
    <ol class="steps" role="list">
      <li v-for="(text, i) in recipe.steps" :key="i" class="step">
        <span class="number">{{ i + 1 }}</span>
        <div class="body">
          <p class="text" :lang="recipe.locale">{{ text }}</p>
          <RecipeStepNeeds
            v-if="needs.has(i + 1)"
            :ingredients="needs.get(i + 1)!"
            :lang="recipe.locale"
          />
        </div>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.method {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0 var(--space-1);
}

.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0 var(--space-2);
}

.title {
  min-width: 0;
  margin: 0;
  font-size: 1.375rem;
  font-weight: var(--font-weight-black);
  line-height: 1.75rem;
  letter-spacing: -0.02em;
  overflow-wrap: break-word;
  hyphens: auto;
}

.scaled {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  line-height: 1.125rem;
  overflow-wrap: break-word;
}

.steps {
  margin: 0;
  padding: 0;
  list-style: none;
}

.step {
  display: grid;
  grid-template-columns: minmax(min(2.75rem, 14vw), auto) minmax(0, 1fr);
  column-gap: var(--space-2);
  align-items: start;
  padding: 0.875rem var(--space-1) 0.875rem 0;
}

.step + .step {
  border-top: var(--border-width-sm) dashed var(--color-dotted-line);
}

.number {
  justify-self: center;
  min-width: 1.625rem;
  padding-bottom: 1px;
  border-bottom: 5px solid var(--color-primary);
  font-size: var(--font-size-2xl);
  font-weight: var(--font-weight-black);
  line-height: 2.25rem;
  letter-spacing: -0.04em;
  text-align: center;
}

/* relative: the hidden text of the needs stays inside. */
.body {
  position: relative;
  min-width: 0;
}

.text {
  margin: 0;
  padding-top: 2px;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-medium);
  line-height: 1.5625rem;
  white-space: pre-line;
  overflow-wrap: break-word;
}

@media (min-width: 48rem) {
  .text {
    font-size: var(--font-size-lg);
    line-height: 1.6875rem;
  }
}
</style>
