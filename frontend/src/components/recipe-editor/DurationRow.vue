<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseStepper from '@/components/base/BaseStepper.vue'
import { useDurationText } from '@/composables/useDurationText'
import { useRecipeDraft } from '@/composables/useRecipeDraft'

// How long the recipe takes, optional (design "rezepte-weg3b-c5", without
// the guess from the steps of a7): "+ Dauer" starts at 30 minutes, −/+ go
// in steps of 5, "weglassen" takes it out again. The focus goes with it, so
// it is not lost when its button goes away. `narrow` (the right column of
// the two, design "rezepte-weg3b-d7"): the value stands in the label,
// "Dauer: 35 Min.", and only −/+ next to it, so nothing is squeezed.
defineProps<{ narrow?: boolean }>()

/** Where "+ Dauer" starts. */
const START_MINUTES = 30
const STEP_MINUTES = 5
// The server takes 1 to 1440 minutes; the steps keep to whole 5 minutes.
const MIN_MINUTES = 5
const MAX_MINUTES = 1440

const { t } = useI18n()
const draft = useRecipeDraft()
const row = useTemplateRef<HTMLElement>('row')

const minutes = computed({
  get: () => draft.content.value.durationMinutes ?? null,
  set: (value: number | null) => draft.change({ ...draft.content.value, durationMinutes: value }),
})

const durationText = useDurationText()
const text = computed(() => durationText(minutes.value ?? 0))

async function set(value: number | null, focus: string) {
  minutes.value = value
  await nextTick()
  row.value?.querySelector<HTMLElement>(focus)?.focus()
}
</script>

<template>
  <section ref="row" class="duration">
    <BaseIcon class="clock" name="clock" :size="22" />
    <template v-if="minutes === null">
      <h3 class="label">
        {{ t('recipes.editor.duration.label') }}
        <span class="optional">{{ t('recipes.editor.duration.optional') }}</span>
      </h3>
      <button
        type="button"
        class="add"
        :aria-label="t('recipes.editor.duration.addLabel')"
        @click="set(START_MINUTES, '.stepper button:last-of-type')"
      >
        <BaseIcon name="plus" :size="18" :stroke-width="2.75" />
        {{ t('recipes.editor.duration.add') }}
      </button>
    </template>
    <template v-else>
      <div class="text">
        <h3 class="label">
          {{
            narrow
              ? t('recipes.editor.duration.labelWithValue', { value: text })
              : t('recipes.editor.duration.label')
          }}
        </h3>
        <button
          type="button"
          class="clear"
          :aria-label="t('recipes.editor.duration.clearLabel')"
          @click="set(null, '.add')"
        >
          {{ t('recipes.editor.duration.clear') }}
        </button>
      </div>
      <BaseStepper
        :model-value="minutes"
        :label="t('recipes.editor.duration.label')"
        :decrease-label="t('recipes.editor.duration.less')"
        :increase-label="t('recipes.editor.duration.more')"
        :min="MIN_MINUTES"
        :max="MAX_MINUTES"
        :step="STEP_MINUTES"
        :value-text="text"
        :value-hidden="narrow"
        @update:model-value="minutes = $event"
      />
    </template>
  </section>
</template>

<style scoped>
.duration {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  min-height: 4.5rem;
  box-sizing: border-box;
  padding: var(--space-2) var(--space-3);
  border: var(--border-width-md) dashed var(--color-text-muted);
  border-radius: var(--radius-lg);
}

.clock {
  flex: none;
}

.text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
}

.label {
  flex: 1;
  margin: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
}

.optional {
  margin-left: var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-bold);
}

.add {
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  min-height: var(--size-touch);
  box-sizing: border-box;
  padding: 0 var(--space-4) 0 var(--space-3);
  border: var(--border-width-md) dashed var(--color-border);
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}

.clear {
  min-height: var(--size-touch);
  margin: calc(var(--space-2) * -1) 0;
  padding: 0;
  border: 0;
  background: transparent;
  color: var(--color-success);
  font: inherit;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-black);
  text-decoration: underline;
  cursor: pointer;
}
</style>
