<script setup lang="ts">
import { onBeforeUnmount, onMounted, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useDialogBackdrop } from '@/composables/useDialogBackdrop'
import { useModalStack } from '@/composables/useModalStack'
import { isKeyClick, useUnreadPause } from '@/composables/useUnreadPause'

import BaseIconButton from './BaseIconButton.vue'

// Bottom sheet on the phone, centered dialog from 48rem on. It is a native
// <dialog>: the browser keeps the focus inside, makes everything behind it
// inert and closes it on Escape.
// locked: a request is running and the dialog must stay (account deletion):
// Escape and a click on the dimmed area do nothing, the close button is off.
// innerScroll: the content's parts are flex items of the panel itself, so
// one of them may shrink and scroll on its own while the title and the rest
// stay in view (the household menu: only the members). The panel scrolls
// only when even that is not enough, and then keeps its bottom padding
// below the last part, because nothing in between is shorter than what it
// holds.
// closeLabel: the name of the × where "Close" says too little (the filter
// sheet: closing drops what was chosen).
// autofocusClose: the × takes the first focus, as it does in every dialog
// where it is the first control; for a dialog whose `actions` come before
// it (the filter sheet), so an Enter right after opening changes nothing.
// step: for a dialog that asks something new in place ("Delete" → "Really
// delete?", one name after the other): a new value starts the pause again.
const props = withDefaults(
  defineProps<{
    title: string
    locked?: boolean
    innerScroll?: boolean
    closeLabel?: string
    autofocusClose?: boolean
    step?: string | number | boolean
  }>(),
  {
    locked: false,
    innerScroll: false,
    closeLabel: undefined,
    autofocusClose: false,
    step: undefined,
  },
)

// The parent decides when it is open; every way of closing (close button,
// Escape, click on the dimmed area) sets this back to false.
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const dialog = useTemplateRef<HTMLDialogElement>('dialog')
const panel = useTemplateRef<HTMLElement>('panel')
const closeButton = useTemplateRef<InstanceType<typeof BaseIconButton>>('closeButton')
const titleId = useId()
const { register, unregister } = useModalStack()

// The second tap of a double tap lands in the window the first one opened,
// and on a phone often right on the button that answers it. So the content
// takes no tap at first (useUnreadPause), and neither does the dimmed area:
// it lies there when the button is further up. The × and Escape close at once.
// An ignored tap leaves the focus where it is.
// Keys work at once, too: the focus starts on the × or on something that
// answers nothing, so whoever presses Enter on an answer has moved there.
const pause = useUnreadPause(
  panel,
  (event) => isKeyClick(event) || closeButton.value?.$el.contains(event.target),
)
const { onPointerDown, onMouseDown, onClick, onPointerCancel } = useDialogBackdrop(
  dialog,
  pause.isUnread,
  () => {
    if (!props.locked) dialog.value?.close()
  },
)
// post: the new question is in the page.
watch(
  () => props.step,
  () => open.value && pause.start(),
  { flush: 'post' },
)

// Makes the native element match `open`. Register only after showModal() so
// the browser sets initial dialog focus before toasts teleport inside.
function sync() {
  const element = dialog.value
  if (!element) return
  if (open.value && !element.open) {
    element.showModal()
    register(element)
    pause.start()
  } else if (!open.value && element.open) {
    unregister(element)
    element.close()
  }
}

onMounted(sync)
watch(open, sync, { flush: 'post' })
onBeforeUnmount(() => {
  if (dialog.value) unregister(dialog.value)
})

// Fires after close() and after Escape, so it is the one place that
// reports the closing to the parent.
function onClose() {
  // Chrome closes on a second Escape even if cancel was prevented (no user
  // activation in between), so a locked dialog opens again (unless the parent closed it).
  if (props.locked && open.value) {
    dialog.value?.showModal()
    return
  }
  if (dialog.value) unregister(dialog.value)
  open.value = false
}

defineExpose({
  /** For a dialog that swaps its content: shows the new one from its title on. */
  scrollToTop() {
    if (panel.value) panel.value.scrollTop = 0
  },
})
</script>

