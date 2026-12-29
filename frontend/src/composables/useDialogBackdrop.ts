import type { Ref } from 'vue'

import { isKeyClick } from './useUnreadPause'

/**
 * Tracks whether a press began on a <dialog> backdrop itself so dragging
 * from inside the dialog onto the dimmed area (or from the backdrop inside)
 * does not close it.
 *
 * While `isUnread` (useUnreadPause) a tap there does nothing at all: it is
 * the second one of a double tap on the button that opened the window (#602).
 */
export function useDialogBackdrop(
  dialog: Readonly<Ref<HTMLDialogElement | null>>,
  isUnread: () => boolean,
  onBackdropClick: () => void,
) {
  let downOnBackdrop = false

  function onPointerDown(event: PointerEvent) {
    downOnBackdrop = dialog.value !== null && event.target === dialog.value
  }

  // The browser moves the focus on mousedown, away from the × or the field
  // that has it, and a double click selects the text next to it.
  function onMouseDown(event: MouseEvent) {
    if (event.target === dialog.value && isUnread()) event.preventDefault()
  }

  function onClick(event: MouseEvent) {
    const startedOnBackdrop = downOnBackdrop
    downOnBackdrop = false
    if (!startedOnBackdrop || dialog.value === null || event.target !== dialog.value) return
    if (isUnread() && !isKeyClick(event)) {
      event.stopPropagation()
      return
    }
    onBackdropClick()
  }

  function onPointerCancel() {
    downOnBackdrop = false
  }

  return { onPointerDown, onMouseDown, onClick, onPointerCancel }
}
