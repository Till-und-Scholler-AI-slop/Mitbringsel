import type { Ref } from 'vue'

/**
 * Tracks whether a press began on a <dialog> backdrop itself so dragging
 * from inside the dialog onto the dimmed area (or from the backdrop inside)
 * does not close it.
 */
export function useDialogBackdrop(
  dialog: Readonly<Ref<HTMLDialogElement | null>>,
  onBackdropClick: () => void,
) {
  let downOnBackdrop = false

  function onPointerDown(event: PointerEvent) {
    downOnBackdrop = dialog.value !== null && event.target === dialog.value
  }

  function onClick(event: MouseEvent) {
    const startedOnBackdrop = downOnBackdrop
    downOnBackdrop = false
    if (startedOnBackdrop && dialog.value !== null && event.target === dialog.value) {
      onBackdropClick()
    }
  }

  function onPointerCancel() {
    downOnBackdrop = false
  }

  return { onPointerDown, onClick, onPointerCancel }
}
