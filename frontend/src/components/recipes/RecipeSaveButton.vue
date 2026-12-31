<script setup lang="ts">
import { computed, onScopeDispose, ref, useId, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseInlineError from '@/components/base/BaseInlineError.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import BaseSpinner from '@/components/base/BaseSpinner.vue'
import { useErrorText } from '@/composables/useErrorMessage'
import { useFocusThroughMove } from '@/composables/useFocusThroughMove'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { apiErrorCode, ERROR_CODE_NETWORK } from '@/services/api/client'
import { useRecipesStore } from '@/stores/recipes'
import { useToastsStore } from '@/stores/toasts'
import type { Recipe } from '@/types/api'

// "Merken" on the page of someone else's recipe (boards
// "rezepte-ansicht-d-fremd-*" and "-desktop"): a toggle with one name; the
// filled bookmark, the yellow ground and aria-pressed say that it is on.
// Like RecipeActions it stands where it is used, round at the top on the
// phone, or with its word in `place` on the desktop, and moves there.
//
// Online only. Offline and while a request runs it is locked with
// aria-disabled, so it keeps the focus. What went wrong and why it is locked
// stand beside it on the desktop. On the phone they hang below the buttons
// at the top, which stay while the page scrolls, until the next tap or until
// the focus moves on; the reason only once one taps the locked button (a
// screen reader always has it).
//
// One instance per recipe: the page gives it the ID as its key.
const props = defineProps<{ recipe: Recipe; place: HTMLElement | null }>()
const emit = defineEmits<{ change: [saved: boolean] }>()

const ICON_SIZE = 20

const { t } = useI18n()
const recipes = useRecipesStore()
const toasts = useToastsStore()
const errorText = useErrorText()
const { online } = useOnlineStatus()
const reasonId = useId()

const root = ref<HTMLElement | null>(null)
const busy = ref(false)
const errorCode = ref<string | null>(null)
const reasonAsked = ref(false)
// For screen readers, once per change.
const result = ref('')

const messageShown = computed(
  () => errorCode.value !== null || (!online.value && (props.place !== null || reasonAsked.value)),
)
const messageHangs = computed(() => messageShown.value && props.place === null)

useFocusThroughMove(root, () => props.place)

// The page may be left while a request runs: a failure is a toast then.
let onPage = true
onScopeDispose(() => {
  onPage = false
})

function dismiss() {
  errorCode.value = null
  reasonAsked.value = false
}

// Without an answer the change may have arrived all the same.
function failedText(code: string, saved: boolean, title: string) {
  if (code === ERROR_CODE_NETWORK) return t('recipes.bookmark.unclear', { title })
  return t(saved ? 'recipes.bookmark.addFailed' : 'recipes.bookmark.removeFailed', { title })
}

async function press() {
  if (busy.value) return
  dismiss()
  result.value = ''
  if (!online.value) {
    reasonAsked.value = true
    return
  }
  const { recipe } = props
  const saved = !recipe.saved
  busy.value = true
  try {
    if (!(await recipes.setSaved(recipe, saved))) return
    emit('change', saved)
    result.value = t(saved ? 'recipes.bookmark.added' : 'recipes.bookmark.removed')
  } catch (err) {
    const code = apiErrorCode(err)
    if (onPage) {
      errorCode.value = code
    } else {
      toasts.show({
        kind: 'error',
        text: failedText(code, saved, recipe.title),
        detail: errorText(code),
      })
    }
  } finally {
    busy.value = false
  }
}

watch(online, (now) => {
  reasonAsked.value = false
  if (now && errorCode.value === ERROR_CODE_NETWORK) errorCode.value = null
})

// pointerup, not pointerdown: a finger that scrolls ends with pointercancel,
// so scrolling does not take the message away. focusin, as the message may
// cover what gets the focus; when the button moves (Teleport) the focus is
// lost for a moment, but nothing else gets it.
watch(messageHangs, (hangs, _before, onCleanup) => {
  if (!hangs) return
  const onElsewhere = (event: Event) => {
    if (!(event.target instanceof Node && root.value?.contains(event.target))) dismiss()
  }
  document.addEventListener('pointerup', onElsewhere)
  document.addEventListener('focusin', onElsewhere)
  onCleanup(() => {
    document.removeEventListener('pointerup', onElsewhere)
    document.removeEventListener('focusin', onElsewhere)
  })
})

function onEscape(event: KeyboardEvent) {
  if (!messageHangs.value) return
  event.stopPropagation()
  dismiss()
}
</script>

<template>
  <Teleport :to="place" :disabled="!place">
    <div ref="root" :class="['save', { 'save--page': place }]" @keydown.esc="onEscape">
      <button
        type="button"
        :class="['button', online ? 'press-sticker' : 'button--locked']"
        :aria-label="place ? undefined : t('recipes.bookmark.save')"
        :aria-pressed="recipe.saved"
        :aria-disabled="!online || busy || undefined"
        :aria-busy="busy || undefined"
        :aria-describedby="online ? undefined : reasonId"
        @click="press"
      >
        <BaseSpinner v-if="busy" :size="ICON_SIZE" />
        <BaseIcon v-else name="bookmark" :size="ICON_SIZE" :filled="recipe.saved" />
        <span v-if="place">{{ t('recipes.bookmark.save') }}</span>
      </button>
      <div
        v-if="!online || errorCode"
        v-show="messageShown"
        :class="['message', { 'message--hangs': !place }]"
      >
        <BaseInlineError v-if="errorCode" :text="errorText(errorCode)" :boxed="!place" />
        <BaseOfflineNotice
          v-if="!online"
          :id="reasonId"
          class="reason"
          variant="inline"
          :text="t('recipes.bookmark.offline')"
        />
      </div>
    </div>
  </Teleport>
  <!-- Outside of what moves, or a move could read it again. -->
  <span class="sr-only" role="status">{{ result }}</span>
</template>

<style scoped>
/* White with an ink edge in both themes, as it also stands on the picture
   (like the way back in RecipeTopBar). */
.button {
  display: grid;
  place-items: center;
  width: var(--size-button-sm);
  height: var(--size-button-sm);
  box-sizing: border-box;
  padding: 0;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-white);
  color: var(--color-on-accent);
  box-shadow: var(--shadow-sticker);
  cursor: pointer;
}

