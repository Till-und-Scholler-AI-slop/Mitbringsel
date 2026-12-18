<script setup lang="ts">
import { computed } from 'vue'

import { coverColor, coverLetters } from '@/services/recipeCover'

// What a recipe without a picture shows where the picture goes (design
// boards "rezepte-weg3b-*"): a colored area with a few things drawn on it
// and two letters of the title. The color comes from the ID, so it stays
// while the title is typed. Only decoration: the title stands next to it.
// Later the picture of a recipe takes its place.
const props = defineProps<{ recipeId: string; title: string }>()

const letters = computed(() => coverLetters(props.title))
const color = computed(() => coverColor(props.recipeId))
</script>

<template>
  <div :class="['cover', `cover--${color}`]" aria-hidden="true">
    <svg
      class="art"
      viewBox="0 0 390 232"
      preserveAspectRatio="xMidYMid slice"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect
        class="shape"
        x="55"
        y="30"
        width="281"
        height="172"
        rx="30"
        transform="rotate(-5 195 116)"
      />
      <ellipse class="leaf" cx="99" cy="74" rx="14" ry="7.5" transform="rotate(24 99 74)" />
      <ellipse class="leaf" cx="287" cy="154" rx="14" ry="7.5" transform="rotate(-48 287 154)" />
      <circle class="berry" cx="299" cy="82" r="8" />
      <rect
        class="seed"
        x="83"
        y="142"
        width="18"
        height="18"
        rx="5"
        transform="rotate(22 92 151)"
      />
      <circle class="dot" cx="261" cy="60" r="6" />
    </svg>
    <span v-if="letters" class="letters">{{ letters }}</span>
  </div>
</template>

<style scoped>
.cover {
  position: relative;
  display: grid;
  place-items: center;
  /* In px like a picture: larger text does not need a larger area. */
  height: 176px;
  overflow: hidden;
  border-radius: 1.375rem;
  background: var(--cover-bg);
}

.cover--mint {
  --cover-bg: var(--color-cover-mint);
  --cover-shape: var(--color-cover-mint-shape);
  --cover-mark: var(--color-accent-mint);
}

.cover--lilac {
  --cover-bg: var(--color-cover-lilac);
  --cover-shape: var(--color-cover-lilac-shape);
  --cover-mark: var(--color-accent-lilac);
}

.cover--lemon {
  --cover-bg: var(--color-cover-lemon);
  --cover-shape: var(--color-cover-lemon-shape);
  --cover-mark: var(--color-accent-sun);
}

.cover--sky {
  --cover-bg: var(--color-cover-sky);
  --cover-shape: var(--color-cover-sky-shape);
  --cover-mark: var(--color-accent-sky);
}

.cover--melon {
  --cover-bg: var(--color-cover-melon);
  --cover-shape: var(--color-cover-melon-shape);
  --cover-mark: var(--color-accent-tomato);
}

.art {
  position: absolute;
  inset: 0;
  display: block;
  width: 100%;
  height: 100%;
}

.shape {
  fill: var(--cover-shape);
}

.leaf,
.berry,
.seed,
.dot {
  stroke: var(--color-on-accent);
  stroke-width: 2.5;
}

.leaf {
  fill: var(--color-cover-leaf);
}

.berry {
  fill: var(--color-cover-berry);
}

.seed {
  fill: var(--color-cover-seed);
}

.dot {
  fill: var(--color-accent-white);
}

.letters {
  position: relative;
  display: grid;
  place-items: center;
  min-width: 72px;
  height: 72px;
  box-sizing: border-box;
  padding: 0 var(--space-2);
  border: 3px solid var(--color-on-accent);
  border-radius: 1.25rem;
  background: var(--cover-mark);
  color: var(--color-on-accent);
  box-shadow: 0 4px 0 var(--color-on-accent);
  font-size: 31px;
  font-weight: var(--font-weight-black);
  line-height: 1;
  letter-spacing: -0.03em;
  transform: rotate(-2deg);
}
</style>
