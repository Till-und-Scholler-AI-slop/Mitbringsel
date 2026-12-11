<script setup lang="ts">
defineProps<{
  title: string
  description?: string
  labelFor?: string
  labelId?: string
  descriptionId?: string
}>()
</script>

<template>
  <div class="row">
    <div class="copy">
      <label v-if="labelFor" :id="labelId" :for="labelFor" class="title">{{ title }}</label>
      <span v-else :id="labelId" class="title">{{ title }}</span>
      <span v-if="description" :id="descriptionId" class="description">{{ description }}</span>
    </div>
    <div class="control">
      <slot />
    </div>
  </div>
</template>

<style scoped>
.row {
  display: flex;
  flex-direction: column;
  align-items: stretch;
  justify-content: space-between;
  gap: var(--space-3);
  padding: 0.875rem 0 0;
  border-top: 1.5px solid var(--color-divider);
}

.copy {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 2px;
}

.title {
  color: var(--color-text);
  font-size: var(--font-size-md);
  line-height: 1.3125rem;
  font-weight: var(--font-weight-heavy);
}

.description {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.1875rem;
  font-weight: var(--font-weight-medium);
}

.control {
  flex: none;
}

/* Matches DESKTOP_SETTINGS_QUERY in components/app-settings/sections.ts. */
@media (min-width: 48rem) {
  .row {
    flex-direction: row;
    flex-wrap: wrap;
    align-items: center;
    gap: var(--space-2) var(--space-6);
    padding: var(--space-4) 0;
  }
}
</style>
