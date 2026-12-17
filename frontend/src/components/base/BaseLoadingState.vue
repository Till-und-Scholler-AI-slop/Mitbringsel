<script setup lang="ts">
import BaseSpinner from '@/components/base/BaseSpinner.vue'

// A muted line with a spinner while a page or section loads its data.
defineProps<{ text: string }>()
</script>

<template>
  <p class="loading" role="status"><BaseSpinner /> {{ text }}</p>
</template>

<style scoped>
.loading {
  display: flex;
  align-items: center;
  gap: var(--space-3);
  margin: 0;
  color: var(--color-text-muted);
}
</style>
