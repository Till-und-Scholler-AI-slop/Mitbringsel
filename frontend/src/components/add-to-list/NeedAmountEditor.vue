<script setup lang="ts">
import { computed, nextTick, onMounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useKeyboardInset, useKeyboardOpen } from '@/composables/useKeyboardInset'
import { parseQuantity, QUANTITY_DECIMALS } from '@/services/itemForm'
import { roundAboveZero } from '@/services/recipeScale'
import { stepAmount } from '@/services/recipeToList'
import type { Unit } from '@/types/api'

// The field that opens below an ingredient of the sheet "Auf die Liste" to
// change its amount (board "rezepte-liste2-z-haupt-hell"). What is typed
// counts at once, but only an amount above 0 does. With any other text, also
// an empty field, the amount from before typing counts again, and not what was
// left on the way ("100" deleted key by key is 10, then 1); it stands there
// once the field loses the focus. Leaving an ingredient out means deselecting
// it.
const props = defineProps<{
  /** The ingredient, for the name of the group. */
  name: string
  quantity: number
  unit: Unit | null
  /** The amount in the recipe, as text. */
  recipeAmount: string
  /** It is another one than in the recipe. */
  changed: boolean
}>()

const emit = defineEmits<{
  /** − and + */
  change: [quantity: number]
  /**
   * null: the text is no amount above 0. `first`: the field showed the amount
   * until now, so that is the one to go back to.
   */
  type: [quantity: number | null, first: boolean]
  reset: []
  done: []
}>()

const { t, n } = useI18n()
const unitId = useId()
const root = useTemplateRef<HTMLDivElement>('root')
const input = useTemplateRef<HTMLInputElement>('input')
const doneButton = useTemplateRef<HTMLButtonElement>('done')

// What stands in the field while someone types; null: the amount.
const typed = ref<string | null>(null)
const text = computed(
  () =>
    typed.value ??
    n(props.quantity, { maximumFractionDigits: QUANTITY_DECIMALS, useGrouping: false }),
)
const invalid = computed(() => typed.value !== null && !parseQuantity(typed.value).ok)
const unitText = computed(() => (props.unit ? t(`units.${props.unit}`, props.quantity) : null))

// The amount after − or + for screen readers: the focus stays on the button.
const spoken = ref('')

function onInput(event: Event) {
  const first = typed.value === null
  typed.value = (event.target as HTMLInputElement).value
  spoken.value = ''
  const parsed = parseQuantity(typed.value)
  const amount = parsed.ok ? parsed.value : null
  emit('type', amount && roundAboveZero(amount, QUANTITY_DECIMALS), first)
}

function step(direction: -1 | 1) {
  typed.value = null
  const next = stepAmount(props.quantity, props.unit, direction)
  if (next !== props.quantity) emit('change', next)
  spoken.value = [n(next, { maximumFractionDigits: QUANTITY_DECIMALS }), unitText.value]
    .filter(Boolean)
    .join(' ')
}

// "Zurücksetzen" goes away with the change, so the focus moves next to it.
function reset() {
  typed.value = null
  spoken.value = ''
  emit('reset')
  if (document.activeElement !== input.value) doneButton.value?.focus()
}

// Lifts the sheet above the keyboard on iOS (--keyboard-inset).
useKeyboardInset(
  () => input.value,
  () => true,
)

// In view when it opens at the lower edge of the sheet, and when the keyboard
// takes the lower half of the screen.
const keyboardOpen = useKeyboardOpen()
const showWhole = () => root.value?.scrollIntoView?.({ block: 'nearest' })
onMounted(showWhole)
watch(keyboardOpen, () => nextTick(showWhole))
</script>

