<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseInlineError from '@/components/base/BaseInlineError.vue'
import { useObjectUrl } from '@/composables/useObjectUrl'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { recipeImageUrl } from '@/services/api/recipes'
import { sameCrop, zoomTo } from '@/services/imageCrop'
import { CENTERED, type ImageCrop } from '@/services/recipeImageChange'
import type { ShownImage } from '@/stores/recipeImages'
import type { RecipeImage } from '@/types/api'

import CropStage from './CropStage.vue'
import CropZoom from './CropZoom.vue'
import ImagePreviews from './ImagePreviews.vue'

// Which part of the picture is shown (design "rezepte-bild2-ausschnitt"):
// the point that matters most and how close to go, with both places the
// picture is shown in below. Nothing changes before "Übernehmen". Made for
// one image: the parent gives it a :key, so another image starts afresh.
const props = defineProps<{
  recipeId: string
  title: string
  image: RecipeImage
  files: ShownImage['files']
  source?: ShownImage['source']
}>()
const emit = defineEmits<{ apply: [crop: ImageCrop]; other: [] }>()

const { t } = useI18n()
const { online } = useOnlineStatus()
const stage = useTemplateRef<InstanceType<typeof CropStage>>('stage')

// Only the three numbers: a whole image is a crop too.
const crop = ref<ImageCrop>({
  focusX: props.image.focusX,
  focusY: props.image.focusY,
  zoom: props.image.zoom,
})
const cropped = computed(() => ({ ...props.image, ...crop.value }))
const untouched = computed(() => sameCrop(crop.value, CENTERED))
const byKeys = ref(false)

const localUrl = useObjectUrl(() =>
  props.files ? { key: props.image.id, data: props.files.large, type: 'image/jpeg' } : null,
)
const src = computed(() =>
  props.files
    ? localUrl.value
    : recipeImageUrl(
        props.source?.recipeId ?? props.recipeId,
        props.source?.imageId ?? props.image.id,
        'large',
      ),
)
const failed = ref(false)
const other = useTemplateRef<InstanceType<typeof BaseButton>>('other')

// The point goes away, and the focus with it if it was there.
async function onFailed() {
  failed.value = true
  await nextTick()
  if (document.activeElement === document.body) other.value?.$el.focus()
}

// Perhaps for want of a connection: again once it is back (RecipePicture).
watch(online, (now) => {
  if (now) failed.value = false
})

function reset() {
  if (!untouched.value) crop.value = { ...CENTERED }
}

defineExpose({ focus: () => stage.value?.focus() })
</script>

<template>
  <BaseInlineError v-if="failed" boxed :text="t('recipes.editor.image.crop.failed')" />
  <template v-else>
    <CropStage
      v-if="src"
      ref="stage"
      v-model="crop"
      v-model:by-keys="byKeys"
      :src="src"
      :ratio="image.width / image.height"
      @failed="onFailed"
    />
    <div class="help">
      <p class="hint">
        {{ byKeys ? t('recipes.editor.image.crop.hintKeys') : t('recipes.editor.image.crop.hint') }}
      </p>
      <button type="button" class="reset" :aria-disabled="untouched || undefined" @click="reset">
        {{ t('recipes.editor.image.crop.reset') }}
      </button>
    </div>
    <CropZoom
      :model-value="crop.zoom"
      @update:model-value="(zoom) => (crop = zoomTo(crop, zoom))"
    />
    <ImagePreviews
      :recipe-id="recipeId"
      :title="title"
      :image="cropped"
      :files="files"
      :source="source"
    />
  </template>
  <div class="buttons">
    <BaseButton ref="other" class="button" variant="secondary" size="lg" @click="emit('other')">
      {{ t('recipes.editor.image.crop.other') }}
    </BaseButton>
    <BaseButton v-if="!failed" class="button" size="lg" @click="emit('apply', crop)">
      {{ t('recipes.editor.image.crop.apply') }}
    </BaseButton>
  </div>
</template>

<style scoped>
.help {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0 var(--space-3);
  margin-top: calc(-1 * var(--space-2));
}

/* Room for two lines, so nothing moves when the keys are named instead. */
.hint {
  flex: 1 1 9rem;
  min-width: 0;
  display: flex;
  align-items: center;
  min-height: 2lh;
  margin: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
  line-height: 1.3125rem;
}

.reset {
  flex: none;
  min-height: 44px;
  margin: 0 calc(-1 * var(--space-1));
  padding: 0 var(--space-1);
  border: 0;
  border-radius: var(--radius-sm);
  background: transparent;
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  text-decoration: underline;
  text-underline-offset: 3px;
}

.reset[aria-disabled='true'] {
  color: var(--color-text-muted);
  text-decoration-style: dotted;
  cursor: default;
}

.buttons {
  display: flex;
  flex-wrap: wrap;
  gap: var(--space-3);
}

/* Side by side as long as both words fit. */
.button {
  flex: 1 1 9.5rem;
  min-width: 0;
}
</style>
