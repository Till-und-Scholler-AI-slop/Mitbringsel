<script setup lang="ts">
import { nextTick, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseInlineError from '@/components/base/BaseInlineError.vue'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import BaseSticker from '@/components/base/BaseSticker.vue'
import type { ListTarget } from '@/composables/useListTargets'

// The lower part of the sheet "Auf die Liste": the list the ingredients go
// on, what went wrong, and the button. A locked button keeps the focus and
// its text says why (`label`).
const props = defineProps<{
  /** null: still loading, or gone since it was chosen. */
  target: ListTarget | null
  /** The lists are loading: there is none to show or to change yet. */
  loading: boolean
  /** Says that the chosen list is gone, or null. The sheet reads it out. */
  goneText: string | null
  /** What is on the list could not be loaded. */
  unknown: boolean
  /** Adding failed. */
  failed: boolean
  label: string
  locked: boolean
}>()

const emit = defineEmits<{ change: []; retry: []; submit: [] }>()

const { t } = useI18n()

// "Nochmal versuchen" goes away with the error, also when the list loads on
// its own meanwhile: the focus moves to the list it was about.
const targetButton = useTemplateRef<HTMLButtonElement>('targetButton')
const unknownBox = useTemplateRef<HTMLDivElement>('unknownBox')
watch(
  () => props.unknown,
  async () => {
    const held = unknownBox.value?.contains(document.activeElement)
    await nextTick()
    if (held && document.activeElement === document.body) targetButton.value?.focus()
  },
)
</script>

<template>
  <div class="footer">
    <BaseLoadingState v-if="loading" :text="t('recipes.addToList.noTarget.loading')" />
    <!-- One button for both, so the focus stays on it if the list goes. -->
    <button
      v-else
      ref="targetButton"
      type="button"
      class="target press-sticker"
      aria-haspopup="dialog"
      @click="emit('change')"
    >
      <BaseSticker v-if="target" class="sticker" :icon="target.list.icon" :size="46" />
      <span v-if="target" class="words">
        <span class="name"
          ><span class="sr-only">{{ t('recipes.addToList.target.label') }}{{ ' ' }}</span
          >{{ target.list.name }}</span
        >
        <span class="group"><span class="sr-only">, </span>{{ target.group.name }}</span>
      </span>
      <!-- No live region: Chrome leaves its text out of the button's name. -->
      <span v-else class="words words--none">{{
        goneText ?? t('recipes.addToList.picker.title')
      }}</span>
      <span class="sr-only">, </span>
      <span class="change"
        >{{ t('recipes.addToList.target.change') }}<BaseIcon name="chevronRight" :size="18"
      /></span>
    </button>

    <div v-if="unknown" ref="unknownBox" class="unknown">
      <BaseInlineError class="error" :text="t('recipes.addToList.target.unknown')" />
      <button type="button" class="retry press-inset" @click="emit('retry')">
        <BaseIcon name="retry" /> {{ t('common.retry') }}
      </button>
    </div>

    <!-- The error is part of what sticks: it answers the tap on the button. -->
    <div class="action">
      <BaseInlineError v-if="failed" class="error" :text="t('recipes.addToList.submit.failed')" />
      <button
        type="button"
        :class="['submit', locked ? 'submit--locked' : 'press-sticker']"
        :aria-disabled="locked || undefined"
        @click="!locked && emit('submit')"
      >
        {{ label }}
      </button>
    </div>
  </div>
</template>

<style scoped>
.footer {
  flex: none;
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
  /* Over the padding of the sheet, edge to edge. */
  margin: calc(-1 * var(--space-4)) calc(-1 * var(--space-4)) 0;
  padding: var(--space-3) 12px calc(18px + env(safe-area-inset-bottom));
  border-top: var(--border-width-sm) solid var(--color-border);
  background: var(--color-bg);
}

.target {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: var(--space-1) var(--space-2);
  width: 100%;
  min-height: 3.75rem;
  padding: var(--space-1-5) var(--space-2) var(--space-1-5) var(--space-1-5);
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-surface);
  color: var(--color-text);
  box-shadow: var(--shadow-sticker);
  font: inherit;
  text-align: left;
  cursor: pointer;
}

.sticker {
  flex: none;
}

.words {
  flex: 1 1 min-content;
  min-width: 0;
  display: flex;
  flex-direction: column;
  overflow-wrap: break-word;
  hyphens: auto;
}

.words--none {
  padding-left: var(--space-1-5);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
  line-height: 1.25rem;
}

.name {
  font-size: 1.0625rem;
  font-weight: var(--font-weight-heavy);
  line-height: 1.3125rem;
}

.group {
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-semibold);
  line-height: 1.125rem;
}

.change {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: 2px;
  min-height: 2.25rem;
  margin-left: auto;
  padding: 0 var(--space-1-5) 0 var(--space-3);
  border-radius: var(--radius-full);
  background: var(--color-bg);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
}

.unknown {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: var(--space-1) var(--space-3);
}

.unknown > .error {
  flex: 1 1 10rem;
}

.error {
  font-size: var(--font-size-xs);
}

.action {
  display: flex;
  flex-direction: column;
  gap: var(--space-3);
}

.retry {
  flex: none;
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  max-width: 100%;
  min-height: var(--size-button-sm);
  padding: 0 0.875rem;
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
  cursor: pointer;
}

.submit {
  width: 100%;
  min-height: 3.625rem;
  /* In px: with a large font the room goes to the words. */
  padding: var(--space-1-5) 14px;
  border: var(--border-width-md) solid var(--color-primary-contrast);
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: var(--color-primary-contrast);
  box-shadow: var(--shadow-sticker);
  font: inherit;
  font-size: var(--font-size-lg);
  font-weight: var(--font-weight-black);
  line-height: 1.375rem;
  overflow-wrap: break-word;
  cursor: pointer;
}

.submit--locked {
  border-color: var(--color-text-muted);
  border-style: dashed;
  background: transparent;
  color: var(--color-text-muted);
  box-shadow: none;
  cursor: default;
}

/* Large text or a low window: the whole sheet scrolls (AddToListSheet), and
   only the button sticks at its bottom. */
@media (max-height: 36em) {
  .footer {
    display: contents;
  }

  .action {
    position: sticky;
    bottom: 0;
    margin: 0 calc(-1 * var(--space-4));
    padding: var(--space-3) 12px calc(18px + env(safe-area-inset-bottom));
    border-top: var(--border-width-sm) solid var(--color-border);
    background: var(--color-bg);
  }
}

@media (min-width: 48rem) {
  .footer {
    padding-bottom: var(--space-4);
  }
}
</style>
