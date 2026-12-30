<script setup lang="ts">
import { useId } from 'vue'
import { useI18n } from 'vue-i18n'

import ScreenOnSwitch from '@/components/recipes/ScreenOnSwitch.vue'
import { canKeepScreenOn } from '@/composables/useWakeLock'

// "Zubereitung" of the recipe view (boards "rezepte-ansicht-d-*"): the
// steps with their numbers, which the slip names too ("Schritt 2"), and the
// switch that keeps the screen on while one cooks.
defineProps<{
  steps: string[]
  /** The language of the recipe, for screen readers. */
  lang: string
}>()

const { t } = useI18n()
const headingId = useId()
const canStayOn = canKeepScreenOn()
</script>

<template>
  <section class="method" :aria-labelledby="headingId">
    <div class="head">
      <h2 :id="headingId" class="title">{{ t('recipes.read.steps') }}</h2>
      <ScreenOnSwitch v-if="canStayOn" />
    </div>
    <!-- role: Safari drops the list without its own numbers otherwise. -->
    <ol class="steps" role="list">
      <li v-for="(text, i) in steps" :key="i" class="step">
        <span class="number">{{ i + 1 }}</span>
        <p class="text" :lang="lang">{{ text }}</p>
      </li>
    </ol>
  </section>
</template>

<style scoped>
.method {
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
  padding: 0 var(--space-1);
}

.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0 var(--space-2);
}

.title {
  min-width: 0;
  margin: 0;
  font-size: 1.375rem;
  font-weight: var(--font-weight-black);
  line-height: 1.75rem;
  letter-spacing: -0.02em;
  overflow-wrap: break-word;
  hyphens: auto;
}

.steps {
  margin: 0;
  padding: 0;
  list-style: none;
}

.step {
  display: grid;
  grid-template-columns: minmax(min(2.75rem, 14vw), auto) minmax(0, 1fr);
  column-gap: var(--space-2);
  align-items: start;
  padding: 0.875rem var(--space-1) 0.875rem 0;
}

.step + .step {
  border-top: var(--border-width-sm) dashed var(--color-dotted-line);
}

.number {
  justify-self: center;
  min-width: 1.625rem;
  padding-bottom: 1px;
  border-bottom: 5px solid var(--color-primary);
  font-size: var(--font-size-2xl);
  font-weight: var(--font-weight-black);
  line-height: 2.25rem;
  letter-spacing: -0.04em;
  text-align: center;
}

.text {
  min-width: 0;
  margin: 0;
  padding-top: 2px;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-medium);
  line-height: 1.5625rem;
  white-space: pre-line;
  overflow-wrap: break-word;
}

@media (min-width: 48rem) {
  .text {
    font-size: var(--font-size-lg);
    line-height: 1.6875rem;
  }
}
</style>
