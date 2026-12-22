<script setup lang="ts">
import { computed, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseStepper from '@/components/base/BaseStepper.vue'
import { useLineFormat } from '@/composables/useLineFormat'
import { SERVINGS_MAX, SERVINGS_MIN } from '@/services/recipeEditor'
import { scaledAmount } from '@/services/recipeScale'
import type { Recipe } from '@/types/api'

// The ingredients of a recipe as a receipt (boards "rezepte-ansicht-d-*"),
// under the step that needs them, for as many servings as one chooses. The
// choice only counts for this visit: another recipe, or other servings of
// this one, start from what the recipe says.
const props = defineProps<{ recipe: Recipe }>()

const { t } = useI18n()
const format = useLineFormat()
const headingId = useId()

const servings = ref(props.recipe.servings)
watch([() => props.recipe.id, () => props.recipe.servings], () => {
  servings.value = props.recipe.servings
})

const servingsText = computed(() => {
  const from = props.recipe.servings
  const chosen = servings.value
  // `count` picks singular or plural: it is the number in front of the word.
  return chosen === from
    ? t('recipes.list.servings', { count: from })
    : t('recipes.read.scaledServings', { chosen, count: from })
})

const rows = computed(() =>
  props.recipe.ingredients.map((ingredient) => {
    const { text, note } = scaledAmount(
      ingredient,
      props.recipe.servings,
      servings.value,
      format.value,
      props.recipe.locale,
    )
    const optional = ingredient.optional ? t('recipes.editor.ingredient.optional') : null
    return {
      step: ingredient.step ?? null,
      name: ingredient.name,
      note,
      optional,
      amount: text,
      // Name, notes and amount in one go; the look splits them up. The first
      // part is in the language of the recipe, the second in that of the app.
      spokenName: [ingredient.name, note].filter(Boolean).join(', '),
      spokenRest: [optional, text]
        .filter(Boolean)
        .map((part) => `, ${part}`)
        .join(''),
    }
  }),
)

// Those of no step first.
const groups = computed(() =>
  [null, ...props.recipe.steps.map((_, i) => i + 1)]
    .map((step) => ({ step, rows: rows.value.filter((row) => row.step === step) }))
    .filter((group) => group.rows.length > 0),
)
</script>

<template>
  <section class="slip" :aria-labelledby="headingId">
    <span class="tape" aria-hidden="true" />
    <div class="edge edge--top" aria-hidden="true" />
    <div class="paper">
      <div class="head">
        <div class="heading">
          <h2 :id="headingId" class="title">{{ t('recipes.read.ingredients') }}</h2>
          <p class="servings">{{ servingsText }}</p>
        </div>
        <BaseStepper
          v-if="rows.length > 0"
          v-model="servings"
          :label="t('recipes.editor.servings.label')"
          :decrease-label="t('recipes.editor.servings.less')"
          :increase-label="t('recipes.editor.servings.more')"
          :min="SERVINGS_MIN"
          :max="SERVINGS_MAX"
        />
      </div>
      <div class="rule" aria-hidden="true" />

      <template v-for="group in groups" :key="group.step ?? 'none'">
        <h3 v-if="group.step !== null" class="step">
          {{ t('recipes.read.step', { n: group.step }) }}
        </h3>
        <!-- role: Safari drops the list without its bullets otherwise. -->
        <ul class="rows" role="list">
          <li v-for="(row, i) in group.rows" :key="i" class="row">
            <span class="sr-only spoken"
              ><span :lang="recipe.locale">{{ row.spokenName }}</span
              >{{ row.spokenRest }}</span
            >
            <span class="what" aria-hidden="true">
              <span class="name" :lang="recipe.locale">{{ row.name }}</span>
              <span v-if="row.note" class="note" :lang="recipe.locale">{{ row.note }}</span>
              <span v-if="row.optional" class="optional">{{ row.optional }}</span>
            </span>
            <span v-if="row.amount" class="amount" aria-hidden="true">
              <span class="dots" />
              <span class="quantity">{{ row.amount }}</span>
            </span>
          </li>
        </ul>
      </template>

      <div v-if="rows.length > 0" class="rule rule--total" aria-hidden="true" />
      <p class="total">
        <span class="total-label">{{ t('recipes.read.total') }}</span>
        {{ ' ' }}
        <span class="total-count">{{ t('recipes.list.ingredients', rows.length) }}</span>
      </p>
    </div>
    <div class="edge edge--bottom" aria-hidden="true" />
  </section>
</template>

<style scoped>
.slip {
  --slip-paper: var(--color-surface);
  --slip-tooth: 9px;
  /* The stepper fits on the paper too with "100" at 200 % on 320px. */
  --size-touch: min(3rem, 15vw);

  position: relative;
  margin: 6px 6px 0;
  /* Follows the teeth, which a box-shadow would not. */
  filter: drop-shadow(0 4px 0 var(--color-slip-shadow));
}

.tape {
  position: absolute;
  z-index: 1;
  top: -6px;
  left: 50%;
  width: 92px;
  height: 26px;
  margin-left: -46px;
  background: var(--color-slip-tape);
  transform: rotate(-2deg);
}

/* The torn edges: a row of triangles out of two gradients. */
.edge {
  height: var(--slip-tooth);
  background-size: var(--slip-tooth) var(--slip-tooth);
  background-repeat: repeat-x;
}

/* The paper overlaps both edges by a pixel, so no hairline shows between
   them where the height is not a whole number of device pixels. */
.edge--top {
  margin-bottom: -1px;
  background-image:
    linear-gradient(45deg, var(--slip-paper) 50%, transparent 50%),
    linear-gradient(315deg, var(--slip-paper) 50%, transparent 50%);
}

.edge--bottom {
  margin-top: -1px;
  background-image:
    linear-gradient(135deg, var(--slip-paper) 50%, transparent 50%),
    linear-gradient(225deg, var(--slip-paper) 50%, transparent 50%);
}

.paper {
  display: flex;
  flex-direction: column;
  /* With a large font on a small phone the room goes to the text. */
  padding: 1.125rem min(var(--space-4), 5vw) var(--space-3);
  background: var(--slip-paper);
}

.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-3);
}

