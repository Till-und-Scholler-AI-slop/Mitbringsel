<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useLineFormat } from '@/composables/useLineFormat'
import { slipCount, slipOf, type SlipRow } from '@/services/recipeEditor'
import { rangeText, scaledQuantityText } from '@/services/recipeScale'
import type { Recipe, RecipeContent } from '@/types/api'

// The ingredient slip (design board "rezepte-weg3b-a4"): every ingredient
// of the recipe once, under the first step that needs it, the same one
// added up with "auch Schritt 3". "ändern" opens that step. With `heading`
// the slip names itself (h3) and its steps are h4; in the sheet the sheet's
// title (h2) names it and the steps are h3. A range is read in the language
// of the recipe and written in that of the app, as on the reading page.
// Thirds are written as there too ("⅓ l"), not as in the ingredient field
// ("0,333 l"): the parser has to read that one back, the slip is only read.
const props = withDefaults(
  defineProps<{ content: RecipeContent; recipeLocale: Recipe['locale']; heading?: boolean }>(),
  { heading: false },
)
defineEmits<{ change: [step: number] }>()

const { t } = useI18n()
const format = useLineFormat()

const groups = computed(() => slipOf(props.content, props.recipeLocale))
const count = computed(() => slipCount(groups.value))
// "8 · für 4" on the slip, said in words: "8 Zutaten, für 4 Portionen".
const summary = computed(() =>
  t('recipes.editor.slip.summary', { count: count.value, servings: props.content.servings }),
)
const summaryLabel = computed(() =>
  t('recipes.editor.slip.summaryLabel', {
    ingredients: t('recipes.list.ingredients', count.value),
    servings: t('recipes.list.servings', props.content.servings),
  }),
)
const stepTag = computed(() => (props.heading ? 'h4' : 'h3'))

function amountOf(row: SlipRow): string {
  // The slip is for the servings the recipe is written for, so 1 to 1.
  return row.quantity === null || row.rangeEnd === null
    ? scaledQuantityText(row, 1, 1, format.value)
    : rangeText(row.quantity, row.rangeEnd, row.unit, format.value)
}

// "heiß, optional" after the name, joined as on the reading page.
function extraOf(row: SlipRow): string {
  const optional = row.optional ? t('recipes.editor.ingredient.optional') : null
  return [row.note, optional].filter(Boolean).join(', ')
}

function also(steps: number[]): string {
  return t('recipes.editor.slip.also', { steps: steps.join(', ') }, steps.length)
}
</script>

<template>
  <div class="slip">
    <span class="tape" aria-hidden="true" />
    <div class="top">
      <h3 v-if="heading" class="title">{{ t('recipes.editor.slip.title') }}</h3>
      <span class="tally">
        <span aria-hidden="true">{{ summary }}</span>
        <span class="sr-only">{{ summaryLabel }}</span>
      </span>
    </div>
    <p v-if="groups.length === 0" class="empty">{{ t('recipes.editor.slip.empty') }}</p>
    <template v-for="group in groups" :key="group.step ?? 'none'">
      <div v-if="group.step !== null" class="group">
        <component :is="stepTag" class="step">
          {{ t('recipes.editor.slip.step', { n: group.step }) }}
        </component>
        <button
          type="button"
          class="change"
          :aria-label="t('recipes.editor.slip.changeLabel', { n: group.step })"
          @click="$emit('change', group.step - 1)"
        >
          {{ t('recipes.editor.slip.change') }}
          <BaseIcon name="chevronRight" :size="16" :stroke-width="2.75" />
        </button>
      </div>
      <ul class="rows">
        <li v-for="(row, i) in group.rows" :key="i" class="row">
          <span class="quantity">{{ amountOf(row) }}</span>
          <span class="name">
            {{ row.name }}
            <span v-if="extraOf(row)" class="extra">{{ extraOf(row) }}</span>
            <span v-if="row.alsoSteps.length > 0" class="extra"> · {{ also(row.alsoSteps) }} </span>
          </span>
        </li>
      </ul>
    </template>
  </div>
</template>

<style scoped>
.slip {
  container-type: inline-size;
  position: relative;
  display: flex;
  flex-direction: column;
  padding: 0.875rem 0.875rem 0.75rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: 0.625rem 0.625rem 1.5rem 0.625rem;
  background: var(--color-paper);
  color: var(--color-text);
  box-shadow: 0 4px 0 var(--color-shadow);
}

.tape {
  position: absolute;
  top: -0.625rem;
  right: 2.125rem;
  width: 4.625rem;
  height: 1.375rem;
  background: var(--color-tape);
  transform: rotate(3deg);
}

.top {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: var(--space-2);
  padding-bottom: var(--space-1);
}

.title {
  margin: 0;
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-black);
  line-height: var(--line-height-heading);
  letter-spacing: -0.02em;
}

/* Without a heading the count stands on the right, as next to one. */
.tally {
  margin-left: auto;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
}

.empty {
  margin: 0;
  padding: var(--space-2) 0 0.375rem;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
}

.group {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
  min-height: 2.75rem;
  padding: var(--space-1) 0 0 var(--space-2);
  border-bottom: 1px solid var(--color-paper-line);
}

.step {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-black);
  letter-spacing: 0.06em;
  text-transform: uppercase;
}

.change {
  display: flex;
  align-items: center;
  gap: 0.125rem;
  min-height: 2.5rem;
  padding: 0 0.125rem 0 0.625rem;
  border: 0;
  background: transparent;
  color: var(--color-success);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}

/* The quantity column is as wide as the widest quantity of the group, at
   most half the slip; the rows share it through subgrid. */
.rows {
  display: grid;
  grid-template-columns: fit-content(50%) minmax(0, 1fr);
  column-gap: 0.625rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.row {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: subgrid;
  align-items: center;
  min-height: 2rem;
  padding: 0.25rem 0;
  border-bottom: 1px solid var(--color-paper-line);
}

.quantity {
  font-weight: var(--font-weight-black);
  font-variant-numeric: tabular-nums;
  text-align: right;
  overflow-wrap: break-word;
}

.name {
  min-width: 0;
  font-weight: var(--font-weight-bold);
  overflow-wrap: break-word;
  hyphens: auto;
}

.extra {
  color: var(--color-text-muted);
  font-weight: var(--font-weight-medium);
}

/* A narrow slip, as with a large font: no columns, the quantity and then
   the name flow as text, so a name wraps as a whole and not inside a word. */
@container (width < 18rem) {
  .title {
    max-width: 100%;
    overflow-wrap: break-word;
  }

  .rows {
    display: block;
  }

  .row {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    column-gap: 0.5rem;
  }

  .quantity {
    text-align: start;
  }

  .quantity:empty {
    display: none;
  }
}
</style>
