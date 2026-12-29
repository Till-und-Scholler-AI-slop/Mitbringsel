<script setup lang="ts">
import { computed, nextTick, onScopeDispose, ref, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseDialog from '@/components/base/BaseDialog.vue'
import BaseIconButton from '@/components/base/BaseIconButton.vue'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import type { ImageCrop } from '@/services/recipeImageChange'
import { shrinkPhoto, type ShrinkResult } from '@/services/shrinkPhoto'
import { useRecipesStore } from '@/stores/recipes'
import { useToastsStore } from '@/stores/toasts'

import ImageCropper from './ImageCropper.vue'
import ImageMenu from './ImageMenu.vue'

// "Bild zum Rezept" (designs "rezepte-weg3b-b1", "b4" and
// "rezepte-bild2-ausschnitt"): take or choose a photo, crop it, remove it.
//
// A photo belongs to the draft as soon as it is made smaller, and the crop
// view opens for it. So closing that view never loses a photo: one just
// taken with the camera may be nowhere else. Only the crop waits for
// "Übernehmen". Closing the sheet while the photo is made smaller drops it.
//
// At the editor's root, not in a layout: turning the device while the
// camera is open may build the other layout, and the photo would be lost.
const props = defineProps<{ saving: boolean }>()
const open = defineModel<boolean>('open', { required: true })
// Whether "Rückgängig" is on offer after the image was removed. It goes away
// with this sheet, so the editor is not replaced meanwhile (RecipeEditor).
const undoable = defineModel<boolean>('undoable', { default: false })

const { t } = useI18n()
const recipes = useRecipesStore()
const toasts = useToastsStore()
const draft = useRecipeDraft()
const shown = computed(() => draft.image.value)
const title = computed(() => draft.content.value.title)

const cropping = ref(false)
const shrinking = ref(false)
const problem = ref<Exclude<ShrinkResult['kind'], 'ok'> | null>(null)
const dialog = useTemplateRef<InstanceType<typeof BaseDialog>>('dialog')
const cropper = useTemplateRef<InstanceType<typeof ImageCropper>>('cropper')
const menu = useTemplateRef<InstanceType<typeof ImageMenu>>('menu')
const gallery = useTemplateRef<HTMLInputElement>('gallery')
const camera = useTemplateRef<HTMLInputElement>('camera')

const cropView = computed(() => cropping.value && shown.value.image !== null)

// Removed or replaced elsewhere while its crop is open: that crop is for
// nothing. sync: a photo chosen here opens its own crop right after.
watch(
  () => shown.value.image?.id,
  () => cropping.value && void toMenu(),
  { flush: 'sync' },
)

// Counts what the user started; the photo of an earlier one is dropped.
let attempt = 0

function start() {
  attempt++
  shrinking.value = false
  problem.value = null
  cropping.value = false
}
watch(open, start)
onScopeDispose(() => attempt++)

async function onFile(event: Event) {
  const input = event.target as HTMLInputElement
  const file = input.files?.[0]
  // Or choosing the same photo again would be no change.
  input.value = ''
  if (!file || !open.value) return
  start()
  const mine = attempt
  shrinking.value = true
  await showFromTop(() => menu.value?.focus())
  const result = await shrinkPhoto(file)
  if (mine !== attempt) return
  shrinking.value = false
  if (result.kind !== 'ok') {
    problem.value = result.kind
    return
  }
  // No draft any more (thrown away in another tab): nothing to choose for.
  if (!recipes.chooseImage(draft.id, result.photo)) return void (open.value = false)
  closeUndo()
  await toCrop()
}

// What had the focus goes away with its view. The new view shows its title
// first: the focus by itself would scroll the point into the middle.
async function showFromTop(focus: () => void) {
  await nextTick()
  focus()
  dialog.value?.scrollToTop()
}

async function toCrop() {
  problem.value = null
  cropping.value = true
  await showFromTop(() => cropper.value?.focus())
}

async function toMenu() {
  cropping.value = false
  await showFromTop(() => menu.value?.focus())
}

function apply(crop: ImageCrop) {
  recipes.cropImage(draft.id, crop)
  open.value = false
}

// ---- Remove, with a way back ----

let undoToast: number | null = null

// `event.detail` is 0 for Enter or Space: then the focus moves to
// "Rückgängig", as for a deleted step (StepEditor). Toasts take the focus
// only without an open dialog (AppToasts), so the sheet closes first.
async function remove(event: MouseEvent) {
  closeUndo()
  const undo = recipes.removeImageWithUndo(draft.id)
  // Before the sheet closes: that is when the editor may be replaced.
  undoable.value = undo !== null
  open.value = false
  if (!undo) return
  await nextTick()
  undoToast = toasts.show({
    kind: 'success',
    icon: 'trash',
    text: t('recipes.editor.image.removed'),
    actionLabel: t('recipes.editor.image.undo'),
    focusAction: event.detail === 0,
    // Not there in the steps view of the phone.
    focusAfterAction: () => document.querySelector<HTMLElement>('[data-editor-picture]'),
    onEnd: (reason) => {
      undoToast = null
      if (reason === 'action') undo()
      undoable.value = false
    },
  })
}

// Not once there is another photo, while the draft is being sent, nor once
// the editor is gone: it would do nothing or change a draft nobody sees.
function closeUndo() {
  if (undoToast !== null) toasts.close(undoToast)
}
watch(
  () => props.saving,
  (saving) => saving && closeUndo(),
)
onScopeDispose(closeUndo)

// JPEG, PNG and WebP only: then Safari turns the photos of an iPhone (HEIC)
// into JPEG itself (ADR 0018).
const ACCEPT = 'image/jpeg,image/png,image/webp'
</script>

<template>
  <BaseDialog
    ref="dialog"
    v-model:open="open"
    :title="cropView ? t('recipes.editor.image.crop.title') : t('recipes.editor.image.title')"
    :step="cropView"
    :close-label="cropView ? t('recipes.editor.image.crop.close') : undefined"
  >
    <template v-if="cropView" #leading>
      <BaseIconButton
        icon="chevronLeft"
        :label="t('recipes.editor.image.crop.back')"
        @click="toMenu"
      />
    </template>
    <template v-if="open">
      <ImageCropper
        v-if="cropView && shown.image"
        :key="shown.image.id"
        ref="cropper"
        :recipe-id="draft.id"
        :title="title"
        :image="shown.image"
        :files="shown.files"
        :source="shown.source"
        @apply="apply"
        @other="gallery?.click()"
      />
      <ImageMenu
        v-else
        ref="menu"
        :recipe-id="draft.id"
        :title="title"
        :shown="shown"
        :shrinking="shrinking"
        :problem="problem"
        @camera="camera?.click()"
        @gallery="gallery?.click()"
        @crop="toCrop"
        @remove="remove"
      />
    </template>
    <input
      ref="camera"
      type="file"
      :accept="ACCEPT"
      capture="environment"
      hidden
      @change="onFile"
    />
    <input ref="gallery" type="file" :accept="ACCEPT" hidden @change="onFile" />
  </BaseDialog>
</template>
