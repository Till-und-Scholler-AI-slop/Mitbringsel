<script setup lang="ts">
import { computed, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import { POINT_STEP, pointAt, visiblePart } from '@/services/imageCrop'
import type { ImageCrop } from '@/services/recipeImageChange'

// The whole photo with the point that matters most and a bright frame
// around what a tile of the collection shows (design
// "rezepte-bild2-ausschnitt"). A tap or click puts the point there, and it
// can be dragged. A finger drags only the point itself: elsewhere on the
// photo it scrolls the sheet, as the photo can fill a small phone.
//
// For the keyboard and screen readers the point is two real sliders, from
// left to right and from top to bottom. All four arrow keys work on either
// and move the focus to the one they change, so its new value is read out.
const props = defineProps<{ src: string; ratio: number }>()
const emit = defineEmits<{ failed: [] }>()
const crop = defineModel<ImageCrop>({ required: true })
/** Whether the point has the focus and shows it: then the hint names the keys. */
const byKeys = defineModel<boolean>('byKeys', { default: false })

/** The shape of a tile (RecipeTile). */
const FRAME_RATIO = 4 / 3

const { t } = useI18n()
const photo = useTemplateRef<HTMLElement>('photo')
const point = useTemplateRef<HTMLElement>('point')
const sliderX = useTemplateRef<HTMLInputElement>('sliderX')
const sliderY = useTemplateRef<HTMLInputElement>('sliderY')

const share = (value: number) => `${value * 100}%`
const frame = computed(() => {
  const part = visiblePart(props.ratio, FRAME_RATIO, crop.value)
  return {
    left: share(part.left),
    top: share(part.top),
    width: share(part.width),
    height: share(part.height),
  }
})
const place = computed(() => ({ left: share(crop.value.focusX), top: share(crop.value.focusY) }))
const percentX = computed(() => Math.round(crop.value.focusX * 100))
const percentY = computed(() => Math.round(crop.value.focusY * 100))

function moveTo(x: number, y: number) {
  crop.value = pointAt(crop.value, x, y)
}

// ---- Pointer ----

// While dragging: which pointer (a second finger may come down), and how far
// it was from the point when it took it, so the point does not jump under it.
const grip = ref<{ pointerId: number; x: number; y: number } | null>(null)
// The click after a press that was handled as a drag already.
let handled = false

function placeOf(event: MouseEvent) {
  const box = photo.value?.getBoundingClientRect()
  if (!box || box.width === 0 || box.height === 0) return null
  return { x: (event.clientX - box.left) / box.width, y: (event.clientY - box.top) / box.height }
}

function onPointerDown(event: PointerEvent) {
  if (event.button !== 0 || !event.isPrimary) return
  handled = false
  const at = placeOf(event)
  if (!at) return
  const onPoint = event.target instanceof Node && point.value?.contains(event.target)
  if (!onPoint && event.pointerType !== 'mouse') return
  handled = true
  const { pointerId } = event
  const { focusX, focusY } = crop.value
  grip.value = onPoint
    ? { pointerId, x: at.x - focusX, y: at.y - focusY }
    : { pointerId, x: 0, y: 0 }
  if (!onPoint) moveTo(at.x, at.y)
  photo.value?.setPointerCapture?.(pointerId)
}

// The browser would take the focus off the point, and the arrow keys with it.
function onMouseDown(event: MouseEvent) {
  event.preventDefault()
  sliderX.value?.focus()
}

function onPointerMove(event: PointerEvent) {
  if (event.pointerId !== grip.value?.pointerId) return
  const at = placeOf(event)
  if (at) moveTo(at.x - grip.value.x, at.y - grip.value.y)
}

function onPointerEnd(event: PointerEvent) {
  if (event.pointerId === grip.value?.pointerId) grip.value = null
}

function onClick(event: MouseEvent) {
  if (handled) return
  const at = placeOf(event)
  if (at) moveTo(at.x, at.y)
}

// ---- Keyboard ----

function onKeydown(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey) return
  const { focusX, focusY } = crop.value
  const moves: Partial<Record<string, [x: number, y: number]>> = {
    ArrowLeft: [-POINT_STEP, 0],
    ArrowRight: [POINT_STEP, 0],
    ArrowUp: [0, -POINT_STEP],
    ArrowDown: [0, POINT_STEP],
  }
  const move = moves[event.key]
  if (!move) return
  // The browser's own step would come on top, and up is "more" for it.
  event.preventDefault()
  ;(move[0] === 0 ? sliderY : sliderX).value?.focus()
  moveTo(focusX + move[0], focusY + move[1])
}

