<script setup lang="ts">
import { computed, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import ConfirmDialog from '@/components/settings/ConfirmDialog.vue'
import { useErrorText } from '@/composables/useErrorMessage'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import type { WaitingImage } from '@/composables/useWaitingImage'
import type { ImageConflict } from '@/stores/recipeImages'
import type { Recipe } from '@/types/api'

import RecipeImageCard from './RecipeImageCard.vue'
import RecipeImageQuestion from './RecipeImageQuestion.vue'

// The image of an own recipe that is not on the server yet: the card, its
// two questions, and what a screen reader hears of the news. Always there
// for an own recipe, as a live region only speaks if it was there before.
const props = defineProps<{ recipe: Recipe; waiting: WaitingImage }>()

const { t } = useI18n()
const { online } = useOnlineStatus()
const errorText = useErrorText()
const root = useTemplateRef<HTMLElement>('root')

const { status, kind, pointless, state, asking, discarding, outcome, failure } = props.waiting

const failureText = computed(() => failure.value && errorText(failure.value))

// The last conflict: once it is answered the store has none any more, and
// the sheet must close properly instead of being torn away.
const conflict = shallowRef<ImageConflict | null>(null)
watch(
  () => status.value?.conflict ?? null,
  (now) => {
    if (now) conflict.value = now
  },
  { immediate: true },
)

const question = computed(() => {
  const text = (key: string, values = {}) =>
    t(`recipes.waitingImage.discardDialog.${key}`, { title: props.recipe.title, ...values })
  if (kind.value === 'removed') {
    return {
      title: text('removedTitle'),
      message: text('removed'),
      confirm: text('removedConfirm'),
      cancel: text('back'),
    }
  }
  const ofCrop = pointless.value ? 'cropPointless' : 'crop'
  const ofNew = props.recipe.image ? 'newOverOld' : 'newOverNone'
  return {
    title: text(kind.value === 'crop' ? 'cropTitle' : 'newTitle'),
    message: text(kind.value === 'crop' ? ofCrop : ofNew),
    confirm: text('confirm'),
    cancel: text('keep'),
  }
})

// Said once, when something happened on this page. The question opens with
// the focus in it and speaks for itself; how far an upload is stays quiet.
// The text stays there to be read, so it must not say what another tab has
// changed since: that something waits only while it does, and the reverse.
const announced = computed(() => {
  const text = (key: string) => t(`recipes.waitingImage.${key}`)
  if (state.value === 'sending') {
    return text(kind.value === 'new' ? 'sendingImage' : 'sendingChange')
  }
  if (!status.value) {
    switch (outcome.value) {
      case 'sent':
      case 'discarded':
      case 'theirs':
        return text(`said.${outcome.value}`)
      default:
        return ''
    }
  }
  switch (outcome.value) {
    case 'canceled':
      return text('said.canceled')
    case 'waiting':
      return [text(kind.value === 'new' ? 'imageTitle' : 'changeTitle'), failureText.value].join(
        '. ',
      )
    case 'refused':
      return text(kind.value === 'new' ? 'refusedTitle' : 'refusedChangeTitle')
    default:
      return ''
  }
})

defineExpose({
  /** The first button of the card, for the focus; null without a card. */
  firstButton: () => root.value?.querySelector<HTMLElement>('section :is(a, button)') ?? null,
})
</script>

<template>
  <div ref="root" class="waiting">
    <p class="sr-only" role="status">{{ announced }}</p>
    <RecipeImageCard
      v-if="state"
      :recipe-id="recipe.id"
      :state="state"
      :kind="kind"
      :conflict="status?.conflict ?? null"
      :online="online"
      :only-in-this-tab="status?.onlyInThisTab ?? false"
      :failure="failureText"
      @retry="waiting.retry"
      @cancel="waiting.cancel"
      @discard="discarding = true"
      @look="asking = true"
    />
    <RecipeImageQuestion
      v-if="conflict"
      v-model:open="asking"
      :recipe-id="recipe.id"
      :title="recipe.title"
      :conflict="conflict"
      :locked="!online"
      @mine="waiting.takeMine"
      @theirs="waiting.takeTheirs"
    />
    <ConfirmDialog
      v-model:open="discarding"
      :title="question.title"
      :message="question.message"
      :confirm-label="question.confirm"
      :cancel-label="question.cancel"
      @confirm="waiting.discard"
    />
  </div>
</template>