/* Beside the stepper as long as the word "Zutaten" fits there. */
.heading {
  flex: 1 1 min-content;
  min-width: 0;
}

.title {
  margin: 0;
  font-size: 1.375rem;
  font-weight: var(--font-weight-black);
  line-height: 1.75rem;
  letter-spacing: -0.02em;
}

.servings {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  line-height: 1.125rem;
}

.rule {
  margin: var(--space-3) 0 var(--space-1);
  border-top: var(--border-width-md) dashed var(--color-border);
}

.rule--total {
  margin: var(--space-2) 0 0.625rem;
}

.step {
  margin: var(--space-3) 0 2px;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-black);
  line-height: 1.125rem;
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

.rows {
  margin: 0;
  padding: 0;
  list-style: none;
}

/* The amount stands behind the name, or on a line of its own with its dots
   where the two do not fit side by side. */
.row {
  position: relative;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: var(--space-2);
  min-height: 2.5rem;
  box-sizing: border-box;
  padding: 0.5rem 0 0.4375rem;
  font-size: 1.0625rem;
  line-height: 1.4375rem;
}

/* Copying the slip takes what one sees, not the text twice. */
.spoken {
  -webkit-user-select: none;
  user-select: none;
}

.what {
  flex: 0 1 auto;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: var(--space-2);
  min-width: 0;
}

.name,
.note {
  min-width: 0;
  overflow-wrap: anywhere;
  hyphens: auto;
}

.name {
  font-weight: var(--font-weight-bold);
}

.note {
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-medium);
}

.optional {
  padding: 0 var(--space-2);
  border: 1.5px dashed var(--color-text-muted);
  border-radius: var(--radius-full);
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-heavy);
  line-height: 1.125rem;
}

.amount {
  flex: 1 0 auto;
  display: flex;
  align-items: baseline;
  gap: var(--space-2);
  max-width: 100%;
}

.dots {
  flex: 1 0 14px;
  border-bottom: var(--border-width-md) dotted var(--color-dotted-line);
}

.quantity {
  min-width: 0;
  font-weight: var(--font-weight-black);
  font-variant-numeric: tabular-nums;
  text-align: right;
  overflow-wrap: anywhere;
}

.total {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0 var(--space-3);
  margin: 0;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-black);
  line-height: 1.4375rem;
}

.total-label {
  font-size: var(--font-size-sm);
  letter-spacing: 0.08em;
  text-transform: uppercase;
}

/* In line with the picture, on the desktop. */
@media (min-width: 48rem) {
  .slip {
    margin: 0;
  }

  .paper {
    padding-inline: 1.375rem;
  }
}
</style>
