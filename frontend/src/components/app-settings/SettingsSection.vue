<script setup lang="ts">
import { useId } from 'vue'

defineProps<{ title: string }>()

const titleId = useId()
</script>

<template>
  <section class="section" :aria-labelledby="titleId">
    <h2 :id="titleId" class="heading">{{ title }}</h2>
    <slot />
  </section>
</template>

<style scoped>
.section {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  padding: var(--space-4) 1.125rem 1.125rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-sticker);
}

.heading {
  margin: 0;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  line-height: 1.125rem;
  font-weight: var(--font-weight-black);
  letter-spacing: 0.04em;
  text-transform: uppercase;
}

/* Matches DESKTOP_SETTINGS_QUERY in components/app-settings/sections.ts. */
@media (min-width: 48rem) {
  .section {
    gap: 0;
    padding: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    box-shadow: none;
  }

  .heading {
    margin-bottom: 0.625rem;
    color: var(--color-text);
    font-size: var(--font-size-lg);
    line-height: 1.4375rem;
    letter-spacing: -0.01em;
    text-transform: none;
  }
}
</style>
