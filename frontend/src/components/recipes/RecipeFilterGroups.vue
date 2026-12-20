<script setup lang="ts">
import { computed, nextTick, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { CLASSIFY_GROUPS, type ClassifyKey } from '@/services/recipeClassify'
import {
  FILTER_GROUPS,
  INGREDIENT_TERM_MAX_LENGTH,
  INGREDIENT_TERMS_MAX,
  TIME_STEPS,
  activeChips,
  addIngredientTerm,
  hasIngredientTerm,
  toggleFilterTime,
  toggleFilterValue,
  withoutChip,
  type FilterChip,
  type FilterGroupKey,
  type FilterValue,
  type IngredientList,
  type RecipeFilter,
} from '@/services/recipeFilter'

import { filterChipKey, useFilterChipText } from './useFilterChipText'

// The groups of the filter (board "rezepte-bereich3-filter-sheet"): one
// fieldset per group with its rule in the legend, the values as toggle
// buttons (aria-pressed, as in ClassifyDialog), then the ingredients: a
// field with "Muss rein" and "Darf nicht rein" and the terms chosen. It
// changes the filter it is given at once; the sheet hands it a copy.

const filter = defineModel<RecipeFilter>({ required: true })

const { t } = useI18n()
const chipText = useFilterChipText()
const termsId = useId()

// The rule of a group, where the board names one.
const HINTS: Partial<Record<FilterGroupKey, string>> = {
  diets: 'recipes.filter.hint.diets',
  course: 'recipes.filter.hint.course',
  time: 'recipes.filter.hint.time',
  seasons: 'recipes.filter.hint.seasons',
}

interface Option {
  key: string
  text: string
  pressed: boolean
  toggle: () => void
}

function classificationOptions(key: ClassifyKey): Option[] {
  const group = CLASSIFY_GROUPS.find((g) => g.key === key)!
  const chosen: readonly string[] = filter.value[key]
  const values: readonly FilterValue<ClassifyKey>[] = group.values
  return values.map((value) => ({
    key: value,
    text: t(`recipes.tags.${key}.${value}`),
    pressed: chosen.includes(value),
    toggle: () => (filter.value = toggleFilterValue(filter.value, key, value)),
  }))
}

const groups = computed(() =>
  FILTER_GROUPS.map((key) => ({
    key,
    label: key === 'time' ? t('recipes.filter.time') : t(`recipes.tags.${key}.label`),
    hint: HINTS[key] ? t(HINTS[key]) : '',
    options:
      key === 'time'
        ? TIME_STEPS.map((step) => ({
            key: String(step),
            text: t('recipes.filter.timeStep', { minutes: step }),
            pressed: filter.value.time === step,
            toggle: () => (filter.value = toggleFilterTime(filter.value, step)),
          }))
        : classificationOptions(key),
  })),
)

// ---- Ingredients ----

const term = ref('')
const input = ref<HTMLInputElement | null>(null)
const termList = ref<HTMLElement | null>(null)

const terms = computed(() =>
  activeChips(filter.value).filter(
    (chip): chip is Extract<FilterChip, { kind: IngredientList }> =>
      chip.kind === 'include' || chip.kind === 'exclude',
  ),
)
const full = computed(
  () => filter.value.include.length + filter.value.exclude.length >= INGREDIENT_TERMS_MAX,
)

// Said once when an add is refused because the lists are full: the hint
// at the field and the buttons is only read when they take the focus.
const refused = ref('')

// The field empties once the term is in, also when its list has it
// already. A refused one (blank, the lists are full) stays, so nothing
// typed is lost.
async function add(list: IngredientList) {
  // Empty first, so a second refusal is said again.
  refused.value = ''
  const next = addIngredientTerm(filter.value, list, term.value)
  if (next !== filter.value) {
    filter.value = next
    term.value = ''
  } else if (hasIngredientTerm(filter.value, list, term.value)) {
    term.value = ''
  } else if (full.value && term.value.trim() !== '') {
    await nextTick()
    refused.value = t('recipes.filter.termsMax', { max: INGREDIENT_TERMS_MAX })
  }
}

// Enter adds to "Muss rein", but not while an IME still composes the
// characters: there Enter confirms them.
function onEnter(event: KeyboardEvent) {
  if (event.isComposing) return
  event.preventDefault()
  void add('include')
}

// The focus goes to the term that takes its place, else back to the field.
async function remove(chip: FilterChip, index: number) {
  filter.value = withoutChip(filter.value, chip)
  await nextTick()
  const next = termList.value?.querySelectorAll<HTMLButtonElement>('.term')[index]
  if (next) next.focus()
  else input.value?.focus()
}
</script>

<template>
  <div class="filter-groups">
    <fieldset v-for="group in groups" :key="group.key" class="group">
      <legend class="legend">
        <span class="legend-title">{{ group.label }}</span>
        <span v-if="group.hint" class="hint">{{ group.hint }}</span>
      </legend>
      <div class="options">
        <button
          v-for="option in group.options"
          :key="option.key"
          type="button"
          class="option"
          :aria-pressed="option.pressed"
          @click="option.toggle"
        >
          <BaseIcon v-if="option.pressed" name="check" :size="16" :stroke-width="3" />
          {{ option.text }}
        </button>
      </div>
    </fieldset>

    <fieldset class="group">
      <legend class="legend">
        <span class="legend-title">{{ t('recipes.filter.ingredients') }}</span>
        <span class="hint">{{ t('recipes.filter.hint.ingredients') }}</span>
      </legend>
      <div class="ingredients">
        <label class="field">
          <input
            ref="input"
            v-model="term"
            class="input"
            type="text"
            enterkeyhint="done"
            autocomplete="off"
            :maxlength="INGREDIENT_TERM_MAX_LENGTH"
            :aria-label="t('recipes.filter.ingredient')"
            :aria-describedby="full ? termsId : undefined"
            :placeholder="t('recipes.filter.ingredientPlaceholder')"
            @keydown.enter="onEnter"
          />
        </label>
        <div class="term-buttons">
          <button
            type="button"
            class="add add--include"
            :aria-describedby="full ? termsId : undefined"
            @click="add('include')"
          >
            <BaseIcon name="plus" :size="16" :stroke-width="2.75" />
            {{ t('recipes.filter.include') }}
          </button>
          <button
            type="button"
            class="add add--exclude"
            :aria-describedby="full ? termsId : undefined"
            @click="add('exclude')"
          >
            <BaseIcon name="minus" :size="16" :stroke-width="2.75" />
            {{ t('recipes.filter.exclude') }}
          </button>
        </div>
        <p v-if="full" :id="termsId" class="limit">
          {{ t('recipes.filter.termsMax', { max: INGREDIENT_TERMS_MAX }) }}
        </p>
        <p class="sr-only" role="status">{{ refused }}</p>
        <ul v-if="terms.length > 0" ref="termList" class="terms">
          <li v-for="(chip, index) in terms" :key="filterChipKey(chip)">
            <button
              type="button"
              :class="['term', `term--${chip.kind}`]"
              :aria-label="t('recipes.filter.removeTerm', { chip: chipText(chip) })"
              @click="remove(chip, index)"
            >
              <span class="term-text">{{ chipText(chip) }}</span>
              <BaseIcon name="close" :size="16" :stroke-width="3" />
            </button>
          </li>
        </ul>
      </div>
    </fieldset>
  </div>
</template>

<style scoped>
.filter-groups {
  display: flex;
  flex-direction: column;
  gap: var(--space-6);
}

.group {
  min-width: 0;
  margin: 0;
  padding: 0;
  border: 0;
}

/* Title and rule on one line where they fit, the rule below where not. */
.legend {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 2px 10px;
  margin-bottom: 10px;
  padding: 0;
}

.legend-title {
  font-size: 1.0625rem;
  font-weight: var(--font-weight-black);
  line-height: 1.375rem;
}

.hint {
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-semibold);
  line-height: 1.0625rem;
}

