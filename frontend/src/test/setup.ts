import { afterEach } from 'vitest'
import { enableAutoUnmount } from '@vue/test-utils'

// Unmount every wrapper created during a test so DOM listeners and attached
// nodes do not leak into subsequent tests.
enableAutoUnmount(afterEach)

// jsdom does not implement the modal methods of <dialog>; this stand-in
// does what the browser does: set `open`, and fire "close" when closing.
if (typeof HTMLDialogElement !== 'undefined') {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '')
  }

  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return
    this.removeAttribute('open')
    this.dispatchEvent(new Event('close'))
  }
}
