<script setup lang="ts">
import { computed, nextTick, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseCheckbox from '@/components/base/BaseCheckbox.vue'
import { useLineFormat } from '@/composables/useLineFormat'
import { useQuantityText } from '@/composables/useQuantityText'
import type { Need } from '@/services/recipeMerge'
import { scaledQuantityText } from '@/services/recipeScale'
import type { SheetRow } from '@/services/recipeToList'

import NeedAmountEditor from './NeedAmountEditor.vue'

// One ingredient of the sheet "Auf die Liste" (board
// "rezepte-liste2-z-haupt-hell"): the box, the amount, which opens its editor,
// and what the ingredient does to the list.
const props = defineProps<{
  row: SheetRow
  /** The language of the recipe. */
  lang: string
  /** Its amount is being changed. */
  editing: boolean
}>()

const emit = defineEmits<{
  choose: [chosen: boolean]
  edit: [editing: boolean]
  amount: [quantity: number]
  /** As the editor says it (NeedAmountEditor). */
  type: [quantity: number | null, first: boolean]
  reset: []
}>()

const { t } = useI18n()
const format = useLineFormat()
const quantityText = useQuantityText()
const hintsId = useId()

// With thirds and "Dosen" as on the slip of the recipe, but an eighth as
// "0,125": the note below and the total on the list say it like that.
const amountText = (need: Need) => scaledQuantityText(need, 1, 1, format.value)

const amount = computed(() => amountText(props.row.wanted))
const result = computed(() => props.row.result)
const tooLarge = computed(() => result.value?.kind === 'tooLarge')

const isNew = computed(
  () => props.row.chosen && result.value?.kind === 'create' && result.value.beside === null,
)

// "+200 g → 700 g", the total as the item will show it, and the note it gets.
const raise = computed(() => {
  const update = result.value
  if (!props.row.chosen || update?.kind !== 'update') return null
  const texts = { amount: amount.value, total: quantityText(update) ?? '' }
  return {
    text: t('recipes.addToList.row.raise', texts),
    spoken: t('recipes.addToList.row.raiseSpoken', texts),
    note: update.note && t('recipes.addToList.row.note', { note: update.note.to }),
  }
})

const covered = computed(() => !props.row.chosen && result.value?.kind === 'covered')

// The open item it goes next to; a covered one that is chosen anyway too.
const beside = computed(() => {
  if (!props.row.chosen) return null
  if (result.value?.kind === 'create') return result.value.beside
  return result.value?.kind === 'covered' ? props.row.need.name : null
})

const extras = computed(() => {
  const { row } = props
  const { rest, quantity } = row.need
  const texts: string[] = []
  // Spoons next to the quantity, which the amount leaves out. Not for a raised
  // item: its note says them, and without a new note they are not sent (#518).
  if (rest !== null && quantity !== null && !raise.value) {
    texts.push(t('recipes.addToList.row.rest', { amount: rest }))
  }
  if (!row.chosen && !covered.value && !tooLarge.value && row.startsOff) {
    texts.push(
      t(
        row.startsOff === 'optional'
          ? 'recipes.editor.ingredient.optional'
          : 'recipes.addToList.row.staple',
      ),
    )
  }
  if (beside.value !== null) {
    texts.push(t('recipes.addToList.row.beside', { name: beside.value }))
  }
  if (row.changed) {
    texts.push(t('recipes.addToList.row.changed', { amount: amountText(row.need) }))
  }
  return texts.join(' · ')
})

const line = useTemplateRef<HTMLLIElement>('line')
const amountButton = useTemplateRef<HTMLButtonElement>('amountButton')

// The focus was in the editor (Enter, "Fertig", Escape): back to the amount.
watch(
  () => props.editing,
  async (now) => {
    const held = line.value?.querySelector('.editor')?.contains(document.activeElement)
    if (now || !held) return
    await nextTick()
    amountButton.value?.focus()
  },
)
</script>

<template>
  <li ref="line" :class="['need', { 'need--off': !row.chosen, 'need--locked': tooLarge }]">
    <div class="line">
      <BaseCheckbox
        class="what"
        :model-value="row.chosen"
        :disabled="tooLarge"
        :aria-describedby="hintsId"
        @update:model-value="emit('choose', $event)"
      >
        <span class="words">
          <span class="name" :lang="lang">{{ row.need.name }}</span>
          <!-- Read out as a hint and not as part of the name. -->
          <span v-if="isNew" class="new" aria-hidden="true">{{
            t('recipes.addToList.row.new')
          }}</span>
        </span>
        <span v-if="amount || row.need.rest" class="dots" aria-hidden="true" />
      </BaseCheckbox>
      <button
        v-if="row.editable"
        ref="amountButton"
        type="button"
        class="amount"
        :aria-label="t('recipes.addToList.amount.change', { name: row.need.name, amount })"
        :aria-expanded="editing"
        @click="emit('edit', !editing)"
      >
        <span :class="['pill', { 'pill--changed': row.changed }]">{{ amount }}</span>
      </button>
      <span v-else-if="row.need.rest" class="rest">{{ row.need.rest }}</span>
    </div>

    <NeedAmountEditor
      v-if="editing && row.editable && row.wanted.quantity !== null"
      :name="row.need.name"
      :quantity="row.wanted.quantity"
      :unit="row.wanted.unit"
      :recipe-amount="amountText(row.need)"
      :changed="row.changed"
      @change="emit('amount', $event)"
      @type="(quantity, first) => emit('type', quantity, first)"
      @reset="emit('reset')"
      @done="emit('edit', false)"
    />

    <div :id="hintsId" class="hints">
      <span v-if="isNew" class="sr-only">{{ t('recipes.addToList.row.new') }}</span>
      <template v-if="raise">
        <span class="raise" aria-hidden="true">{{ raise.text }}</span>
        <span class="sr-only">{{ raise.spoken }}</span>
        <span v-if="raise.note" class="hint">{{ raise.note }}</span>
      </template>
      <span v-if="covered" class="covered">{{ t('recipes.addToList.row.covered') }}</span>
      <span v-if="tooLarge" class="too-large">{{ t('recipes.addToList.row.tooLarge') }}</span>
      <span v-if="extras" class="hint">{{ extras }}</span>
    </div>
  </li>
</template>

<style scoped>
.need {
  display: flex;
  flex-direction: column;
}

/* With a large font the amount goes below the name. */
.line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  column-gap: var(--space-2);
}

