<script setup lang="ts">
import { computed } from 'vue'

import { coverColor, coverLetters } from '@/services/recipeCover'

// What a recipe without a picture shows where the picture goes (design
// boards "rezepte-weg3b-*"): a colored area with a few things drawn on it
// and two letters of the title. The color comes from the ID, so it stays
// while the title is typed. Only decoration: the title stands next to it.
// RecipePicture shows it, also below a picture that is still loading. As a
// tile (the recipe collection) and as the head of the recipe view it fills
// the frame its parent draws; the head keeps its lower edge free for the
// title.
const props = defineProps<{
  recipeId: string
  title: string
  size?: 'tile' | 'head'
}>()

// The cut of the drawing. In the head the card on it is less tall and
// everything sits higher (board "rezepte-ansicht-d-eigen-ohnebild").
const VIEW_BOX = '0 0 390 232'
const VIEW_BOX_HEAD = '12 40 366 184'
const CARD = { x: 55, y: 30, width: 281, height: 172 }
const CARD_HEAD = { x: 63, y: 48, width: 264, height: 136 }

const letters = computed(() => coverLetters(props.title))
const color = computed(() => coverColor(props.recipeId))
</script>

<template>
  <div :class="['cover', `cover--${color}`, size && `cover--${size}`]" aria-hidden="true">
    <svg
      class="art"
      :viewBox="size === 'head' ? VIEW_BOX_HEAD : VIEW_BOX"
      preserveAspectRatio="xMidYMid slice"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect
        class="shape"
        v-bind="size === 'head' ? CARD_HEAD : CARD"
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
  border-radius: 20px;
  background: var(--cover-mark);
  color: var(--color-on-accent);
  box-shadow: 0 4px 0 var(--color-on-accent);
  font-size: 31px;
  font-weight: var(--font-weight-black);
  line-height: 1;
  letter-spacing: -0.03em;
  transform: rotate(-2deg);
}

/* The parent's frame sets the size and the rounded corners. */
.cover--tile,
.cover--head {
  height: 100%;
  border-radius: 0;
}

.cover--tile .letters {
  min-width: 56px;
  height: 56px;
  border-width: var(--border-width-md);
  border-radius: 16px;
  box-shadow: 0 3px 0 var(--color-on-accent);
  font-size: 22px;
}

/* In the middle of the card, which sits above the middle of the head. */
.cover--head .letters {
  position: absolute;
  top: 41%;
  left: 50%;
  min-width: 88px;
  height: 88px;
  border-radius: 26px;
  box-shadow: 0 5px 0 var(--color-on-accent);
  font-size: 38px;
  transform: translate(-50%, -50%) rotate(-2deg);
}
</style>
