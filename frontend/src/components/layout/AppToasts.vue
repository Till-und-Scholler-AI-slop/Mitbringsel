<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, watch } from 'vue'

import BaseToast from '@/components/base/BaseToast.vue'
import BaseToastHint from '@/components/base/BaseToastHint.vue'
import { supportsPopover } from '@/composables/useAnchoredPopover'
import { openAnchoredPopovers } from '@/composables/useTopLayerOrder'
import { isKeyClick, UNREAD_MS } from '@/composables/useUnreadPause'
import { ignoreEarlyPress, ignoreHeldEnter } from '@/services/heldEnter'
import { rowControlNow } from '@/services/rowControl'
import { focusedToastId } from '@/services/toastFocus'
import { type Toast, TOAST_DURATION_MS, useToastsStore } from '@/stores/toasts'

// The stack of toasts, newest at the bottom, near the thumb. A mouse over it
// or the focus in it pauses every toast (design "toast-stapel"). Only a
// mouse counts as hovering: a finger that taps the text would pause the
// toasts until the next tap elsewhere.
const props = defineProps<{
  sidebar?: boolean
  bottomBar?: boolean
  teleportTo?: HTMLElement | null
}>()

const toasts = useToastsStore()
const stack = ref<HTMLElement | null>(null)
const hovered = ref(false)
const focused = ref(false)

// In the top layer (Popover API) the stack stays above the suggestions popover
// and dialogs. The top layer is ordered by showPopover(), so the stack shows
// itself again after a suggestions popover opened and after being moved into
// another dialog (removing the element from the DOM drops it from the top
// layer). Always shown, even when empty: an empty stack is invisible and
// takes no clicks, and a live region that is hidden and shown together with
// its first toast is not announced reliably.
const usePopover = supportsPopover()

function showInTopLayer() {
  const element = stack.value
  if (!usePopover || !element?.isConnected) return
  const active = document.activeElement
  const hadFocus = active instanceof HTMLElement && element.contains(active)
  try {
    element.hidePopover()
  } catch {
    // Not shown yet.
  }
  element.showPopover()
  if (hadFocus && active instanceof HTMLElement && active.isConnected) active.focus()
}

onMounted(showInTopLayer)
onBeforeUnmount(() => {
  try {
    stack.value?.hidePopover()
  } catch {
    // Already hidden.
  }
})
watch(
  openAnchoredPopovers,
  (count, before) => {
    if (count > before) showInTopLayer()
  },
  { flush: 'post' },
)

watch(
  computed(() => hovered.value || focused.value),
  (hold) => (hold ? toasts.pause() : toasts.resume()),
)

// Moving the stack across top-layer containers skips pointerleave and can blur
// a focused control, so clear hover and reconcile focus with the DOM.
watch(
  () => props.teleportTo,
  () => {
    hovered.value = false
    const active = document.activeElement
    focused.value = active instanceof Node && (stack.value?.contains(active) ?? false)
    // After the DOM move the element is no longer in the top layer.
    showInTopLayer()
  },
  { flush: 'post' },
)

// With the last toast gone the pointer may still count as over the stack,
// as no pointerleave comes until it moves; the next toast must not start
// paused.
watch(
  () => toasts.toasts.length,
  (count) => {
    if (count === 0) {
      hovered.value = false
      focused.value = false
    }
  },
)

function onPointerEnter(event: PointerEvent) {
  if (event.pointerType === 'mouse') hovered.value = true
}

function onFocusOut(event: FocusEvent) {
  const next = event.relatedTarget
  focused.value = next instanceof Node && (stack.value?.contains(next) ?? false)
}

// Where the focus was before it went into the stack.
let outside: HTMLElement | null = null
// Where the last closed toast that knows a place sends it if `outside` is gone.
// Kept while the focus goes on to × of another toast.
let afterClose: Toast['focusAfterClose'] = null
function rememberOutside(event: FocusEvent) {
  const target = event.target
  if (!(target instanceof HTMLElement) || stack.value?.contains(target)) return
  outside = target
  afterClose = null
}
onMounted(() => document.addEventListener('focusin', rememberOutside))
onBeforeUnmount(() => document.removeEventListener('focusin', rememberOutside))

