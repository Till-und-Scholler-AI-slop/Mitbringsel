<script setup lang="ts">
import { computed, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'
import { RouterLink } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import type { IconName } from '@/components/base/icons'
import { useUnreadPause } from '@/composables/useUnreadPause'
import type { WaitingState } from '@/composables/useWaitingImage'
import type { ImageChangeKind } from '@/services/recipeImageChange'
import type { ImageConflict } from '@/stores/recipeImages'

// In the view of an own recipe: its image is not on the server yet, and what
// can be done about it (boards "rezepte-bild2-wartet", "-wartet-offline",
// "-foto-abgelehnt"). A region with a heading, not a live region: its
// buttons would be read out with it (RecipeImageWaiting says the news).
// While it is sent, stopping is the only choice; one the server refused
// cannot be tried again. Offline sending is locked (aria-disabled, so it
// can still be reached) and the text says why.
const props = defineProps<{
  recipeId: string
  state: WaitingState
  /** What the user did here. */
  kind: ImageChangeKind
  /** What the question is about; with the state "conflict". */
  conflict: ImageConflict | null
  online: boolean
  onlyInThisTab: boolean
  /** Why the last try failed, if there was one. */
  failure: string | null
}>()
const emit = defineEmits<{ retry: []; discard: []; cancel: []; look: [] }>()

const { t } = useI18n()
const headingId = useId()
const text = (key: string) => t(`recipes.waitingImage.${key}`)

// Every state has its buttons in the same place: the second tap of a double
// tap on "Erneut versuchen" would stop the sending again, and one meant for
// "Abbrechen" would start it again if it has just failed. Keys as well: the
// focus moves to the new button by itself (useWaitingImageFocus).
// immediate: the card itself comes up under a finger, too, e.g. when the
// sending is stopped on the image.
const pause = useUnreadPause(useTemplateRef<HTMLElement>('actions'))
watch(() => props.state, pause.start, { flush: 'post', immediate: true })

const isNew = computed(() => props.kind === 'new')
const locked = computed(() => !props.online)

const icon = computed<IconName>(() => {
  if (props.state === 'refused') return 'alert'
  if (props.state === 'conflict') return 'image'
  return props.state === 'waiting' && locked.value ? 'cloudOff' : 'cloudUpload'
})

// Not by `kind`: of a new image that arrived, only the crop may be open.
const conflictTitle = computed(() => {
  const mine = props.conflict?.mine.change
  if (mine === 'removed' || props.conflict?.theirs.change === 'removed') {
    return text('conflict.cardRemoved')
  }
  return text(mine === 'crop' ? 'conflict.cardCrops' : 'conflict.cardTwo')
})

const title = computed(() => {
  switch (props.state) {
    case 'sending':
      return text(isNew.value ? 'sendingImage' : 'sendingChange')
    case 'refused':
      return text(isNew.value ? 'refusedTitle' : 'refusedChangeTitle')
    case 'conflict':
      return conflictTitle.value
    default:
      return text(isNew.value ? 'imageTitle' : 'changeTitle')
  }
})

const message = computed(() => {
  switch (props.state) {
    case 'sending':
      return text('sendingText')
    case 'refused':
      return text(isNew.value ? 'refusedText' : 'refusedChangeText')
    case 'conflict':
      return text('toast.choose')
    default:
      if (locked.value) return text(isNew.value ? 'imageOffline' : 'changeOffline')
      return text(isNew.value ? 'imageText' : 'changeText')
  }
})
</script>

<template>
  <section :class="['card', `card--${state}`]" :aria-labelledby="headingId">
    <div class="head">
      <span class="icon" aria-hidden="true">
        <BaseIcon :name="icon" :size="20" :stroke-width="2.5" />
      </span>
      <div class="text">
        <h2 :id="headingId" class="title">{{ title }}</h2>
        <p>{{ message }}</p>
        <p v-if="failure && state === 'waiting' && online" class="failure">{{ failure }}</p>
        <p v-if="onlyInThisTab" class="only-here">
          {{ text(isNew ? 'onlyInThisTab' : 'changeOnlyInThisTab') }}
        </p>
      </div>
    </div>
    <div ref="actions" class="actions">
      <button v-if="state === 'sending'" type="button" class="button" @click="emit('cancel')">
        {{ text('cancel') }}
      </button>
      <button
        v-else-if="state === 'conflict'"
        type="button"
        class="button button--primary press-sticker"
        @click="emit('look')"
      >
        {{ text('conflict.look') }}
      </button>
      <template v-else>
        <RouterLink
          v-if="state === 'refused' && isNew"
          class="button button--primary press-sticker"
          :to="{ name: 'recipe-edit', params: { id: recipeId } }"
        >
          <BaseIcon name="image" :size="18" :stroke-width="2.5" />
          {{ text('chooseOther') }}
        </RouterLink>
        <button
          v-else-if="state === 'waiting'"
          type="button"
          :class="['button', { 'button--primary press-sticker': !locked }]"
          :aria-disabled="locked || undefined"
          @click="!locked && emit('retry')"
        >
          <BaseIcon :name="locked ? 'cloudOff' : 'retry'" :size="18" :stroke-width="2.5" />
          {{ text('retry') }}
        </button>
        <button type="button" class="button" @click="emit('discard')">
          {{ text('discard') }}
        </button>
      </template>
    </div>
  </section>
</template>

<style scoped>
.card {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
  padding: 0.875rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: 1.375rem;
  background: var(--color-muted-bg);
  color: var(--color-text);
  box-shadow: var(--shadow-card);
}

.card--refused {
  background: var(--color-danger-surface);
}

/* The text wraps under the icon once it would get narrower than 8.75rem
   (large fonts). */
.head {
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  gap: 0.625rem var(--space-3);
}

.icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.5rem;
  height: 2.5rem;
  box-sizing: border-box;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
}

.card--refused .icon {
  background: var(--color-accent-tomato);
}

.text {
  flex: 1 1 8.75rem;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-semibold);
  line-height: 1.1875rem;
  overflow-wrap: break-word;
  hyphens: auto;
}

.title,
.text p {
  margin: 0;
}

.title {
  font-size: 1.0625rem;
  font-weight: var(--font-weight-black);
  line-height: 1.375rem;
}

.failure {
  color: var(--color-danger-text);
  font-weight: var(--font-weight-bold);
}

.only-here {
  font-weight: var(--font-weight-heavy);
}

/* Side by side as long as both fit, else one below the other. */
.actions {
  display: flex;
  flex-wrap: wrap;
  gap: 0.625rem;
}

.button {
  flex: 1 1 auto;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: var(--space-2);
  min-height: var(--space-12);
  max-width: 100%;
  box-sizing: border-box;
  padding: 0.375rem var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: 1.5rem;
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  line-height: 1.25rem;
  text-align: center;
  text-decoration: none;
  overflow-wrap: anywhere;
  cursor: pointer;
}

.button :deep(svg) {
  flex: none;
}

.button--primary {
  flex-grow: 1.6;
  border-color: var(--color-primary-contrast);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
}

.button[aria-disabled='true'] {
  border-style: dashed;
  border-color: var(--color-text-muted);
  background: transparent;
  color: var(--color-text-muted);
  cursor: default;
}

/* Wide, the buttons are as wide as their labels. */
@media (min-width: 48rem) {
  .actions {
    padding-left: 3.25rem;
  }

  .button {
    flex-grow: 0;
    padding-inline: var(--space-5);
  }
}
</style>
