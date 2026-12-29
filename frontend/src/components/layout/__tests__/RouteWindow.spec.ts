import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, ref } from 'vue'

import { createAppI18n } from '@/i18n'
import { stopReadingClock, tap } from '@/test/helpers'

import RouteWindow from '../RouteWindow.vue'

// RouteWindow with a slotted nested dialog; `shown` unmounts it the way a
// route change (or a resize to the phone) does.
async function mountWindow(props: { subtitle?: string; fit?: boolean } = {}) {
  const shown = ref(true)
  const closes: number[] = []
  const Host = defineComponent({
    setup() {
      return () =>
        shown.value
          ? h(
              RouteWindow,
              { title: 'Manage household', ...props, onClose: () => closes.push(1) },
              () => h('dialog', { class: 'inner' }, 'inner'),
            )
          : h('p', 'page')
    },
  })
  const wrapper = mount(Host, {
    global: { plugins: [createAppI18n(['en'], null)] },
    attachTo: document.body,
  })
  await flushPromises()
  const dialog = () => wrapper.get('dialog.window').element as HTMLDialogElement
  return { wrapper, shown, closes, dialog }
}

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

describe('RouteWindow', () => {
  it('opens as a modal window labelled by its title, with the line below', async () => {
    const { wrapper, dialog } = await mountWindow({ subtitle: 'WG' })

    expect(dialog().open).toBe(true)
    expect(dialog().getAttribute('aria-modal')).toBe('true')
    expect(dialog().getAttribute('aria-labelledby')).toBe(wrapper.get('h1').attributes('id'))
    expect(wrapper.get('h1').text()).toBe('Manage household')
    expect(wrapper.get('.desktop-sub').text()).toBe('WG')
  })

  it('has a fixed height unless it fits its content', async () => {
    const fixed = await mountWindow()
    expect(fixed.wrapper.get('.frame').classes()).not.toContain('frame--fit')
    expect(fixed.wrapper.find('.desktop-sub').exists()).toBe(false)
    fixed.wrapper.unmount()

    const fit = await mountWindow({ fit: true })
    expect(fit.wrapper.get('.frame').classes()).toContain('frame--fit')
  })

  it('emits close once for the close button', async () => {
    const { wrapper, closes } = await mountWindow()

    await wrapper.get('.close-btn').trigger('click')

    expect(closes).toHaveLength(1)
  })

  it('emits close for Escape on the window and leaves closing to the route', async () => {
    const { closes, dialog } = await mountWindow()

    const cancel = new Event('cancel', { cancelable: true })
    dialog().dispatchEvent(cancel)

    expect(cancel.defaultPrevented).toBe(true)
    expect(closes).toHaveLength(1)
    expect(dialog().open).toBe(true)
  })

  it('ignores Escape that closes a dialog inside it', async () => {
    const { wrapper, closes } = await mountWindow()

    wrapper
      .get('dialog.inner')
      .element.dispatchEvent(new Event('cancel', { cancelable: true, bubbles: true }))

    expect(closes).toHaveLength(0)
  })

  // Chrome closes dialogs opened without a user activation in between
  // together: a cancel that cannot be prevented, then close.
  it('emits close once for a cancel it cannot prevent followed by close', async () => {
    const { closes, dialog } = await mountWindow()

    dialog().dispatchEvent(new Event('cancel', { cancelable: false }))
    dialog().close()
    await flushPromises()

    expect(closes).toHaveLength(1)
  })

  it('emits close when the browser closes it without a cancel', async () => {
    const { closes, dialog } = await mountWindow()

    dialog().close()
    await flushPromises()

    expect(closes).toHaveLength(1)
  })

  it('emits close for a press that starts and ends on the backdrop only', async () => {
    const { wrapper, closes } = await mountWindow()

    await wrapper.get('.frame').trigger('pointerdown')
    await wrapper.get('dialog.window').trigger('click')
    expect(closes).toHaveLength(0)

    await wrapper.get('dialog.window').trigger('pointerdown')
    await wrapper.get('dialog.window').trigger('click')
    expect(closes).toHaveLength(1)
  })

  // The second click of a double click on the link that opened it (#602).
  it('ignores a click on the backdrop right after it opened, but not "Close"', async () => {
    const clock = stopReadingClock()
    const { wrapper, closes, dialog } = await mountWindow()
    const clickBeside = async () => {
      await wrapper.get('dialog.window').trigger('pointerdown')
      await tap(dialog())
    }

    await clickBeside()
    expect(closes).toHaveLength(0)
    await tap(wrapper.get('.close-btn').element)
    expect(closes).toHaveLength(1)

    clock.pass()
    await clickBeside()
    expect(closes).toHaveLength(2)
  })

  it('closes without emitting and gives the focus back when it unmounts', async () => {
    const before = document.createElement('button')
    document.body.appendChild(before)
    before.focus()
    const { wrapper, shown, closes, dialog } = await mountWindow()
    const el = dialog()
    ;(wrapper.get('.close-btn').element as HTMLButtonElement).focus()

    shown.value = false
    await flushPromises()

    expect(el.open).toBe(false)
    expect(closes).toHaveLength(0)
    expect(document.activeElement).toBe(before)
  })
})
