<script setup lang="ts">
import { onBeforeUnmount, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import { useDialogBackdrop } from '@/composables/useDialogBackdrop'
import { useModalStack } from '@/composables/useModalStack'
import { useUnreadClock } from '@/composables/useUnreadPause'

/**
 * The desktop window of an overlay route (settings, manage household; see
 * router/overlayReturn.ts): a modal <dialog> over the page behind, with a head
 * (title, optional line below, "Close") above the scrolling content and an
 * optional column left of both (`aside`, e.g. the settings navigation).
 *
 * Every way of closing (button, Escape on the window itself, a press on the
 * backdrop, the browser closing it) emits `close`; the view then navigates.
 * Unmounting closes the dialog and gives focus back to where it was before.
 *
 * `fit`: as high as the content, at most the screen. Without it the window
 * has a fixed height, so switching settings sections does not make it jump.
 */
const props = withDefaults(defineProps<{ title: string; subtitle?: string; fit?: boolean }>(), {
  subtitle: '',
  fit: false,
})
const emit = defineEmits<{ close: [] }>()

const { t } = useI18n()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const titleId = useId()
const { register, unregister } = useModalStack()
const unread = useUnreadClock()

let previousFocus: HTMLElement | null = null
// True while this component closes the dialog itself (unmount). The browser
// then fires `close` too, and that must not navigate a second time.
let closingByRoute = false

function closeByRoute(el: HTMLDialogElement) {
  closingByRoute = true
  el.close()
  closingByRoute = false
}

function restoreFocus() {
  const target = previousFocus
  previousFocus = null
  if (target?.isConnected) {
    target.focus()
  }
}

// Open the modal window when it mounts (also on resize from phone to desktop).
// Register after showModal() so initial focus settles before toasts teleport in.
watch(
  dialog,
  (el) => {
    if (!el) return
    const active = document.activeElement
    previousFocus = active instanceof HTMLElement && !el.contains(active) ? active : null
    if (!el.open) {
      el.showModal()
    }
    register(el)
    unread.start()
  },
  { immediate: true, flush: 'post' },
)

// The route (or a resize to the phone) unmounts the window rather than the
// user closing the dialog in place, so close first (un-inerting the
// background) and restore focus.
onBeforeUnmount(() => {
  const el = dialog.value
  if (el) {
    unregister(el)
    if (el.open) closeByRoute(el)
  }
  restoreFocus()
})

function onClose() {
  emit('close')
}

// Only react to Escape on the window itself so a nested dialog (e.g.
// BaseDialog) can close without closing the window too.
// A cancel that cannot be prevented (Chrome groups dialogs opened without a
// user activation in between, and one Escape closes them all) closes the
// dialog anyway: onNativeClose follows it, so navigating here too would go
// back twice.
function onCancel(event: Event) {
  if (event.target !== dialog.value || !event.cancelable) return
  event.preventDefault()
  onClose()
}

// Escape without a recent user activation skips `cancel`: the browser closes
// the dialog directly and only fires `close`. Follow it with the route, or the
// URL would stay on the overlay route with nothing visible. The
// `closingByRoute` flag covers a synchronous `close`; the target check covers
// a `close` that arrives after the dialog is gone (the browser queues it as a
// task).
function onNativeClose(event: Event) {
  if (closingByRoute || event.target !== dialog.value) return
  if (dialog.value) unregister(dialog.value)
  onClose()
}

// Only the dimmed area has the pause: the window asks nothing by itself, its
// questions are dialogs of their own.
const { onPointerDown, onMouseDown, onClick, onPointerCancel } = useDialogBackdrop(
  dialog,
  unread.isUnread,
  onClose,
)
</script>

<template>
  <dialog
    ref="dialog"
    class="window"
    aria-modal="true"
    :aria-labelledby="titleId"
    @cancel="onCancel"
    @close="onNativeClose"
    @pointerdown="onPointerDown"
    @mousedown="onMouseDown"
    @click="onClick"
    @pointercancel="onPointerCancel"
  >
    <div :class="['frame', { 'frame--fit': props.fit }]">
      <slot name="aside" />

      <main class="desktop-content">
        <header class="desktop-head">
          <div class="head-copy">
            <h1 :id="titleId" class="desktop-title">{{ title }}</h1>
            <p v-if="subtitle" class="desktop-sub">{{ subtitle }}</p>
          </div>
          <BaseButton class="close-btn" variant="secondary" size="sm" @click="onClose">
            <BaseIcon name="close" :size="18" :stroke-width="2.75" /> {{ t('common.close') }}
          </BaseButton>
        </header>

        <slot />
      </main>
    </div>
  </dialog>
</template>

<style scoped>
.window {
  width: 100%;
  max-width: none;
  height: 100%;
  max-height: none;
  margin: 0;
  padding: var(--space-8) var(--space-6);
  border: 0;
  background: var(--color-scrim);
  color: var(--color-text);
}

/* display only while open: setting it on .window would show a closed one. */
.window[open] {
  display: flex;
  justify-content: center;
  align-items: center;
}

.frame {
  width: 100%;
  max-width: 67.5rem;
  height: min(48.75rem, 100%);
  display: flex;
  border: var(--border-width-lg) solid var(--color-border);
  border-radius: var(--radius-2xl);
  background: var(--color-surface);
  box-shadow: var(--shadow-sticker-lg);
  overflow: hidden;
}

.frame--fit {
  height: auto;
  max-height: 100%;
}

.desktop-content {
  flex: 999 1 32.5rem;
  min-width: 0;
  min-height: 0;
  overflow-y: auto;
  padding: 1.875rem var(--space-10) var(--space-10);
  display: flex;
  flex-direction: column;
  gap: var(--space-7);
}

.desktop-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-4);
}

.head-copy {
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

.desktop-title {
  margin: 0;
  font-size: var(--font-size-2xl);
  line-height: 2.5rem;
  font-weight: var(--font-weight-black);
  letter-spacing: -0.03em;
}

.desktop-sub {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-md);
  line-height: 1.375rem;
  font-weight: var(--font-weight-medium);
  /* A household name of one long word must not run under "Close". */
  overflow-wrap: anywhere;
}

.close-btn {
  flex: none;
}
</style>
