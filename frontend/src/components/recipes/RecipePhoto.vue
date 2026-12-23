<script setup lang="ts">
import { computed, ref, useTemplateRef, watch } from 'vue'

import { useOnlineStatus } from '@/composables/useOnlineStatus'
import type { RecipeImage } from '@/types/api'

// One picture in the frame of RecipePicture, which makes the frame a size
// container. It fades in once it is loaded; one that cannot be loaded shows
// nothing, so what lies below it stays. The parent gives another picture
// another `key`: a new <img>, so an old one never stands in its place.
const props = defineProps<{
  src: string
  /** Size and crop: another crop of the same picture only moves it. */
  image: RecipeImage
  alt: string
  lazy: boolean
}>()

const { online } = useOnlineStatus()
const photo = useTemplateRef<HTMLImageElement>('photo')
const state = ref<'loading' | 'shown' | 'failed'>('loading')

// Not loaded, perhaps for want of a connection: again once it is back.
watch(online, (now) => {
  if (now && state.value === 'failed') state.value = 'loading'
})

// The browser may have it already (back from the recipe to the tiles): show
// it with the first frame instead of the cover for a moment.
watch(photo, (img) => {
  if (img?.complete && img.naturalWidth > 0) state.value = 'shown'
})

const crop = computed(() => ({
  '--ratio': props.image.width / props.image.height,
  '--focus-x': props.image.focusX,
  '--focus-y': props.image.focusY,
  '--zoom': props.image.zoom,
}))
</script>

<template>
  <!-- loading before src: Vue sets them in this order, and a browser may
       start with src, for every tile of the collection at once. -->
  <img
    v-if="state !== 'failed'"
    ref="photo"
    :class="['photo', { 'photo--shown': state === 'shown' }]"
    :alt="alt"
    :loading="lazy ? 'lazy' : undefined"
    :src="src"
    :style="crop"
    @load="state = 'shown'"
    @error="state = 'failed'"
  />
</template>

<style scoped>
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
