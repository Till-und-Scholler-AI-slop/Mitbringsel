<script setup lang="ts">
import { computed, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { coverLetters } from '@/services/recipeCover'
import type { ShownImage } from '@/stores/recipeImages'

import ImageAction from './ImageAction.vue'
import ImagePreviews from './ImagePreviews.vue'

// The first view of the sheet "Bild zum Rezept" (ImageSheet): what the
// picture looks like, and what to do with it. While a photo is made smaller
// the rows are off. A photo the browser cannot open is said at the top
// (design "rezepte-bild2-foto-unlesbar"); the picture there was stays.
const props = defineProps<{
  recipeId: string
  title: string
  shown: ShownImage
  shrinking: boolean
  problem: 'unreadable' | 'notPicture' | null
}>()
defineEmits<{ camera: []; gallery: []; crop: []; remove: [event: MouseEvent] }>()

const { t } = useI18n()
const { online } = useOnlineStatus()
// A computer ignores `capture` and would show the same file window for both.
const hasCamera = useMediaQuery('(hover: none) and (pointer: coarse)')
const root = useTemplateRef<HTMLElement>('root')

const letters = computed(() => coverLetters(props.title))
// The picture on the server may not be loadable offline, so there would be
// nothing to see while cropping it.
const cropLocked = computed(() => !online.value && props.shown.files === null)

defineExpose({ focus: () => root.value?.focus() })
</script>

<template>
  <div ref="root" class="menu" tabindex="-1">
    <div v-if="problem" class="problem" role="alert">
      <span class="badge" aria-hidden="true">
        <BaseIcon name="alert" :size="20" :stroke-width="2.5" />
      </span>
      <p class="words">
        <strong class="problem-title">{{ t(`recipes.editor.image.${problem}.title`) }}</strong>
        {{ t(`recipes.editor.image.${problem}.text`) }}
      </p>
    </div>
    <ImagePreviews
      :recipe-id="recipeId"
      :title="title"
      :image="shown.image"
      :files="shown.files"
      :source="shown.source"
    />
    <BaseLoadingState v-if="shrinking" :text="t('recipes.editor.image.shrinking')" />
    <div>
      <ImageAction
        v-if="hasCamera"
        icon="camera"
        :title="t('recipes.editor.image.camera')"
        :locked="shrinking"
        @choose="$emit('camera')"
      />
      <ImageAction
        icon="image"
        :title="hasCamera ? t('recipes.editor.image.gallery') : t('recipes.editor.image.file')"
        :locked="shrinking"
        @choose="$emit('gallery')"
      />
      <template v-if="shown.image">
        <ImageAction
          icon="crop"
          :title="t('recipes.editor.image.adjust')"
          :detail="
            cropLocked
              ? t('recipes.editor.image.adjustOffline')
              : t('recipes.editor.image.adjustDetail')
          "
          :locked="shrinking || cropLocked"
          @choose="$emit('crop')"
        />
        <ImageAction
          icon="trash"
          danger
          :title="t('recipes.editor.image.remove')"
          :detail="t('recipes.editor.image.removeDetail')"
          :locked="shrinking"
          @choose="$emit('remove', $event)"
        />
      </template>
    </div>
    <p v-if="!shown.image && !problem && !shrinking" class="without">
      <BaseIcon class="sparkle" name="sparkle" :size="20" />
      <span>{{
        letters
          ? t('recipes.editor.image.without', { letters })
          : t('recipes.editor.image.withoutUntitled')
      }}</span>
    </p>
    <p class="fine-print">{{ t('recipes.editor.image.note') }}</p>
  </div>
</template>

<style scoped>
.menu {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

/* Takes the focus when the view before it goes; nothing to press itself. */
.menu:focus {
  outline: none;
}

.problem {
  display: flex;
  gap: var(--space-3);
  padding: var(--space-3) 0.875rem;
  border: var(--border-width-md) solid var(--color-danger);
  border-radius: var(--radius-lg);
  background: var(--color-danger-surface);
}

.badge {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.25rem;
  height: 2.25rem;
  border-radius: var(--radius-full);
  background: var(--color-danger);
  color: var(--color-on-danger);
}

.words {
  min-width: 0;
  margin: 0;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
  overflow-wrap: break-word;
}

.problem-title {
  display: block;
  margin-bottom: 2px;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-black);
  line-height: 1.3125rem;
}

.without {
  display: flex;
  gap: 0.625rem;
  margin: 0;
  padding: var(--space-3) 0.875rem;
  border-radius: var(--radius-md);
  background: var(--color-bg);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
  line-height: 1.3125rem;
}

.without span {
  min-width: 0;
  overflow-wrap: break-word;
}

.sparkle {
  flex: none;
}

.fine-print {
  margin: 0;
  padding: 0 var(--space-1);
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
}
</style>
