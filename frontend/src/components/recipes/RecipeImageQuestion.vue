<script setup lang="ts">
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import ChoiceSheet from '@/components/recipe-editor/ChoiceSheet.vue'
import DialogChoice from '@/components/recipe-editor/DialogChoice.vue'
import type { ImageChangeKind } from '@/services/recipeImageChange'
import { formatWhen } from '@/services/relativeTime'
import type { ConflictSide, ImageConflict } from '@/stores/recipeImages'

import RecipePicture from './RecipePicture.vue'

// The image was changed here and on another device (board
// "rezepte-bild2-frage-a"): both side by side, and one button for each. The
// texts follow the table "Wann gefragt wird" of the design; the cells
// without a question never get here. Closing keeps both. Offline only the
// one from this device is locked, as it has to be sent. A time is only said
// where it is known (ConflictSide).
const props = defineProps<{
  recipeId: string
  title: string
  conflict: ImageConflict
  locked: boolean
}>()
const emit = defineEmits<{ mine: []; theirs: [] }>()
const open = defineModel<boolean>('open', { required: true })

const { t, locale } = useI18n()
const text = (key: string) => t(`recipes.waitingImage.conflict.${key}`)

type Case = 'newNew' | 'newRemoved' | 'newCrop' | 'removedNew' | 'removedCrop' | 'cropCrop'

// By what was done here, then on the other device. The store never asks for
// the two cells that are the same either way; they get the nearest texts.
const CASES: Record<ImageChangeKind, Record<ImageChangeKind, Case>> = {
  new: { new: 'newNew', removed: 'newRemoved', crop: 'newCrop' },
  removed: { new: 'removedNew', removed: 'removedCrop', crop: 'removedCrop' },
  crop: { new: 'cropCrop', removed: 'cropCrop', crop: 'cropCrop' },
}

const texts = computed(() => CASES[props.conflict.mine.change][props.conflict.theirs.change])
const onlyCrops = computed(() => texts.value === 'cropCrop')

const WORDS: Record<ImageChangeKind, string> = { new: 'new', crop: 'cropped', removed: 'removed' }

function what({ change, at }: ConflictSide): string {
  const word = text(WORDS[change])
  return at ? `${word} · ${formatWhen(new Date(at), new Date(), locale.value)}` : word
}

const sides = computed(() => [
  { key: 'here', side: props.conflict.mine },
  { key: 'there', side: props.conflict.theirs },
])
</script>

<template>
  <ChoiceSheet
    v-model:open="open"
    :title="text(onlyCrops ? 'crop' : 'image')"
    :text="text(`${texts}.text`)"
    icon="image"
    tone="sun"
  >
    <!-- Only while it is open: both are large files. -->
    <div v-if="open" class="sides">
      <figure v-for="{ key, side } in sides" :key="key" class="side">
        <div :class="['frame', { 'frame--crops': onlyCrops }]">
          <RecipePicture
            :recipe-id="recipeId"
            :title="title"
            :image="side.picture.image"
            :files="side.picture.files"
            size="head"
          />
        </div>
        <figcaption>
          <span class="from">{{ text(key) }}</span>
          <span class="what">{{ what(side) }}</span>
        </figcaption>
      </figure>
    </div>
    <DialogChoice
      primary
      :locked="locked"
      :title="text(`${texts}.mine`)"
      :detail="text(locked ? 'offline' : `${texts}.mineDetail`)"
      @choose="emit('mine')"
    />
    <DialogChoice
      :title="text(`${texts}.theirs`)"
      :detail="text(`${texts}.theirsDetail`)"
      @choose="emit('theirs')"
    />
  </ChoiceSheet>
</template>

<style scoped>
/* Side by side, and one below the other where a column would get narrower
   than its words (a large font on the phone). */
.sides {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(8rem, 100%), 1fr));
  gap: var(--space-3);
}

.side {
  min-width: 0;
  margin: 0;
}

.frame {
  aspect-ratio: 172 / 214;
  /* One below the other they would fill the screen. */
  max-height: 14.5rem;
  width: 100%;
  box-sizing: border-box;
  overflow: hidden;
  border: var(--border-width-md) solid var(--color-on-accent);
  border-radius: 18px;
}

/* A crop is seen best in the shape it is used in, the one of a tile. */
.frame--crops {
  aspect-ratio: 4 / 3;
}

figcaption {
  display: flex;
  flex-direction: column;
  padding: var(--space-1-5) 2px 0;
  overflow-wrap: break-word;
}

.from {
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-black);
  line-height: 1.3125rem;
}

.what {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
}
</style>