// Home, End, Page up and down, and the gestures of a screen reader.
const valueOf = (event: Event) => Number((event.target as HTMLInputElement).value) / 100

function onFocus(event: FocusEvent) {
  byKeys.value = (event.target as HTMLElement).matches(':focus-visible')
}

defineExpose({ focus: () => sliderX.value?.focus() })
</script>

<template>
  <div class="stage">
    <div
      ref="photo"
      class="photo"
      :style="{ '--ratio': ratio }"
      @pointerdown="onPointerDown"
      @pointermove="onPointerMove"
      @pointerup="onPointerEnd"
      @pointercancel="onPointerEnd"
      @mousedown="onMouseDown"
      @click="onClick"
    >
      <div class="clip">
        <img class="whole" :src="src" alt="" draggable="false" @error="emit('failed')" />
        <span class="frame" :style="frame" />
      </div>
      <div ref="point" :class="['point', { 'point--held': grip }]" :style="place">
        <input
          ref="sliderX"
          class="slider"
          type="range"
          min="0"
          max="100"
          :value="percentX"
          :aria-label="t('recipes.editor.image.crop.pointX')"
          :aria-valuetext="t('recipes.editor.image.crop.pointXValue', { percent: percentX })"
          @input="moveTo(valueOf($event), crop.focusY)"
          @keydown="onKeydown"
          @focus="onFocus"
          @blur="byKeys = false"
        />
        <input
          ref="sliderY"
          class="slider"
          type="range"
          min="0"
          max="100"
          :value="percentY"
          :aria-label="t('recipes.editor.image.crop.pointY')"
          :aria-valuetext="t('recipes.editor.image.crop.pointYValue', { percent: percentY })"
          @input="moveTo(crop.focusX, valueOf($event))"
          @keydown="onKeydown"
          @focus="onFocus"
          @blur="byKeys = false"
        />
      </div>
    </div>
  </div>
</template>

<style scoped>
/* In px like the pictures: a large font does not need a larger photo. */
.stage {
  display: flex;
  justify-content: center;
  border-radius: 1.25rem;
  background: var(--color-bg);
}

/* As wide as the sheet, but never higher than 300px, in its own shape. */
.photo {
  position: relative;
  width: min(100%, 300px * var(--ratio));
  aspect-ratio: var(--ratio);
  cursor: crosshair;
  /* No double tap to zoom the page; scrolling stays. */
  touch-action: manipulation;
  user-select: none;
  -webkit-user-select: none;
}

.clip {
  position: absolute;
  inset: 0;
  overflow: hidden;
  border-radius: 1.25rem;
}

/* The edge of the photo, above what is dimmed. */
.photo::after {
  content: '';
  position: absolute;
  inset: 0;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: 1.25rem;
  pointer-events: none;
}

.whole {
  display: block;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* White with ink around it, so it shows on every photo; the rest is dimmed. */
.frame {
  position: absolute;
  box-sizing: border-box;
  border: var(--border-width-lg) solid var(--color-accent-white);
  border-radius: 0.75rem;
  box-shadow:
    0 0 0 2px var(--color-on-accent),
    0 0 0 100vmax var(--color-crop-dim);
  pointer-events: none;
}

/* At least 44px to take hold of; the dot in it is smaller. */
.point {
  position: absolute;
  z-index: 1;
  width: 48px;
  height: 48px;
  margin: -24px 0 0 -24px;
  border-radius: var(--radius-full);
  cursor: grab;
  touch-action: none;
}

.point--held {
  cursor: grabbing;
}

.point::before {
  content: '';
  position: absolute;
  inset: 9px;
  box-sizing: border-box;
  border: var(--border-width-lg) solid var(--color-on-accent);
  border-radius: inherit;
  background: var(--color-crop-point);
  box-shadow: 0 0 0 3px var(--color-accent-white);
}

/* Blue between two white rings: it shows on every photo. */
.point:has(.slider:focus-visible)::after {
  content: '';
  position: absolute;
  inset: -3px;
  box-sizing: border-box;
  border: 5px solid var(--color-focus-on-photo);
  border-radius: inherit;
  box-shadow:
    0 0 0 2px var(--color-accent-white),
    inset 0 0 0 2px var(--color-accent-white);
}

/* Real, but not to be seen: the point shows their values and the focus. */
.slider {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  pointer-events: none;
}
</style>
