/**
 * The ID of the toast that has the focus, or null. In another window or tab it
 * is the one that gets the focus back when the user returns. Asked for when it
 * is needed: a toast that moves into a dialog loses the focus without an event.
 */
export function focusedToastId(): number | null {
  const toast = document.activeElement?.closest<HTMLElement>('[data-toast]')
  return toast ? Number(toast.dataset.toast) : null
}
