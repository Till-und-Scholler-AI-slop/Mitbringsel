<script setup lang="ts">
import { useI18n } from 'vue-i18n'

import RecipePicture from '@/components/recipes/RecipePicture.vue'
import type { ShownImage } from '@/stores/recipeImages'
import type { RecipeImage } from '@/types/api'

// What the picture of a recipe looks like where it is shown: as a tile of
// the collection and at the top of the recipe, with its price tag hinted at
// (design "rezepte-bild2-ausschnitt"). Both are RecipePicture, so the crop
// is the real one. Only to look at: a screen reader gets the crop from the
// sliders and the image from the editor.
defineProps<{
  recipeId: string
  title: string
  image: RecipeImage | null
  files: ShownImage['files']
  source?: ShownImage['source']
}>()

const { t } = useI18n()
</script>

<template>
  <div class="previews" aria-hidden="true">
    <div class="preview preview--tile">
      <div class="frame">
        <RecipePicture
          :recipe-id="recipeId"
          :title="title"
          :image="image"
          :files="files"
          :source="source"
          size="tile"
        />
      </div>
      <span class="caption">{{ t('recipes.editor.image.inCollection') }}</span>
    </div>
    <div class="preview preview--head">
      <div class="frame">
        <RecipePicture
          :recipe-id="recipeId"
          :title="title"
          :image="image"
          :files="files"
          :source="source"
          size="head"
        />
        <span class="tag" />
      </div>
      <span class="caption">{{ t('recipes.editor.image.inRecipe') }}</span>
    </div>
  </div>
</template>

<style scoped>
.previews {
  /* The shapes of a tile (RecipeTile) and of the head (RecipeReadView) with
     a photo: on the phone it is 236px high at 366px. */
  --tile-ratio: calc(4 / 3);
  --head-ratio: calc(366 / 236);

  display: flex;
  align-items: flex-start;
  gap: var(--space-3);
}

@media (min-width: 48rem) {
  .previews {
    --head-ratio: calc(366 / 184);
  }
}

/* The widths are shared like the ratios, so both are equally high. */
.preview {
  flex: var(--ratio) 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1);
}

.preview--tile {
  --ratio: var(--tile-ratio);
}

.preview--head {
  --ratio: var(--head-ratio);
}

/* Dark in both themes, as around the tile and the head. */
.frame {
  position: relative;
  aspect-ratio: var(--ratio);
  box-sizing: border-box;
  overflow: hidden;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: 0.875rem;
}

/* A drawing of the title (RecipeTitleTag). */
.tag {
  position: absolute;
  bottom: 6%;
  left: 5%;
  width: 45%;
  height: 13%;
  box-sizing: border-box;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: 3px 10px 10px 3px;
  background: var(--color-accent-sun);
  transform: rotate(-3deg);
}

.frame :deep(.letters) {
  min-width: 40px;
  height: 40px;
  border-width: var(--border-width-sm);
  border-radius: 11px;
  box-shadow: 0 2px 0 var(--color-on-accent);
  font-size: 16px;
}

.caption {
  color: var(--color-text-muted);
  /* Stops growing where "Sammlung" would not fit under its picture. */
  font-size: min(0.8125rem, 4.4vw);
  font-weight: var(--font-weight-heavy);
  line-height: 1.2;
  overflow-wrap: break-word;
  hyphens: auto;
}
</style>
