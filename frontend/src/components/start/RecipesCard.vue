<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'

// The way to the recipes on the start page, below the households: a plain
// card until the recipes get their own place in the navigation (#285).
const { t } = useI18n()
</script>

<template>
  <RouterLink
    class="recipes-card press-sticker"
    :to="{ name: 'recipes' }"
    :aria-label="t('start.recipes.label')"
  >
    <span class="icon" aria-hidden="true"><BaseIcon name="chefHat" :size="22" /></span>
    <span class="text" aria-hidden="true">
      <span class="name">{{ t('start.recipes.title') }}</span>
      <span class="description">{{ t('start.recipes.description') }}</span>
    </span>
    <BaseIcon class="chevron" name="chevronRight" :size="22" :stroke-width="2.75" />
  </RouterLink>
</template>

<style scoped>
/* Like the head of a household card (GroupCard). */
.recipes-card {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  padding: var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: 1.375rem;
  background: var(--color-surface);
  color: var(--color-text);
  text-decoration: none;
  box-shadow: var(--shadow-sticker);
}

.recipes-card:hover {
  transform: translateY(-2px);
}

.icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  border-radius: var(--radius-full);
  background: var(--color-accent-lilac);
  color: var(--color-on-accent);
}

.text {
  flex: 1;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 1px;
}

.name {
  font-size: 1.25rem;
  font-weight: var(--font-weight-black);
  line-height: 1.5625rem;
  letter-spacing: -0.01em;
  overflow-wrap: anywhere;
}

.description {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
}

.chevron {
  flex: none;
}

/* A narrow window, as with a large font on the phone: the text has a line of
   its own, icon and arrow stand above it, as in a household card. */
@media (width < 18rem) {
  .recipes-card {
    flex-wrap: wrap;
    justify-content: space-between;
  }

  .text {
    order: 1;
    flex-basis: 100%;
  }
}
</style>