// "Undo" goes away with its toast, and the focus would fall to the page: whoever
// showed the toast says where it goes instead (#583). Only after a key: a finger
// or a mouse needs no focus, and the page must not scroll or open a keyboard.
function runAction(toast: Toast, event: MouseEvent) {
  const { focusAfterAction } = toast
  toasts.runAction(toast.id)
  if (focusAfterAction && isKeyClick(event)) void giveFocus(() => [focusAfterAction()])
}

// The same for × (#621), where the focus stays near. Pressing it twice must not
// close the next toast, which makes a removal final, nor open the form of a row.
function close(toast: Toast, event: MouseEvent) {
  const index = toasts.toasts.indexOf(toast)
  toasts.close(toast.id)
  if (!isKeyClick(event)) return
  void giveFocus(
    () => placesNear(toast, index),
    (place) => ignoreEarlyPress(place, UNREAD_MS),
  )
}

// The focus pauses the time, but not while the user is in another window or
// tab: there the toast with the focus can run out. They come back to a place
// near it. With the window in front only the app itself takes such a toast away,
// e.g. as there is nothing left to undo, and then the focus stays off: an Enter
// meant for "Undo" must not press something else.
watch(
  () => [...toasts.toasts],
  (now, before) => {
    if (document.hasFocus()) return
    const id = focusedToastId()
    const index = before.findIndex((toast) => toast.id === id)
    const gone = before[index]
    if (gone && !now.includes(gone)) void giveFocus(() => placesNear(gone, index))
  },
)

// Once the toast at `index` is gone: the next one, else the one before, on its ×
// (a hint is one button); else where the focus was before the stack, in the
// grouped view perhaps in a new row; else where the toast says.
function placesNear(gone: Toast, index: number) {
  afterClose = gone.focusAfterClose ?? afterClose
  const next = toasts.toasts[index] ?? toasts.toasts.at(-1)
  const toast = next && stack.value?.querySelector<HTMLElement>(`[data-toast="${next.id}"]`)
  return [
    toast?.querySelector<HTMLElement>('.close') ?? toast,
    outside && rowControlNow(outside),
    afterClose?.(),
  ]
}

// Moves the focus from a toast that is gone to the first of `places` that takes
// it. They are asked for once the page shows what happened. `protect` keeps the
// key that did it from pressing there too.
async function giveFocus(
  places: () => (HTMLElement | null | undefined)[],
  protect: (place: HTMLElement) => void = ignoreHeldEnter,
) {
  await nextTick()
  const now = document.activeElement
  // The leaving toast is still in the page while it fades out.
  if (now && now !== document.body && !stack.value?.contains(now)) return
  // Not on this page any more, or behind a dialog: the heading of what is there.
  const area = props.teleportTo ?? document.querySelector<HTMLElement>('main')
  const heading = area?.querySelector<HTMLElement>('h1, h2')
  for (const place of [...places(), heading, area]) {
    if (!place) continue
    // -1 without the attribute: the browser would not focus it.
    if (place.tabIndex < 0) place.tabIndex = -1
    place.focus()
    if (document.activeElement === place) return protect(place)
  }
}
</script>

<template>
  <Teleport :to="teleportTo ?? 'body'" :disabled="!teleportTo">
    <div
      ref="stack"
      class="toasts"
      :popover="usePopover ? 'manual' : undefined"
      :class="{
        'toasts--sidebar': sidebar,
        'toasts--bottom-bar': bottomBar,
        'toasts--modal': Boolean(teleportTo),
        'toasts--hint': toasts.toasts.some((toast) => toast.kind === 'hint'),
      }"
      role="status"
      aria-live="polite"
      @pointerenter="onPointerEnter"
      @pointerleave="hovered = false"
      @focusin="focused = true"
      @focusout="onFocusOut"
    >
      <TransitionGroup name="toast">
        <template v-for="toast in toasts.toasts" :key="toast.id">
          <BaseToastHint
            v-if="toast.kind === 'hint'"
            :data-toast="toast.id"
            :text="toast.text"
            :detail="toast.detail"
            :icon="toast.icon"
            :action-label="toast.actionLabel"
            :action-icon="toast.actionIcon"
            @action="toasts.runAction(toast.id)"
          />
          <BaseToast
            v-else
            :data-toast="toast.id"
            :kind="toast.kind"
            :text="toast.text"
            :detail="toast.detail"
            :icon="toast.icon"
            :action-label="toast.actionLabel"
            :timed="toast.timed"
            :duration-ms="TOAST_DURATION_MS"
            :elapsed-ms="toasts.elapsedOf(toast.id)"
            :paused="toasts.paused"
            :focus-action="toast.focusAction && !teleportTo"
            @action="runAction(toast, $event)"
            @close="close(toast, $event)"
          />
        </template>
      </TransitionGroup>
    </div>
  </Teleport>