<template>
  <!-- The <dialog> fills the viewport and is the dimmed area itself: a click
       on it (and not on the panel inside) closes. This avoids ::backdrop,
       which cannot read the theme variables in every browser. -->
  <dialog
    ref="dialog"
    class="dialog"
    :aria-labelledby="titleId"
    @close="onClose"
    @cancel="locked && $event.preventDefault()"
    @pointerdown="onPointerDown"
    @mousedown="onMouseDown"
    @click="onClick"
    @pointercancel="onPointerCancel"
  >
    <div ref="panel" :class="['panel', { 'panel--inner-scroll': innerScroll }]">
      <span class="handle" aria-hidden="true" />
      <header :class="['header', { 'header--leading': $slots.leading }]">
        <!-- e.g. the house in front of a household's name -->
        <slot name="leading" />
        <div class="heading">
          <h2 :id="titleId" class="title">{{ title }}</h2>
          <!-- e.g. the role chip under a member's name -->
          <slot name="subtitle" />
        </div>
        <!-- e.g. "Zurücksetzen" of the filter sheet, next to the × -->
        <slot name="actions" />
        <BaseIconButton
          ref="closeButton"
          class="close"
          icon="close"
          :label="closeLabel ?? t('common.close')"
          :disabled="locked"
          :autofocus="autofocusClose"
          @click="dialog?.close()"
        />
      </header>
      <slot />
    </div>
  </dialog>
</template>

<style scoped>
.dialog {
  width: 100%;
  max-width: none;
  height: 100%;
  max-height: none;
  margin: 0;
  padding: 0;
  border: 0;
  background: var(--color-scrim);
  color: var(--color-text);
}

/* display only while open: setting it on .dialog would show a closed one. */
.dialog[open] {
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding-top: env(safe-area-inset-top);
}

.panel {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
  width: 100%;
  max-height: 100%;
  overflow-y: auto;
  padding: var(--space-4) var(--space-4) calc(var(--space-6) + env(safe-area-inset-bottom));
  border: var(--border-width-lg) solid var(--color-border);
  border-bottom-width: 0;
  border-radius: var(--radius-2xl) var(--radius-2xl) 0 0;
  background: var(--color-surface);
}

/* Taller sheets keep 88px of the page above them (design "hmenue-b2").
   The part inside scrolls first; on a very low screen (phone turned) the
   panel scrolls as well, so nothing is out of reach. */
.panel--inner-scroll {
  max-height: calc(100% - 5.5rem);
  overflow-y: auto;
}

/* The empty handle would shrink with the rest when the screen is low. */
.panel--inner-scroll .handle {
  flex: none;
}

.handle {
  align-self: center;
  width: 2.75rem;
  height: 0.375rem;
  border-radius: var(--radius-full);
  background: var(--color-border);
}

.header {
  container-type: inline-size;
  display: flex;
  flex-wrap: wrap;
  align-items: flex-start;
  justify-content: space-between;
  gap: var(--space-3);
}

.header--leading {
  align-items: center;
  justify-content: flex-start;
}

.header--leading .heading {
  gap: 0;
}

/* The heading takes the room between the leading icon and the ×. A basis
   of 0 keeps it on their line until the narrow header below. */
.heading {
  flex: 1 1 0;
  min-width: 0;
  display: flex;
  flex-direction: column;
  align-items: flex-start;
  gap: var(--space-2);
}

.title {
  margin: 0;
  font-size: var(--font-size-xl);
  font-weight: var(--font-weight-black);
  line-height: var(--line-height-heading);
  letter-spacing: -0.02em;
  overflow-wrap: break-word;
  /* Never wider than the heading: a word too long for it breaks inside
     instead of running under the ×. */
  max-width: 100%;
}

/* A narrow header, as with a large font on the phone: the leading icon and
   the × keep the first line, the title gets the whole width below them,
   so it wraps between words and not after a few letters. A header with a
   leading icon stacks below 18rem, one without only below 14rem: its title
   has more room beside the ×, and a lone × on the first line costs a line. */
@container (width < 18rem) {
  .header--leading .heading {
    order: 1;
    flex-basis: 100%;
  }

  .header--leading .close {
    margin-left: auto;
  }
}

@container (width < 14rem) {
  .heading {
    order: 1;
    flex-basis: 100%;
  }

  /* A 320px phone at 200 %: stops growing just before "bearbeiten" would
     break before its last letter. */
  .title {
    font-size: min(var(--font-size-xl), 17.5cqi);
  }

  .close {
    margin-left: auto;
  }
}

@media (min-width: 48rem) {
  .dialog[open] {
    align-items: center;
    padding: var(--space-6);
  }

  .panel--inner-scroll {
    max-height: 100%;
  }

  .panel {
    max-width: 30rem;
    padding-bottom: var(--space-4);
    border-bottom-width: var(--border-width-lg);
    border-radius: var(--radius-2xl);
  }

  .handle {
    display: none;
  }
}
</style>
