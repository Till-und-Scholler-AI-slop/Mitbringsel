<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { useObjectUrl } from '@/composables/useObjectUrl'
import { recipeImageUrl } from '@/services/api/recipes'
import { imageSizeFor } from '@/services/recipeImage'
import type { ShownImage } from '@/stores/recipeImages'
import type { RecipeImage, RecipeImageSize } from '@/types/api'

import RecipeCover from './RecipeCover.vue'

// The picture of a recipe (#285, ADR 0018), or its cover: as a tile of the
// collection, as the head of the recipe view, and without `size` in the
// editor. The cover always lies below and sets the size, so nothing moves:
// the picture fades in over it once it is loaded, and one that cannot be
// loaded (offline, removed meanwhile) leaves it as it is.
// `files`: an image that is only on this device, so it has no address yet
// (ShownImage of the recipes store).
const props = defineProps<{
  recipeId: string
  title: string
  image: RecipeImage | null
  files?: ShownImage['files']
  size?: 'tile' | 'head'
}>()

const { t } = useI18n()
const { online } = useOnlineStatus()

const root = useTemplateRef<HTMLElement>('root')
const photo = useTemplateRef<HTMLImageElement>('photo')
const state = ref<'loading' | 'shown' | 'failed'>('loading')

// Another recipe or another image: a new <img>, so the old picture never
// stands below the new title. Another crop of the same one only moves it.
// An image from this device is another picture once it is uploaded.
const key = computed(() => {
  const { image, files, recipeId } = props
  return image ? `${files ? 'local' : recipeId}/${image.id}` : ''
})
watch(key, () => {
  state.value = 'loading'
})

// Not loaded, perhaps for want of a connection: again once it is back.
watch(online, (now) => {
  if (now && state.value === 'failed') state.value = 'loading'
})

// Only the picture that stands here now counts: the browser goes on loading
// a replaced one, and its late 404 would hide the new picture.
function settle(event: Event, to: 'shown' | 'failed') {
  if (event.target === photo.value) state.value = to
}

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
  const { files } = props
  if (!files || !key.value || !fileSize.value) return null
  return { key: `${key.value}/${fileSize.value}`, data: files[fileSize.value], type: 'image/jpeg' }
})

const src = computed(() => {
  const { image, files, recipeId } = props
  if (!image || !fileSize.value) return null
  return files ? localUrl.value : recipeImageUrl(recipeId, image.id, fileSize.value)
})

// The browser may have it already (back from the recipe to the tiles): show
// it with the first frame instead of the cover for a moment.
watch(photo, (img) => {
  if (img?.complete && img.naturalWidth > 0) state.value = 'shown'
})

// Next to a tile stands its title, which is all a screen reader hears of it.
const alt = computed(() => {
  if (props.size === 'tile') return ''
  const title = props.title.trim()
  return title ? t('recipes.picture.alt', { title }) : t('recipes.picture.altUntitled')
})

const crop = computed(
  () =>
    props.image && {
      '--ratio': props.image.width / props.image.height,
      '--focus-x': props.image.focusX,
      '--focus-y': props.image.focusY,
      '--zoom': props.image.zoom,
    },
)
</script>

<template>
  <div ref="root" :class="['recipe-picture', size && `recipe-picture--${size}`]">
    <RecipeCover :recipe-id="recipeId" :title="title" :size="size" />
    <div v-if="src && crop && state !== 'failed'" class="frame">
      <!-- loading before src: Vue sets them in this order, and a browser may
           start with src, for every tile of the collection at once. -->
      <img
        :key="key"
        ref="photo"
        :class="['photo', { 'photo--shown': state === 'shown' }]"
        :alt="alt"
        :loading="size === 'tile' ? 'lazy' : undefined"
        :src="src"
        :style="crop"
        @load="settle($event, 'shown')"
        @error="settle($event, 'failed')"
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

/* The crop of ADR 0018: at zoom 1 the picture just fills the frame. Its
   point moves to the middle, but never so far that a side of the frame
   stays free (the first value is the picture at its right or lower edge). */
.photo {
  --width: calc(max(100cqw, 100cqh * var(--ratio)) * var(--zoom));
  --height: calc(var(--width) / var(--ratio));

  position: absolute;
  top: clamp(100cqh - var(--height), 50cqh - var(--height) * var(--focus-y), 0px);
  left: clamp(100cqw - var(--width), 50cqw - var(--width) * var(--focus-x), 0px);
  display: block;
  width: var(--width);
  height: var(--height);
  /* The small file may be a pixel off the ratio of the large one. */
  object-fit: cover;
  opacity: 0;
}

.photo--shown {
  opacity: 1;
}

@media (prefers-reduced-motion: no-preference) {
  .photo {
    transition: opacity var(--duration-picture);
  }
}
</style>
