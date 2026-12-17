<script setup lang="ts">
import BaseIcon from '@/components/base/BaseIcon.vue'

// The house in front of the household's name at the top of the household
// menu, in the sheet (BaseDialog's leading slot) and in the popover.
</script>

<template>
  <span class="house" aria-hidden="true">
    <BaseIcon name="home" :size="22" />
  </span>
</template>

<style scoped>
.house {
  flex: none;
  display: grid;
  place-items: center;
  width: 3rem;
  height: 3rem;
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-house-bg);
  color: var(--color-house-text);
}
</style>
