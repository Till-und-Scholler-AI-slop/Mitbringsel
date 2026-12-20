<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

import { useDurationText } from '@/composables/useDurationText'
import type { CollectionEntry } from '@/services/recipeCollection'

import RecipeCover from './RecipeCover.vue'
import RecipeMarks from './RecipeMarks.vue'

// One recipe of the collection as a tile (board "rezepte-bereich3-meine"):
// the cover (4:3; color and letters until recipes have pictures), the
// title, "35 Min. · 4 Portionen" and the marks. One link per tile: the
// title is the link, so a screen reader hears only the title; its ::after
// covers the whole tile, so the tile is clickable everywhere.
const props = defineProps<{ entry: CollectionEntry }>()

const { t } = useI18n()
const durationText = useDurationText()

const title = computed(() => props.entry.title || t('recipes.list.untitled'))

const details = computed(() => {
  const { durationMinutes, servings } = props.entry
  const parts = durationMinutes === null ? [] : [durationText(durationMinutes)]
  parts.push(t('recipes.tile.servings', { count: servings }))
  return parts.join(' · ')
})

// A draft never saved opens the editor; a saved recipe its read page,
// which offers to go on with its draft.
const to = computed<RouteLocationRaw>(() => ({
  name: props.entry.opensEditor ? 'recipe-edit' : 'recipe',
  params: { id: props.entry.id },
}))
</script>

<template>
  <article class="tile">
    <div class="frame">
      <RecipeCover :recipe-id="entry.id" :title="entry.title" tile />
    </div>
    <div class="text">
      <h2 class="title" :class="{ 'title--untitled': !entry.title }">
        <RouterLink class="link" :to="to">{{ title }}</RouterLink>
      </h2>
      <p class="details">{{ details }}</p>
      <RecipeMarks :entry="entry" />
    </div>
  </article>
</template>

<style scoped>
.tile {
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 9px;
  color: var(--color-text);
}

/* A cover keeps its colors in both themes, like a picture: the frame
   around it is dark in both. */
.frame {
  aspect-ratio: 4 / 3;
  box-sizing: border-box;
  border: var(--border-width-md) solid var(--color-on-accent);
  border-radius: 18px;
  box-shadow: var(--shadow-sticker);
  overflow: hidden;
}

.text {
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: 3px;
  min-width: 0;
  padding: 0 3px;
}

/* At most three lines, then "…"; the full title stays in the DOM. */
.title {
  display: -webkit-box;
  -webkit-box-orient: vertical;
  -webkit-line-clamp: 3;
  line-clamp: 3;
  overflow: hidden;
  margin: 0;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-heavy);
  line-height: 1.3125rem;
  letter-spacing: -0.01em;
  overflow-wrap: break-word;
  hyphens: auto;
}

.title--untitled {
  color: var(--color-text-muted);
}

.link {
  color: inherit;
  text-decoration: none;
  outline: none;
}

/* The whole tile is the link's target area. */
.link::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: 18px;
}

.link:focus-visible::after {
  outline: 3px solid var(--color-focus);
  outline-offset: 3px;
}

.link:hover {
  text-decoration: underline;
  text-underline-offset: 3px;
}

.details {
  margin: 0;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-semibold);
  line-height: 1.0625rem;
  overflow-wrap: break-word;
}
</style>
