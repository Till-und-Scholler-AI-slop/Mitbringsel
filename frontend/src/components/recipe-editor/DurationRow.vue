<script setup lang="ts">
import { computed, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useDurationText } from '@/composables/useDurationText'
import { useRecipeDraft } from '@/composables/useRecipeDraft'

// How long the recipe takes, optional (design "Dauer-Zeile", proposal D
// "Minuten eintippen", #391): a small field for the minutes. Below "Dauer"
// it says "Freiwillig", from 60 minutes "= 1 Std. 30 Min.". An empty field
// is no duration, so there is nothing to add or take out. The same row on
// the phone and in the right column of the two.

// The server takes 1 to 1440 minutes (24 hours).
const MAX_MINUTES = 1440
const MAX_DIGITS = String(MAX_MINUTES).length

const { t } = useI18n()
const draft = useRecipeDraft()
const id = useId()

const minutes = computed({
  get: () => draft.content.value.durationMinutes ?? null,
  set: (value: number | null) => draft.change({ ...draft.content.value, durationMinutes: value }),
})

const durationText = useDurationText()
const hint = computed(() =>
  minutes.value === null || minutes.value < 60
    ? t('recipes.editor.duration.optional')
    : t('recipes.editor.duration.total', { value: durationText(minutes.value) }),
)

/**
 * Only digits count, without leading zeros ("0" is no duration, the server
 * would refuse it), and at most 1440. The field shows what counts: when the
 * typed text differs, it is written back, as Vue does not render again for
 * an unchanged value.
 */
function onInput(event: Event) {
  const field = event.target as HTMLInputElement
  const digits = field.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, MAX_DIGITS)
  const value = digits === '' ? null : Math.min(MAX_MINUTES, Number(digits))
  const shown = value === null ? '' : String(value)
  if (field.value !== shown) field.value = shown
  if (value !== minutes.value) minutes.value = value
}
</script>

<template>
  <div class="duration">
    <span class="text">
      <BaseIcon class="clock" name="clock" :size="22" />
      <span class="words">
        <label :for="id" class="label">{{ t('recipes.editor.duration.label') }}</label>
        <span :id="`${id}-hint`" class="note">{{ hint }}</span>
      </span>
    </span>
    <span class="entry">
      <!-- The unit first: "Dauer, 90, Min., = 1 Std. 30 Min." -->
      <input
        :id="id"
        :value="minutes ?? ''"
        type="text"
        inputmode="numeric"
        pattern="[0-9]*"
        :maxlength="MAX_DIGITS"
        autocomplete="off"
        :placeholder="t('recipes.editor.duration.placeholder')"
        :aria-describedby="`${id}-unit ${id}-hint ${id}-empty`"
        @input="onInput"
      />
      <span :id="`${id}-unit`" class="unit">{{ t('recipes.editor.duration.unit') }}</span>
      <span :id="`${id}-empty`" class="sr-only">{{ t('recipes.editor.duration.empty') }}</span>
    </span>
  </div>
</template>

<style scoped>
.duration {
  /* For the query below: the field goes under "Dauer" once both do not
     fit side by side (large fonts), but not on a 320 px phone at 100 %. */
  container-type: inline-size;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) 0.625rem;
  min-height: 4rem;
  box-sizing: border-box;
  padding: var(--space-2) 0.625rem var(--space-2) var(--space-3);
  border: var(--border-width-md) dashed var(--color-text-muted);
  border-radius: var(--radius-lg);
}

.text {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 0.625rem;
}

.clock {
  flex: none;
  color: var(--color-text-muted);
}

.words {
  min-width: 0;
  display: flex;
  flex-direction: column;
}

.label {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}

.note {
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-bold);
}

.entry {
  flex: none;
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
}

input {
  width: 4.25rem;
  height: var(--size-touch);
  box-sizing: border-box;
  padding: 0 var(--space-1-5);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-menu-item);
  background: var(--color-field);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-black);
  text-align: center;
}

input::placeholder {
  color: var(--color-text-muted);
  opacity: 1;
}

.unit {
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-heavy);
}

/* Under "Dauer", in line with it: past the clock (22 px) and its gap. */
@container (width < 16rem) {
  .entry {
    margin-left: calc(22px + 0.625rem);
  }
}
</style>
