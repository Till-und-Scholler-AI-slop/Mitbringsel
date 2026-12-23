<script setup lang="ts">
import { computed } from 'vue'

// The price tag with the title over the lower edge of the picture (boards
// "rezepte-ansicht-d-*"). It is the h1 of the recipe view. A long title
// makes it grow downwards, away from the picture, in smaller letters.
const props = defineProps<{
  title: string
  /** The language of the recipe, for hyphens and screen readers. */
  lang: string
}>()

// Characters from which the letters get smaller, and smaller again; a
// title has at most 100.
const LONG_FROM = 25
const VERY_LONG_FROM = 61

const length = computed(() => {
  const characters = Array.from(props.title).length
  if (characters >= VERY_LONG_FROM) return 'very-long'
  return characters >= LONG_FROM ? 'long' : 'short'
})
</script>

<template>
  <div class="tag">
    <span class="hole" aria-hidden="true" />
    <!-- tabindex: takes the focus where the page has no better place for it. -->
    <h1 :class="['title', `title--${length}`]" :lang="lang" tabindex="-1">{{ title }}</h1>
  </div>
</template>

<style scoped>
/* Yellow with ink in both themes, like a thing on the picture. */
.tag {
  position: relative;
  display: flex;
  align-items: center;
  /* In px: with a large font the room goes to the title. */
  gap: 10px;
  width: fit-content;
  max-width: calc(100% - 20px);
  box-sizing: border-box;
  margin: -31px 10px 0;
  padding: 8px 18px 9px 12px;
  border: var(--border-width-lg) solid var(--color-on-accent);
  border-radius: 10px 24px 24px 10px;
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  box-shadow: 0 5px 0 var(--color-shadow);
  transform: rotate(-3deg);
}

/* The page shows through the hole for the string. */
.hole {
  flex: none;
  width: 14px;
  height: 14px;
  box-sizing: border-box;
  border: var(--border-width-lg) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-bg);
}

.title {
  margin: 0;
  min-width: 0;
  /* All three sizes stop growing at a share of the window, so that a word
     fits with a large font on a small phone too. */
  font-size: min(1.875rem, 10vw);
  font-weight: var(--font-weight-black);
  line-height: 1.1;
  letter-spacing: -0.03em;
  overflow-wrap: anywhere;
  hyphens: auto;
}

.title--long {
  font-size: min(1.5rem, 8vw);
  line-height: 1.15;
}

.title--very-long {
  font-size: min(1.25rem, 6.5vw);
  line-height: 1.2;
}

/* On the desktop as large as on its board, as long as the picture is wide
   enough: the parent makes it the container the sizes are a share of. */
@media (min-width: 48rem) {
  .tag {
    gap: 16px;
    margin-top: -46px;
    padding: 12px 30px 14px 20px;
    border-radius: 14px 34px 34px 14px;
    transform: rotate(-2deg);
  }

  .hole {
    width: 20px;
    height: 20px;
  }

  .title {
    font-size: min(3.125rem, 8cqi);
  }

  .title--long {
    font-size: min(2.375rem, 6.5cqi);
  }

  .title--very-long {
    font-size: min(1.875rem, 5.5cqi);
  }
}
</style>