</template>

<style scoped>
/* Phone: across the screen, above the safe area and above a bar the page
   keeps at the bottom (e.g. the quick-add bar of the list view). Above the
   menus of the page (z-index 10); when a modal dialog (bottom sheet) is open,
   AppToasts teleports into the topmost <dialog> in the top layer and moves to
   the top of the viewport so the sheet's action buttons stay unobstructed. */
.toasts {
  --app-bottom-bar: 0px;
  --app-sidebar: 0px;
  --toast-slide-dir: 1;
  position: fixed;
  left: var(--space-3);
  right: var(--space-3);
  /* [popover] defaults to inset: 0; without this the empty stack would cover the whole phone screen. */
  top: auto;
  /* Above the keyboard while the quick-add field has focus (useKeyboardInset). */
  --toasts-bottom: calc(
    var(--space-2) + var(--app-bottom-bar) +
      max(env(safe-area-inset-bottom), var(--keyboard-inset, 0px))
  );
  /* What is left of the screen for one toast (BaseToast). */
  --toast-max-height: calc(
    100dvh - var(--toasts-bottom) - var(--space-3) - env(safe-area-inset-top)
  );
  bottom: var(--toasts-bottom);
  z-index: 20;
  /* UA styles of [popover] (centered box with border, background, clipping). */
  margin: 0;
  padding: 0;
  border: 0;
  background: transparent;
  overflow: visible;
  width: auto;
  height: auto;
  display: flex;
  flex-direction: column;
  gap: var(--space-2);
}

.toasts--bottom-bar {
  --app-bottom-bar: var(--size-quick-add-bar);
}

.toasts--modal {
  --toast-slide-dir: -1;
  top: calc(var(--space-3) + env(safe-area-inset-top));
  bottom: auto;
}

/* A hint is narrower than the stack: what lies next to it stays clickable. */
.toasts--hint {
  pointer-events: none;
}

/* Desktop: centered at the bottom of the content, right of the sidebar when
   AppFrame shows one, or centered across the screen otherwise. Reset
   .toasts--modal explicitly so desktop dialogs stay bottom-centered. */
@media (min-width: 48rem) {
  .toasts,
  .toasts--modal {
    --toast-slide-dir: 1;
    top: auto;
    left: var(--app-sidebar);
    right: 0;
    bottom: var(--space-6);
    width: calc(100% - var(--app-sidebar) - 2 * var(--space-6));
    max-width: var(--size-toast-max);
    margin-inline: auto;
  }

  .toasts--sidebar {
    --app-sidebar: var(--size-sidebar);
  }
}

.toast-enter-active {
  transition:
    opacity var(--duration-toast-in) var(--easing-toast-in),
    transform var(--duration-toast-in) var(--easing-toast-in);
}

.toast-leave-active {
  transition:
    opacity var(--duration-toast-out) ease-in,
    transform var(--duration-toast-out) ease-in;
}

.toast-enter-from {
  opacity: 0;
  transform: translateY(calc(var(--toast-slide-dir) * var(--space-4))) scale(0.98);
}

.toast-leave-to {
  opacity: 0;
  transform: translateY(calc(var(--toast-slide-dir) * var(--space-2)));
}

/* Only fading, nothing moves. */
@media (prefers-reduced-motion: reduce) {
  .toast-enter-active,
  .toast-leave-active {
    transition: opacity var(--duration-toast-out) linear;
  }

  .toast-enter-from,
  .toast-leave-to {
    transform: none;
  }
}
</style>
