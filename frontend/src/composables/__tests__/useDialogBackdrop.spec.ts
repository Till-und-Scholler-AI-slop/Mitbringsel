import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, useTemplateRef } from 'vue'

import { tap } from '@/test/helpers'

import { useDialogBackdrop } from '../useDialogBackdrop'

function mountBackdropHarness(onBackdropClick: () => void, isUnread = () => false) {
  return mount(
    defineComponent({
      setup() {
        const dialog = useTemplateRef<HTMLDialogElement>('dialog')
        return { ...useDialogBackdrop(dialog, isUnread, onBackdropClick) }
      },
      template: `
        <dialog
          ref="dialog"
          open
          @pointerdown="onPointerDown"
          @mousedown="onMouseDown"
          @click="onClick"
          @pointercancel="onPointerCancel"
        >
          <div class="panel">Inside</div>
        </dialog>
      `,
    }),
  )
}

describe('useDialogBackdrop', () => {
  it('calls the callback on a real backdrop click (pointerdown + click on dialog)', async () => {
    const onBackdropClick = vi.fn()
    const wrapper = mountBackdropHarness(onBackdropClick)

    await wrapper.get('dialog').trigger('pointerdown')
    await wrapper.get('dialog').trigger('click')

    expect(onBackdropClick).toHaveBeenCalledTimes(1)
  })

  it('ignores dragging from inside the dialog onto the backdrop', async () => {
    const onBackdropClick = vi.fn()
    const wrapper = mountBackdropHarness(onBackdropClick)

    await wrapper.get('.panel').trigger('pointerdown')
    await wrapper.get('dialog').trigger('click')

    expect(onBackdropClick).not.toHaveBeenCalled()
  })

  it('ignores dragging from the backdrop into the dialog and resets the flag', async () => {
    const onBackdropClick = vi.fn()
    const wrapper = mountBackdropHarness(onBackdropClick)

    await wrapper.get('dialog').trigger('pointerdown')
    await wrapper.get('.panel').trigger('click')
    expect(onBackdropClick).not.toHaveBeenCalled()

    // A later isolated click on the backdrop must not reuse the stale flag.
    await wrapper.get('dialog').trigger('click')
    expect(onBackdropClick).not.toHaveBeenCalled()
  })

  it('ignores an isolated click on the backdrop without prior pointerdown', async () => {
    const onBackdropClick = vi.fn()
    const wrapper = mountBackdropHarness(onBackdropClick)

    await wrapper.get('dialog').trigger('click')

    expect(onBackdropClick).not.toHaveBeenCalled()
  })

  it('resets the flag on pointercancel', async () => {
    const onBackdropClick = vi.fn()
    const wrapper = mountBackdropHarness(onBackdropClick)

    await wrapper.get('dialog').trigger('pointerdown')
    await wrapper.get('dialog').trigger('pointercancel')
    await wrapper.get('dialog').trigger('click')

    expect(onBackdropClick).not.toHaveBeenCalled()
  })

  // The second tap of a double tap on the button that opened it (#602).
  describe('while nobody can have read the window yet', () => {
    function mountUnread() {
      const onBackdropClick = vi.fn()
      const state = { unread: true }
      const wrapper = mountBackdropHarness(onBackdropClick, () => state.unread)
      const element = wrapper.get('dialog').element
      /** What the browser sends for a tap; tells whether the focus stays. */
      const press = async (target: Element = element) => {
        target.dispatchEvent(new Event('pointerdown', { bubbles: true }))
        const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true })
        target.dispatchEvent(down)
        await tap(target)
        return { keepsFocus: down.defaultPrevented }
      }
      return { wrapper, element, onBackdropClick, state, press }
    }

    it('does nothing on a tap, not later either, and keeps the focus', async () => {
      const { wrapper, element, onBackdropClick, state, press } = mountUnread()

      expect(await press()).toEqual({ keepsFocus: true })
      expect(onBackdropClick).not.toHaveBeenCalled()

      // A click without a press of its own must not use the ignored one.
      state.unread = false
      await tap(element)
      expect(onBackdropClick).not.toHaveBeenCalled()

      expect(await press()).toEqual({ keepsFocus: false })
      expect(onBackdropClick).toHaveBeenCalledOnce()
      wrapper.unmount()
    })

    it('does not pass the tap on to what the dialog lies in', async () => {
      const { wrapper, element, state, press } = mountUnread()
      const around = vi.fn()
      element.parentElement!.addEventListener('click', around)

      await press()
      expect(around).not.toHaveBeenCalled()

      state.unread = false
      await press()
      expect(around).toHaveBeenCalledOnce()
      wrapper.unmount()
    })

    it('leaves the focus inside the dialog to the browser', async () => {
      const { wrapper, press } = mountUnread()

      expect(await press(wrapper.get('.panel').element)).toEqual({ keepsFocus: false })
      wrapper.unmount()
    })
  })
})
