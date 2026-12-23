<script setup lang="ts">
import { computed, onMounted, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useObjectUrl } from '@/composables/useObjectUrl'
import { recipeImageUrl } from '@/services/api/recipes'
import { imageSizeFor } from '@/services/recipeImage'
import type { ShownImage } from '@/stores/recipeImages'
import type { RecipeImage, RecipeImageSize } from '@/types/api'

import RecipeCover from './RecipeCover.vue'
import RecipePhoto from './RecipePhoto.vue'

// The picture of a recipe (#285, ADR 0018), or its cover: as a tile of the
// collection, as the head of the recipe view, and without `size` in the
// editor. The cover always lies below and sets the size, so nothing moves:
// the picture fades in over it once it is loaded, and one that cannot be
// loaded (offline, removed meanwhile) leaves it as it is.
// `files`: an image that is only on this device, so it has no address yet
// (ShownImage of the recipes store). Once it is uploaded, the one of the
// server fades in over it, instead of over the cover: it is the same
// picture, and the user sees no change.
// `source`: a copy not saved yet, whose picture is the one of the original.
const props = defineProps<{
  recipeId: string
  title: string
  image: RecipeImage | null
  files?: ShownImage['files']
  source?: ShownImage['source']
  size?: 'tile' | 'head'
}>()

const { t } = useI18n()

const root = useTemplateRef<HTMLElement>('root')

// The files last given for the image that is shown now, also once it is
// uploaded; another image drops them.
const local = shallowRef<{ id: string; files: NonNullable<ShownImage['files']> } | null>(null)
watch(
  [() => props.image?.id, () => props.files],
  ([id, files]) => {
    if (id && files) local.value = { id, files }
    else if (local.value?.id !== id) local.value = null
  },
  { immediate: true },
)

// A tile takes the small file if it is sharp enough, so it is measured
// first: once, as tiles hardly change their width. Head and editor show one
// large picture, always from the large file, so both share it.
const frame = shallowRef<{ width: number; height: number } | null>(null)
onMounted(() => {
  if (props.size !== 'tile' || !root.value) return
  frame.value = { width: root.value.offsetWidth, height: root.value.offsetHeight }
})

const fileSize = computed<RecipeImageSize | null>(() => {
  if (props.size !== 'tile') return 'large'
  if (!props.image || !frame.value) return null
  return imageSizeFor(props.image, frame.value, window.devicePixelRatio)
})

const localUrl = useObjectUrl(() => {
  if (!local.value || !fileSize.value) return null
  const { id, files } = local.value
  return { key: `${id}/${fileSize.value}`, data: files[fileSize.value], type: 'image/jpeg' }
})

const serverUrl = computed(() => {
  const { image, files, recipeId, source } = props
  if (!image || files || !fileSize.value) return null
  return source
    ? recipeImageUrl(source.recipeId, source.imageId, fileSize.value)
    : recipeImageUrl(recipeId, image.id, fileSize.value)
})

// Next to a tile stands its title, which is all a screen reader hears of it.
const alt = computed(() => {
  if (props.size === 'tile') return ''
  const title = props.title.trim()
  return title ? t('recipes.picture.alt', { title }) : t('recipes.picture.altUntitled')
})
</script>

<template>
  <div ref="root" :class="['recipe-picture', size && `recipe-picture--${size}`]">
    <RecipeCover :recipe-id="recipeId" :title="title" :size="size" />
    <div v-if="image && (localUrl || serverUrl)" class="frame">
      <RecipePhoto
        v-if="localUrl"
        :key="`local/${image.id}`"
        :src="localUrl"
        :image="image"
        :alt="alt"
        :lazy="size === 'tile'"
      />
      <!-- Over the same picture of this device it has nothing to add. -->
      <RecipePhoto
        v-if="serverUrl"
        :key="`${recipeId}/${image.id}`"
        :src="serverUrl"
        :image="image"
        :alt="localUrl ? '' : alt"
        :lazy="size === 'tile'"
      />
    </div>
  </div>
</template>

<style scoped>
/* Not just "picture": the root also gets the scoped styles of its parent,
   which may use that name (RecipeReadView). */
.recipe-picture {
  position: relative;
}

/* The parent's frame sets the size and the rounded corners. */
.recipe-picture--tile,
.recipe-picture--head {
  height: 100%;
}

/* As the cover without a size (RecipeCover). */
.frame {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: 1.375rem;
  /* Makes 100cqw and 100cqh the width and height of this frame. */
  container-type: size;
}

.recipe-picture--tile .frame,
.recipe-picture--head .frame {
  border-radius: 0;
}
</style>