.options,
.terms {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
  margin: 0;
  padding: 0;
  list-style: none;
}

.terms > li {
  min-width: 0;
  max-width: 100%;
}

.option,
.add,
.term {
  display: inline-flex;
  align-items: center;
  gap: var(--space-1-5);
  min-height: 2.75rem;
  max-width: 100%;
  box-sizing: border-box;
  padding: var(--space-1) 0.875rem;
  border: var(--border-width-sm) solid var(--color-border);
  /* A pill on one line; on several lines (a long term, large text) the
     corners stay this round instead of cutting into the text. */
  border-radius: calc(2.75rem / 2);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
  line-height: 1.25rem;
  text-align: left;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.option svg,
.add svg,
.term svg {
  flex: none;
}

.option[aria-pressed='true'] {
  border-color: var(--color-selected-bg);
  background: var(--color-selected-bg);
  color: var(--color-selected-text);
}

.ingredients {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.field {
  display: flex;
  align-items: center;
  min-height: 3.125rem;
  box-sizing: border-box;
  padding: 0 var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-bg);
  color: var(--color-text);
  cursor: text;
}

.field:focus-within {
  box-shadow:
    0 0 0 3px var(--color-surface),
    0 0 0 6px var(--color-focus);
}

.input {
  flex: 1;
  min-width: 0;
  min-height: 44px;
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: inherit;
  font: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-semibold);
}

.input:focus-visible {
  outline: none;
}

.input::placeholder {
  color: var(--color-text-muted);
  opacity: 1;
}

.term-buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-2);
}

.add {
  flex: 1 1 8.125rem;
  justify-content: center;
  gap: var(--space-1);
  /* Narrower than the options, so "Darf nicht rein" keeps one line next
     to "Muss rein" on a 390px phone. */
  padding-inline: 10px;
  text-align: center;
}

/* The accents stay the same in both themes; text on them is ink. */
.add--include,
.term--include {
  background: var(--color-accent-mint);
  color: var(--color-on-accent);
}

.add--exclude,
.term--exclude {
  background: var(--color-accent-peach);
  color: var(--color-on-accent);
}

.term {
  padding-right: 0.625rem;
}

.term-text {
  min-width: 0;
}

.limit {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.25rem;
}
</style>
