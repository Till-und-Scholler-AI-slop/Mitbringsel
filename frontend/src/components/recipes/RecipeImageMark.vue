<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'
import type { ImageMark } from '@/stores/recipeImages'

// On the picture of an own recipe whose image is not on the server yet
// (boards "rezepte-bild2-meine", "-wartet", "-senden"): it waits, is being
// sent, or was refused. The parent places it. In the recipe view (`large`)
// it also says how far the upload is and can stop it; a tile only has the
// mark. A word and an icon each, so it does not depend on the color.
const props = withDefaults(
  defineProps<{
    mark: ImageMark
    large?: boolean
    /** Files are sent, not only a crop or a removal. */
    upload?: boolean
    /** 0 to 100; null if it is not known. */
    progress?: number | null
    cancelable?: boolean
  }>(),
  { large: false, upload: false, progress: null, cancelable: false },
)
const emit = defineEmits<{ cancel: [] }>()

const { t, locale } = useI18n()

const ICON: Record<ImageMark, IconName> = {
  imageWaits: 'clock',
  changeWaits: 'clock',
  sending: 'cloudUpload',
  refused: 'alert',
}

const sending = computed(() => props.large && props.mark === 'sending')

const text = computed(() => {
  if (!sending.value) return t(`recipes.waitingImage.mark.${props.mark}`)
  const what = t(`recipes.waitingImage.${props.upload ? 'sendingImage' : 'sendingChange'}`)
  if (props.progress === null) return what
  const format = new Intl.NumberFormat(locale.value, { style: 'percent' })
  return `${what} · ${format.format(props.progress / 100)}`
})
</script>

<template>
  <span :class="['image-mark', `image-mark--${mark}`, { 'image-mark--large': large }]">
    <span class="body">
      <span class="line">
        <BaseIcon :name="ICON[mark]" :size="large ? 17 : 14" :stroke-width="2.75" />
        <span class="text">{{ text }}</span>
      </span>
      <!-- The number says the same. -->
      <span v-if="sending && progress !== null" class="bar" aria-hidden="true">
        <span class="fill" :style="{ width: `${progress}%` }" />
      </span>
    </span>
    <button
      v-if="sending && cancelable"
      type="button"
      class="cancel"
      :aria-label="t('recipes.waitingImage.cancelLabel')"
      @click="emit('cancel')"
    >
      <BaseIcon name="close" :size="18" :stroke-width="2.75" />
    </button>
  </span>
</template>

<style scoped>
/* On a picture, so the colors are the same in both themes. */
.image-mark {
  display: inline-flex;
  align-items: center;
  box-sizing: border-box;
  min-height: 26px;
  padding: 2px 9px 2px 7px;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: 13px;
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-heavy);
  line-height: 1rem;
}

.image-mark--sending {
  background: var(--color-accent-white);
}

.image-mark--refused {
  background: var(--color-accent-tomato);
}

.body {
  flex: 1;
  min-width: 0;
}

.line {
  display: flex;
  align-items: center;
  gap: 5px;
}

.line :deep(svg) {
  flex: none;
}

.text {
  min-width: 0;
  overflow-wrap: anywhere;
  /* The number does not make the mark wider and narrower. */
  font-variant-numeric: tabular-nums;
}

.image-mark--large {
  min-height: 2rem;
  padding: 0.25rem 0.75rem 0.25rem 0.625rem;
  border-width: var(--border-width-md);
  border-radius: 1rem;
  font-size: var(--font-size-sm);
  line-height: 1.25rem;
}

.image-mark--large .line {
  gap: 0.375rem;
}

.bar {
  display: block;
  height: 5px;
  margin: 3px 0 2px;
  border-radius: var(--radius-full);
  /* Ink at a fifth, on the white of the mark. */
  background: rgb(22 24 29 / 20%);
  overflow: hidden;
}

.fill {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--color-accent-tomato);
}

.cancel {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size-touch);
  height: var(--size-touch);
  margin: -0.25rem -0.75rem -0.25rem 0;
  padding: 0;
  border: 0;
  border-radius: 1rem;
  background: transparent;
  color: inherit;
  cursor: pointer;
}

/* Dark in both themes, inside the white mark. */
.cancel:focus-visible {
  outline: 3px solid var(--color-on-accent);
  outline-offset: -5px;
}

@media (prefers-reduced-motion: no-preference) {
  .fill {
    transition: width 0.2s linear;
  }
}
</style>
