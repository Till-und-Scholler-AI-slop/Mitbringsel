<script setup lang="ts">
import { computed } from 'vue'

// The number of a step on a round sticker: each step has its own color and
// tilt, repeating after five (design boards "rezepte-weg3b-*"). Decoration:
// the heading or label next to it says the number.
const COLORS = ['sun', 'tomato', 'mint', 'sky', 'lilac'] as const
const TILTS_DEG = [-3, 2, -2, 3, -1] as const

const props = withDefaults(defineProps<{ index: number; large?: boolean }>(), { large: false })

const look = computed(() => ({
  background: `var(--color-accent-${COLORS[props.index % COLORS.length]})`,
  transform: `rotate(${TILTS_DEG[props.index % TILTS_DEG.length]}deg)`,
}))
</script>

<template>
  <span :class="['badge', { 'badge--large': large }]" :style="look" aria-hidden="true">
    {{ index + 1 }}
  </span>
</template>

<style scoped>
.badge {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.125rem;
  height: 2.125rem;
  box-sizing: border-box;
  border: var(--border-width-md) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  color: var(--color-on-accent);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
}

.badge--large {
  width: 2.375rem;
  height: 2.375rem;
  font-size: var(--font-size-md);
  box-shadow: var(--shadow-sticker);
}
</style>
