<script setup lang="ts">
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

// On the page of an own recipe: this device holds unsaved changes, with the
// way on into the editor.
defineProps<{ recipeId: string }>()

const { t } = useI18n()
</script>

<template>
  <div class="draft">
    <span>{{ t('recipes.read.draft') }}</span>
    <RouterLink class="resume" :to="{ name: 'recipe-edit', params: { id: recipeId } }">
      {{ t('recipes.read.resume') }}
    </RouterLink>
  </div>
</template>

<style scoped>
.draft {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-2) var(--space-3);
  padding: 0.625rem 0.625rem 0.625rem 0.875rem;
  border-radius: 1.125rem;
  background: var(--color-muted-bg);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
}

.draft span {
  flex: 1 1 10rem;
}

.resume {
  flex: none;
  display: flex;
  align-items: center;
  min-height: var(--size-touch);
  box-sizing: border-box;
  margin-left: auto;
  padding: 0 var(--space-4);
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  font-weight: var(--font-weight-black);
  text-decoration: none;
  /* Never wider than the page: at a large font on a small phone the word
     breaks (with a hyphen where the browser can). */
  max-width: 100%;
  overflow-wrap: anywhere;
  hyphens: auto;
}
</style>