.what {
  flex: 1 1 min-content;
  max-width: 100%;
}

.what :deep(.label) {
  flex: 1;
  display: flex;
  align-items: center;
  gap: 0.625rem;
}

.words {
  flex: 0 1 auto;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  column-gap: var(--space-2);
}

.name {
  min-width: 0;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-bold);
  line-height: 1.375rem;
  overflow-wrap: break-word;
  hyphens: auto;
}

.need--off .name {
  color: var(--color-text-muted);
  font-weight: var(--font-weight-semibold);
}

.new,
.hint {
  min-width: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
}

.dots {
  flex: 1 0 12px;
  border-bottom: var(--border-width-md) dotted var(--color-dotted-line);
  transform: translateY(6px);
}

/* The button is as large as a finger, its pill only as large as the text. */
.amount {
  flex: none;
  display: grid;
  align-items: center;
  justify-items: end;
  max-width: 100%;
  min-width: 44px;
  min-height: var(--size-touch);
  margin-left: auto;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  cursor: pointer;
}

.pill {
  display: flex;
  align-items: center;
  min-height: 2.125rem;
  padding: 0 11px;
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-sticker-sm);
  font-weight: var(--font-weight-black);
  font-variant-numeric: tabular-nums;
  line-height: 1.25rem;
}

.amount:active .pill {
  box-shadow: none;
  transform: translateY(2px);
}

.pill--changed {
  border-color: var(--color-on-accent);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
}

/* Not on the list: quiet. Except when the amount is what keeps it off. */
.need--off:not(.need--locked) .pill {
  border-color: var(--color-dotted-line);
  background: transparent;
  color: var(--color-text-muted);
  box-shadow: none;
}

/* An amount no item can say ("2 EL") is text and no button. */
.rest {
  min-width: 0;
  margin-left: auto;
  font-weight: var(--font-weight-black);
  font-variant-numeric: tabular-nums;
  overflow-wrap: anywhere;
}

.need--off .rest {
  color: var(--color-text-muted);
}

/* Below the name, beside the box (1.75rem and its gap). With a large font it
   moves out to the left: the room goes to the words. */
.hints {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  margin: -4px 0 0.625rem min(2.375rem, 12vw);
}

/* sr-only parts take no room. */
.hints:not(:has(> :not(.sr-only))) {
  margin-block: 0;
}

.hint {
  max-width: 100%;
  overflow-wrap: break-word;
}

.raise {
  max-width: 100%;
  padding: 2px 10px;
  border: var(--border-width-sm) solid var(--color-qty-border);
  border-radius: var(--radius-md);
  background: var(--color-qty-bg);
  color: var(--color-qty-text);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  font-variant-numeric: tabular-nums;
  line-height: 1.125rem;
}

.covered {
  padding: 1px 10px;
  border-radius: var(--radius-md);
  background: var(--color-muted-bg);
  color: var(--color-done-text);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  line-height: 1.25rem;
}

.too-large {
  color: var(--color-danger-text);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
  line-height: 1.1875rem;
}
</style>
