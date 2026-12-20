<script setup lang="ts">
import { computed, ref, useId } from 'vue'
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

// The digits as typed, while the field has focus. Leading zeros stay, so
// the text does not move under the caret: "105" with the 1 deleted is "05",
// and a 2 typed there makes 205, not 52. `null` when not typing.
const typed = ref<string | null>(null)
const shown = computed(() => typed.value ?? (minutes.value === null ? '' : String(minutes.value)))

/**
 * Only digits count. A typed non-digit goes away and the caret stays where
 * it was (writing `value` would put it at the end). The minutes are the
 * number, at most 1440; "0" is no duration, the server would refuse it.
 */
function onInput(event: Event) {
  const field = event.target as HTMLInputElement
  const text = field.value
  const digits = text.replace(/\D/g, '').slice(0, MAX_DIGITS)
  if (digits !== text) {
    const caret = field.selectionStart ?? text.length
    const kept = text.slice(0, caret).replace(/\D/g, '').length
    // Written by hand: when only a letter came in, `typed` stays the same
    // and Vue does not render the field again.
    field.value = digits
    const at = Math.min(kept, digits.length)
    field.setSelectionRange(at, at)
  }
  typed.value = digits
  const value = Number(digits) === 0 ? null : Math.min(MAX_MINUTES, Number(digits))
  if (value !== minutes.value) minutes.value = value
}

/** On leaving, the field shows what counts: "05" is 5, "0" empty, "2000" 1440. */
function onSettle(event: Event) {
  typed.value = null
  const field = event.target as HTMLInputElement
  if (field.value !== shown.value) field.value = shown.value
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
        :value="shown"
        type="text"
        inputmode="numeric"
        pattern="[0-9]*"
        :maxlength="MAX_DIGITS"
        autocomplete="off"
        :placeholder="t('recipes.editor.duration.placeholder')"
        :aria-describedby="`${id}-unit ${id}-hint ${id}-empty`"
        @input="onInput"
        @change="onSettle"
        @blur="onSettle"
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
  /* May shrink, so "Min." wraps under the field rather than out of the
     frame (320 px at 200 %). */
  flex: 0 1 auto;
  min-width: 0;
  display: flex;
  flex-wrap: wrap;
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