.button :deep(svg) {
  flex: none;
}

/* The button and its message stand in the row of the page (RecipeReadView),
   the message after the other buttons. */
.save--page {
  display: contents;
}

.save--page .button {
  display: flex;
  align-items: center;
  gap: var(--space-2);
  width: auto;
  height: auto;
  min-height: var(--size-button-lg);
  padding: 0 var(--space-5) 0 var(--space-4);
  border: var(--border-width-md) solid var(--color-border);
  background: var(--color-surface);
  color: var(--color-text);
  font-size: var(--font-size-button-lg);
  font-weight: var(--font-weight-black);
}

/* As the bookmark on the tiles (RecipeMarks). */
.button[aria-pressed='true'],
.save--page .button[aria-pressed='true'] {
  border-color: var(--color-on-accent);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
}

.button--locked,
.save--page .button--locked {
  border-style: dashed;
  box-shadow: none;
  cursor: default;
}

.button--locked > * {
  opacity: 0.6;
}

.message {
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
  font-size: var(--font-size-sm);
}

.save--page .message {
  flex: 1 1 14rem;
  order: 1;
}

.message .reason {
  font-size: inherit;
}

/* Below the row of buttons at the top of the page (RecipeTopBar), which is
   what it is placed by. It is as wide as the page: beside the card one taps
   the page. */
.message--hangs {
  position: absolute;
  top: 100%;
  right: var(--space-3);
  left: var(--space-3);
  align-items: flex-end;
  pointer-events: none;
}

.message--hangs > * {
  pointer-events: auto;
  max-width: 22rem;
  box-sizing: border-box;
  box-shadow: var(--shadow-menu);
}

.message--hangs .reason {
  padding: var(--space-3);
  border: var(--border-width-md) dashed var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-surface);
  color: var(--color-text);
}
</style>
