<script setup lang="ts">
import { useId } from 'vue'

// One section of the app settings: a small heading, an optional element
// next to it (aside, e.g. a button) and the content below. The section is a
// size container: below 15rem (a large font on the phone) the element next
// to the heading moves below it, and the content can ask the same width.
defineProps<{ title: string }>()

const titleId = useId()
</script>

<template>
  <section class="section" :aria-labelledby="titleId">
    <div class="head">
      <h2 :id="titleId" class="heading">{{ title }}</h2>
      <slot name="aside" />
    </div>
    <slot />
  </section>
</template>

<style scoped>
.section {
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  padding: var(--space-4) 1.125rem 1.125rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  box-shadow: var(--shadow-sticker);
}

.head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-2);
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

/* A narrow section, as with a large font on the phone: the heading and the
   element next to it (e.g. "Ändern") do not fit side by side, so the element
   wraps below the heading instead of sticking out of the card, and a word of
   the heading wider than the card ("DARSTELLUNG") breaks. A 320 px phone at
   100 % (about 15.5rem) keeps them side by side. */
@container (width < 15rem) {
  .head {
    flex-wrap: wrap;
  }

  .heading {
    min-width: 0;
    overflow-wrap: break-word;
    hyphens: auto;
  }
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

  .head {
    margin-bottom: 0.625rem;
  }

  .heading {
    color: var(--color-text);
    font-size: var(--font-size-lg);
    line-height: 1.4375rem;
    letter-spacing: -0.01em;
    text-transform: none;
  }
}
</style>
