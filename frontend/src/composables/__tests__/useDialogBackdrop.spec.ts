import { describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { defineComponent, useTemplateRef } from 'vue'

import { useDialogBackdrop } from '../useDialogBackdrop'

function mountBackdropHarness(onBackdropClick: () => void) {
  return mount(
    defineComponent({
      setup() {
        const dialog = useTemplateRef<HTMLDialogElement>('dialog')
        return { ...useDialogBackdrop(dialog, onBackdropClick) }
      },
      template: `
        <dialog
          ref="dialog"
          open
          @pointerdown="onPointerDown"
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
})
