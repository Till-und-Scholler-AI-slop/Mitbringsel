<script setup lang="ts">
import BaseIcon from '@/components/base/BaseIcon.vue'

// The bar at the bottom of the steps: the way on ("Nächster Schritt" or
// "Zum Schluss"). The slot holds what sits left of it.
defineProps<{ label: string }>()
defineEmits<{ next: [] }>()
</script>

<template>
  <div class="footer">
    <slot />
    <button type="button" class="next press-sticker" @click="$emit('next')">
      {{ label }}
      <BaseIcon name="chevronRight" :size="20" :stroke-width="2.75" />
    </button>
  </div>
</template>

<style scoped>
.footer {
  position: sticky;
  bottom: 0;
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.625rem;
  padding: 0.625rem var(--space-3) calc(0.875rem + env(safe-area-inset-bottom));
  border-top: 1.5px solid var(--color-divider);
  background: var(--color-bg);
}

.next {
  /* Below the slip button once both do not fit (large fonts). */
  flex: 1 1 10rem;
  min-width: 0;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: 3.625rem;
  box-sizing: border-box;
  padding: 0 var(--space-3);
  border: var(--border-width-md) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  box-shadow: var(--shadow-sticker);
  font: inherit;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}

/* A window low for its font size (large fonts, a phone held sideways):
   the bar would take much of its height, so it scrolls with the page. */
@media (max-height: 32rem) {
  .footer {
    position: static;
  }
}
</style>
