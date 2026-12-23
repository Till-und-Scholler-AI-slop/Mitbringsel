<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink, type RouteLocationRaw } from 'vue-router'

import { useDurationText } from '@/composables/useDurationText'
import { hitRange, type CollectionEntry, type SearchHit } from '@/services/recipeCollection'
import { splitHighlight, type HighlightParts } from '@/services/suggestions'
import { useRecipesStore } from '@/stores/recipes'

import RecipeImageMark from './RecipeImageMark.vue'
import RecipeMarks from './RecipeMarks.vue'
import RecipePicture from './RecipePicture.vue'

// One recipe of the collection as a tile (board "rezepte-bereich3-meine"):
// the picture (4:3; without one a color and letters), the title,
// "35 Min. · 4 Portionen" and the marks. One link per tile: the title is the
// link, so a screen reader hears only the title; its ::after covers the
// whole tile, so the tile is clickable everywhere.
//
// A search hit (board "rezepte-bereich3-suche") is highlighted where it is:
// in the title, or else in the line "Zutat: …" with the first ingredient
// that matches. The range is mapped back onto the original text here, only
// for the tiles that are rendered (hitRange).
const props = withDefaults(
  defineProps<{
    entry: CollectionEntry
    /** Where the search found the entry (searchEntries); null without a search. */
    hit?: SearchHit | null
    /** The search that found `hit`, as typed. */
    query?: string
  }>(),
  { hit: null, query: '' },
)

const { t } = useI18n()
const recipes = useRecipesStore()
const durationText = useDurationText()

const title = computed(() => props.entry.title || t('recipes.list.untitled'))

const details = computed(() => {
  const { durationMinutes, servings } = props.entry
  const parts = durationMinutes === null ? [] : [durationText(durationMinutes)]
  parts.push(t('recipes.tile.servings', { count: servings }))
  return parts.join(' · ')
})

// An own recipe shows the image this device has not sent yet, with a mark.
// The tile of a draft has the draft's title, so it shows its image too.
// The mark is read here and not by the page: while an image is sent it is
// asked for many times a second, and only this word can change.
const picture = computed(() => {
  const { id, mine, draft, image } = props.entry
  if (!mine) return { image, files: undefined, source: undefined }
  return draft ? recipes.draftImage(id) : recipes.shownImage(id)
})
const imageMark = computed(() =>
  props.entry.mine ? (recipes.imageStatus(props.entry.id)?.mark ?? null) : null,
)

// The parts of the title or ingredient around the hit; null where the range
// cannot be mapped back (the text then shows without a highlight).
const highlight = computed<HighlightParts | null>(() => {
  const { entry, hit, query } = props
  if (!hit) return null
  const text = hit.field === 'title' ? entry.title : entry.ingredientNames[hit.index]
  return text === undefined ? null : splitHighlight(text, hitRange(entry, hit, query))
})

const titleHighlight = computed(() => (props.hit?.field === 'title' ? highlight.value : null))

// The ingredient that matched, as the line "Zutat: …" shows it.
const ingredientHit = computed(() => {
  const hit = props.hit
  if (hit?.field !== 'ingredient') return null
  const name = props.entry.ingredientNames[hit.index]
  return name === undefined ? null : { name, parts: highlight.value }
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
      <RecipePicture
        :recipe-id="entry.id"
        :title="entry.title"
        :image="picture.image"
        :files="picture.files"
        :source="picture.source"
        size="tile"
      />
    </div>
    <div class="text">
      <h2 class="title" :class="{ 'title--untitled': !entry.title }">
        <RouterLink class="link" :to="to"
          ><template v-if="titleHighlight"
            >{{ titleHighlight.before }}<mark class="hit">{{ titleHighlight.hit }}</mark
            >{{ titleHighlight.after }}</template
          ><template v-else>{{ title }}</template></RouterLink
        >
      </h2>
      <p class="details">{{ details }}</p>
      <p v-if="ingredientHit" class="ingredient">
        <!-- The space inside: the template drops it between the tags. -->
        <span class="ingredient-label">{{ `${t('recipes.tile.ingredient')} ` }}</span
        ><template v-if="ingredientHit.parts"
          >{{ ingredientHit.parts.before }}<mark class="hit">{{ ingredientHit.parts.hit }}</mark
          >{{ ingredientHit.parts.after }}</template
        ><template v-else>{{ ingredientHit.name }}</template>
      </p>
      <RecipeMarks :entry="entry" />
      <!-- Drawn on the picture, but read after the title. -->
      <RecipeImageMark v-if="imageMark" class="image-mark-place" :mark="imageMark" />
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

/* Placed against the tile, inside the frame of the picture; the tile stays
   one link, so a tap on it opens the recipe too. */
.image-mark-place {
  position: absolute;
  top: calc(7px + var(--border-width-md));
  left: calc(7px + var(--border-width-md));
  max-width: calc(100% - 2 * (7px + var(--border-width-md)));
  pointer-events: none;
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

.details,
.ingredient {
  margin: 0;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-semibold);
  line-height: 1.0625rem;
  overflow-wrap: break-word;
}
.ingredient {
  color: var(--color-text);
  line-height: 1.125rem;
}

/* Bold as in the board: the label stands out from the part of the name that
   is not marked. */
.ingredient-label {
  font-weight: var(--font-weight-heavy);
}

/* The part the search found; the same colors in both themes, like a marker. */
.hit {
  padding: 0 1px;
  border-radius: 4px;
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
}
</style>