<template>
  <!-- mousedown.prevent: a tap on a button leaves the focus in the field, so
       the keyboard does not close and move the button away under the finger. -->
  <div
    ref="root"
    class="editor"
    role="group"
    :aria-label="t('recipes.addToList.amount.group', { name: props.name })"
  >
    <div class="controls">
      <button
        type="button"
        class="step press-inset"
        :aria-label="t('recipes.addToList.amount.less')"
        @mousedown.prevent
        @click="step(-1)"
      >
        <BaseIcon name="minus" :size="20" :stroke-width="3" />
      </button>
      <label :class="['field', { 'field--unit': unitText, 'field--invalid': invalid }]">
        <input
          ref="input"
          class="input"
          type="text"
          inputmode="decimal"
          enterkeyhint="done"
          autocomplete="off"
          :value="text"
          :aria-label="t('recipes.addToList.amount.label')"
          :aria-describedby="unitText ? unitId : undefined"
          :aria-invalid="invalid || undefined"
          @input="onInput"
          @blur="typed = null"
          @keydown.enter.prevent="emit('done')"
        />
        <span v-if="unitText" :id="unitId" class="unit">{{ unitText }}</span>
      </label>
      <button
        type="button"
        class="step step--up press-sticker"
        :aria-label="t('recipes.addToList.amount.more')"
        @mousedown.prevent
        @click="step(1)"
      >
        <BaseIcon name="plus" :size="20" :stroke-width="3" />
      </button>
    </div>
    <div class="foot">
      <span class="recipe">{{
        t('recipes.addToList.amount.inRecipe', { amount: recipeAmount })
      }}</span>
      <span class="actions">
        <button v-if="changed" type="button" class="action" @mousedown.prevent @click="reset">
          {{ t('recipes.addToList.amount.reset') }}
        </button>
        <button
          ref="done"
          type="button"
          class="action action--done"
          @mousedown.prevent
          @click="emit('done')"
        >
          {{ t('recipes.addToList.amount.done') }}
        </button>
      </span>
    </div>
    <span class="sr-only" role="status">{{ spoken }}</span>
  </div>
</template>

<style scoped>
.editor {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  margin: 2px 0 0.625rem;
  /* Stops growing with the font: the room goes to the number. */
  padding: var(--space-3) min(var(--space-3), 4vw) var(--space-1-5);
  border-radius: var(--radius-md);
  background: var(--color-bg);
  container-type: inline-size;
}

.controls {
  display: flex;
  align-items: center;
  gap: var(--space-2);
}

.step {
  flex: none;
  display: grid;
  place-items: center;
  /* Stops growing where the field would get too narrow for a number. */
  width: min(var(--size-button-sm), 14vw);
  height: min(var(--size-button-sm), 14vw);
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  cursor: pointer;
}

.step--up {
  border-color: var(--color-primary-contrast);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
}

.field {
  flex: 1;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  min-height: var(--size-touch);
  padding: 0 var(--space-3);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  cursor: text;
}

.field--invalid {
  border-color: var(--color-danger);
  background: var(--color-danger-surface);
}

.field:focus-within {
  box-shadow:
    0 0 0 3px var(--color-bg),
    0 0 0 6px var(--color-focus);
}

/* Number and unit meet in the middle; without a unit the number stands there. */
.input {
  flex: 1 1 0;
  width: 100%;
  min-width: 0;
  height: var(--space-10);
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: 1.25rem;
  font-weight: var(--font-weight-black);
  font-variant-numeric: tabular-nums;
  text-align: center;
}

.input:focus-visible {
  outline: none;
}

.field--unit .input {
  text-align: right;
}

.unit {
  flex: 1 1 0;
  min-width: min-content;
  color: var(--color-text-muted);
  font-weight: var(--font-weight-heavy);
}

.foot {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  column-gap: var(--space-2);
}

.recipe {
  min-width: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
}

.actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0 var(--space-1);
  min-width: 0;
  margin-left: auto;
}

.action {
  min-height: var(--size-button-sm);
  padding: 0 var(--space-2);
  border: 0;
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
  text-decoration: underline;
  text-underline-offset: 3px;
  cursor: pointer;
}

.action--done {
  font-weight: var(--font-weight-black);
}

/* With a large font the number gets a line of its own, above the buttons. */
@container (max-width: 12rem) {
  .controls {
    flex-wrap: wrap;
    justify-content: space-between;
  }

  .field {
    order: -1;
    flex-basis: 100%;
  }

  .unit {
    flex: none;
  }

  .action {
    max-width: 100%;
    padding: 0;
    /* "Zurücksetzen" stays on one line at 200 % on 320px. */
    font-size: min(var(--font-size-sm), 13.5cqi);
    overflow-wrap: anywhere;
  }
}
</style>
