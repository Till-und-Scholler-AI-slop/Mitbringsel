<script setup lang="ts">
import { computed, nextTick, useId, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseCheckbox from '@/components/base/BaseCheckbox.vue'
import BaseStepper from '@/components/base/BaseStepper.vue'
import SlipPaper from '@/components/recipes/SlipPaper.vue'
import { SERVINGS_MAX, SERVINGS_MIN } from '@/services/recipeEditor'
import type { SheetRow } from '@/services/recipeToList'
import type { Recipe } from '@/types/api'

import NeedRow from './NeedRow.vue'

// The slip in the sheet "Auf die Liste" (board "rezepte-liste2-z-haupt-hell"):
// servings, "Alle", one row per ingredient and their number. The sheet holds
// the state; this shows it and says what the user does.
const props = defineProps<{
  recipe: Recipe
  rows: readonly SheetRow[]
  /** The amounts changed for another number of servings. */
  staleCount: number
}>()

const servings = defineModel<number>('servings', { required: true })
/** The key of the row whose amount is being changed, or null. */
const editing = defineModel<string | null>('editing', { required: true })

const emit = defineEmits<{
  choose: [key: string, chosen: boolean]
  toggleAll: []
  amount: [key: string, quantity: number]
  type: [key: string, quantity: number | null, first: boolean]
  reset: [key: string]
  recalculate: []
}>()

const { t } = useI18n()
const headingId = useId()

const servingsText = computed(() => {
  const from = props.recipe.servings
  return servings.value === from
    ? t('recipes.list.servings', { count: from })
    : t('recipes.read.scaledServings', { chosen: servings.value, count: from })
})

const chosenCount = computed(() => props.rows.filter((row) => row.chosen).length)
const all = computed(() => chosenCount.value > 0 && chosenCount.value === props.rows.length)

// "Neu berechnen" goes away with its line, so the focus moves to "Alle".
const slip = useTemplateRef<HTMLDivElement>('slip')
async function recalculate() {
  emit('recalculate')
  await nextTick()
  slip.value?.querySelector<HTMLInputElement>('.all input')?.focus()
}
</script>

<template>
  <SlipPaper class="slip" :aria-labelledby="headingId">
    <div ref="slip" class="inner">
      <div class="head">
        <div class="heading">
          <h3 :id="headingId" class="title">{{ t('recipes.read.ingredients') }}</h3>
          <p class="servings">{{ servingsText }}</p>
        </div>
        <BaseStepper
          v-model="servings"
          :label="t('recipes.editor.servings.label')"
          :decrease-label="t('recipes.editor.servings.less')"
          :increase-label="t('recipes.editor.servings.more')"
          :min="SERVINGS_MIN"
          :max="SERVINGS_MAX"
        />
      </div>
      <div class="rule" aria-hidden="true" />

      <div role="status">
        <div v-if="staleCount > 0" class="stale">
          <span class="stale-text">{{
            t('recipes.addToList.stale.text', { count: staleCount }, staleCount)
          }}</span>
          <button type="button" class="recalculate press-inset" @click="recalculate">
            {{ t('recipes.addToList.stale.recalculate') }}
          </button>
        </div>
      </div>

      <!-- The value of the event is not used: after "some" a tap deselects. -->
      <BaseCheckbox
        class="all"
        :model-value="all"
        :indeterminate="chosenCount > 0 && !all"
        @update:model-value="emit('toggleAll')"
      >
        <span class="all-word">{{ t('recipes.addToList.all') }}</span>
        {{ ' ' }}
        <span class="all-count">{{
          t('recipes.addToList.allCount', { count: chosenCount, total: rows.length })
        }}</span>
      </BaseCheckbox>
      <div class="rule rule--all" aria-hidden="true" />

      <!-- role: Safari drops the list without its bullets otherwise. -->
      <ul class="rows" role="list">
        <NeedRow
          v-for="row in rows"
          :key="row.key"
          :row="row"
          :lang="recipe.locale"
          :editing="editing === row.key"
          @choose="emit('choose', row.key, $event)"
          @edit="editing = $event ? row.key : null"
          @amount="emit('amount', row.key, $event)"
          @type="(quantity, first) => emit('type', row.key, quantity, first)"
          @reset="emit('reset', row.key)"
        />
      </ul>

      <div class="rule rule--total" aria-hidden="true" />
      <p class="total">
        <span class="total-label">{{ t('recipes.read.total') }}</span>
        {{ ' ' }}
        <span>{{ t('recipes.list.ingredients', chosenCount) }}</span>
      </p>
    </div>
  </SlipPaper>
</template>

<style scoped>
.slip {
  /* As on the slip of the recipe view: the stepper fits at 200 % on 320px. */
  --size-touch: min(3rem, 15vw);
  --slip-gutter: min(0.875rem, 4vw);

  margin: 6px 6px 0;
}

.inner {
  display: flex;
  flex-direction: column;
}

.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2) var(--space-3);
}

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
  margin: var(--space-3) 0 2px;
  border-top: var(--border-width-md) dashed var(--color-border);
}

.rule--all {
  margin: 2px 0;
  border-top: var(--border-width-sm) dashed var(--color-dotted-line);
}

.rule--total {
  margin: var(--space-2) 0 0.625rem;
}

.stale {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) 0.625rem;
  margin: var(--space-2) 0 var(--space-1);
  padding: var(--space-1-5) var(--space-2) var(--space-1-5) var(--space-3);
  border-radius: var(--radius-menu-item);
  background: var(--color-muted-bg);
}

.stale-text {
  flex: 1 1 8rem;
  min-width: 0;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
}

.recalculate {
  flex: none;
  max-width: 100%;
  min-height: var(--size-button-sm);
  padding: 0 0.875rem;
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  cursor: pointer;
}

.all :deep(.label) {
  flex: 1;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0 var(--space-3);
}

.all-word {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
}

.all-count {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  font-variant-numeric: tabular-nums;
}

.rows {
  margin: 0;
  padding: 0;
  list-style: none;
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
</style>
