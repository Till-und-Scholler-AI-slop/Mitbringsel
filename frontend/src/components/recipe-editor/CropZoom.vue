<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { ZOOM_BUTTON_STEP, ZOOM_MAX, ZOOM_MIN, ZOOM_STEP } from '@/services/imageCrop'

// "Näher" of the crop sheet (design "rezepte-bild2-ausschnitt"): a slider
// with − and +, so nobody has to drag. At a limit the button stays
// focusable (aria-disabled), so the focus does not jump away.
const zoom = defineModel<number>({ required: true })

const { t, locale } = useI18n()
const textOf = (value: number) =>
  t('recipes.editor.image.crop.zoomValue', {
    zoom: new Intl.NumberFormat(locale.value, { maximumFractionDigits: 1 }).format(value),
  })
const text = computed(() => textOf(zoom.value))
const atMin = computed(() => zoom.value <= ZOOM_MIN)
const atMax = computed(() => zoom.value >= ZOOM_MAX)

// The slider says its value itself; after a press of − or + this does.
const said = ref('')

function step(by: number) {
  const next = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, zoom.value + by))
  if (next === zoom.value) return
  zoom.value = next
  // Not `text`: the parent has not handed the new value back yet.
  said.value = textOf(next)
}

function onInput(event: Event) {
  said.value = ''
  zoom.value = Number((event.target as HTMLInputElement).value)
}
</script>

<template>
  <div class="zoom">
    <div class="line">
      <span class="label" aria-hidden="true">{{ t('recipes.editor.image.crop.zoom') }}</span>
      <span class="value" aria-hidden="true">{{ text }}</span>
      <span class="sr-only" aria-live="polite">{{ said }}</span>
    </div>
    <div class="line">
      <button
        type="button"
        class="step press-sticker"
        :aria-label="t('recipes.editor.image.crop.zoomOut')"
        :aria-disabled="atMin || undefined"
        @click="step(-ZOOM_BUTTON_STEP)"
      >
        <BaseIcon name="minus" :size="20" :stroke-width="2.75" />
      </button>
      <input
        class="slider"
        type="range"
        :min="ZOOM_MIN"
        :max="ZOOM_MAX"
        :step="ZOOM_STEP"
        :value="zoom"
        :aria-label="t('recipes.editor.image.crop.zoom')"
        :aria-valuetext="text"
        @input="onInput"
      />
      <button
        type="button"
        class="step press-sticker"
        :aria-label="t('recipes.editor.image.crop.zoomIn')"
        :aria-disabled="atMax || undefined"
        @click="step(ZOOM_BUTTON_STEP)"
      >
        <BaseIcon name="plus" :size="20" :stroke-width="2.75" />
      </button>
    </div>
  </div>
</template>

<style scoped>
.zoom {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.line {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0 var(--space-3);
}

.line + .line {
  flex-wrap: nowrap;
}

.label,
.value {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
}

.value {
  font-variant-numeric: tabular-nums;
}

.step {
  flex: none;
  display: grid;
  place-items: center;
  /* Grows with the font, but leaves the slider its room on a small phone. */
  width: clamp(44px, 2.75rem, 16vw);
  height: clamp(44px, 2.75rem, 16vw);
  box-sizing: border-box;
  padding: 0;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-sticker);
}

.step[aria-disabled='true'] {
  opacity: 0.45;
  cursor: default;
}

.slider {
  flex: 1;
  min-width: 0;
  height: 44px;
  margin: 0;
  /* The native slider: orange would be too weak on white. */
  accent-color: var(--color-success);
  cursor: pointer;
}
</style>
