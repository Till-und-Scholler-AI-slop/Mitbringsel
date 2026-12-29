import { afterEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'

import { UNREAD_MS } from '@/composables/useUnreadPause'
import { mountDialog as mountWithDialog, stopReadingClock, tap } from '@/test/helpers'

import BaseDialog from '../BaseDialog.vue'

afterEach(() => {
  vi.restoreAllMocks()
})

function mountDialog(open: boolean) {
  return mountWithDialog(BaseDialog, {
    props: { open, title: 'Create household', 'onUpdate:open': vi.fn() },
    slots: { default: '<p class="content">Hello</p>' },
  })
}

describe('BaseDialog', () => {
  it('shows a subtitle below the title', () => {
    const wrapper = mountWithDialog(BaseDialog, {
      props: { title: 'Mehmet', 'onUpdate:open': vi.fn() },
      slots: { subtitle: '<span class="chip">Admin</span>' },
    })

    expect(wrapper.get('.heading h2 + .chip').text()).toBe('Admin')
  })

  it('shows the leading slot in front of the title', () => {
    const wrapper = mountWithDialog(BaseDialog, {
      props: { title: 'WG Kaiserstraße', 'onUpdate:open': vi.fn() },
      slots: { leading: '<span class="house">H</span>' },
    })

    expect(wrapper.get('.header > .house + .heading h2').text()).toBe('WG Kaiserstraße')
    expect(wrapper.get('.header').classes()).toContain('header--leading')
  })

  it('shows the actions slot in front of the close button, which may have its own name', () => {
    const wrapper = mountWithDialog(BaseDialog, {
      props: { title: 'Filter', closeLabel: 'Close without applying', 'onUpdate:open': vi.fn() },
      slots: { actions: '<button class="reset">Reset</button>' },
    })

    expect(wrapper.get('.header > .reset + .close').attributes('aria-label')).toBe(
      'Close without applying',
    )
  })

  it('puts the first focus on the close button only with autofocusClose', () => {
    const plain = mountDialog(true)
    expect(plain.get('.close').attributes('autofocus')).toBeUndefined()

    const wrapper = mountWithDialog(BaseDialog, {
      props: { title: 'Filter', autofocusClose: true, 'onUpdate:open': vi.fn() },
      slots: { actions: '<button class="reset">Reset</button>' },
    })
    expect(wrapper.get('.close').attributes('autofocus')).toBeDefined()
    expect(wrapper.get('.reset').attributes('autofocus')).toBeUndefined()
  })

  it('lets only a part of the content scroll with innerScroll', () => {
    const wrapper = mountWithDialog(BaseDialog, {
      props: { title: 'WG Kaiserstraße', innerScroll: true, 'onUpdate:open': vi.fn() },
      slots: { default: '<p class="content">Hello</p>' },
    })

    expect(wrapper.get('.panel').classes()).toContain('panel--inner-scroll')
    expect(wrapper.find('.body').exists()).toBe(false)
    expect(wrapper.get('.panel > .content').text()).toBe('Hello')
  })

  it('keeps its usual layout without leading slot and innerScroll', () => {
    const wrapper = mountDialog(true)

    expect(wrapper.get('.panel').classes()).not.toContain('panel--inner-scroll')
    expect(wrapper.get('.header').classes()).not.toContain('header--leading')
    expect(wrapper.find('.body').exists()).toBe(false)
    expect(wrapper.get('.panel > .content').text()).toBe('Hello')
  })

  it('is closed while open is false', () => {
    const wrapper = mountDialog(false)

    expect(wrapper.get('dialog').attributes('open')).toBeUndefined()
  })

  it('opens as a modal when mounted open', () => {
    const wrapper = mountDialog(true)

    expect(wrapper.get('dialog').attributes('open')).toBeDefined()
    expect(wrapper.get('.content').text()).toBe('Hello')
  })

  it('opens and closes with the open prop', async () => {
    const wrapper = mountDialog(false)

    await wrapper.setProps({ open: true })
    expect(wrapper.get('dialog').attributes('open')).toBeDefined()

    await wrapper.setProps({ open: false })
    expect(wrapper.get('dialog').attributes('open')).toBeUndefined()
  })

  it('is named by its title', () => {
    const wrapper = mountDialog(true)

    const title = wrapper.get('h2')
    expect(title.text()).toBe('Create household')
    expect(wrapper.get('dialog').attributes('aria-labelledby')).toBe(title.attributes('id'))
  })

  it('reports false when the close button is used', async () => {
    const wrapper = mountDialog(true)

    await wrapper.get('button[aria-label="Close"]').trigger('click')

    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('reports false when the browser closes it (Escape)', async () => {
    const wrapper = mountDialog(true)

    await wrapper.get('dialog').trigger('close')

    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('closes on a click on the dimmed area but not on the panel', async () => {
    const wrapper = mountDialog(true)

    await wrapper.get('.panel').trigger('click')
    expect(wrapper.emitted('update:open')).toBeUndefined()

    await wrapper.get('dialog').trigger('pointerdown')
    await wrapper.get('dialog').trigger('click')
    expect(wrapper.emitted('update:open')).toEqual([[false]])
  })

  it('stays open when dragging from the panel onto the dimmed area', async () => {
    const wrapper = mountDialog(true)

    await wrapper.get('.panel').trigger('pointerdown')
    await wrapper.get('dialog').trigger('click')

    expect(wrapper.emitted('update:open')).toBeUndefined()
    expect(wrapper.get('dialog').attributes('open')).toBeDefined()
  })

  // The second tap of a double tap must not answer a question nobody has read (#584).
  describe('a tap right after it opened', () => {
    function mountQuestion(props: Record<string, unknown> = {}) {
      const answered = vi.fn()
      const wrapper = mountWithDialog(BaseDialog, {
        props: { title: 'Delete?', ...props },
        slots: { default: () => h('button', { class: 'yes', onClick: answered }, 'Delete') },
      })
      const yes = wrapper.get('.yes')
      return { wrapper, answered, yes, tapYes: (detail?: number) => tap(yes.element, detail) }
    }

    it('answers nothing, and later taps count', async () => {
      const clock = stopReadingClock()
      const { answered, yes, tapYes } = mountQuestion()

      await tapYes()
      clock.pass(UNREAD_MS - 1)
      // The second click of a mouse.
      await tapYes(2)
      expect(answered).not.toHaveBeenCalled()
      expect(yes.attributes()).toEqual({ class: 'yes' })

      clock.pass(1)
      await tapYes()
      expect(answered).toHaveBeenCalledOnce()
    })

    it('does not send a form either', async () => {
      const clock = stopReadingClock()
      const sent = vi.fn((event: Event) => event.preventDefault())
      const wrapper = mountWithDialog(BaseDialog, {
        props: { title: 'Name' },
        slots: { default: () => h('form', { onSubmit: sent }, [h('button', { class: 'send' })]) },
      })

      await tap(wrapper.get('.send').element)
      expect(sent).not.toHaveBeenCalled()

      clock.pass()
      await tap(wrapper.get('.send').element)
      expect(sent).toHaveBeenCalledOnce()
    })

    it('counts Enter and Space at once: the focus starts on nothing that answers', async () => {
      stopReadingClock()
      const { answered, tapYes } = mountQuestion()

      await tapYes(0)

      expect(answered).toHaveBeenCalledOnce()
    })

    it('closes with the × and Escape at once', async () => {
      stopReadingClock()
      const { wrapper } = mountQuestion()
      // On the icon in the button.
      await tap(wrapper.get('.close svg').element)
      expect(wrapper.props('open')).toBe(false)

      await wrapper.setProps({ open: true })
      const escape = new Event('cancel', { cancelable: true })
      wrapper.get('dialog').element.dispatchEvent(escape)
      expect(escape.defaultPrevented).toBe(false)
      await wrapper.get('dialog').trigger('close')
      expect(wrapper.props('open')).toBe(false)
    })

    // Or a following Enter would press what the ignored tap landed on (#612).
    it('does not move the focus, except to a text field or the ×', async () => {
      const clock = stopReadingClock()
      const wrapper = mountWithDialog(BaseDialog, {
        props: { title: 'Item', step: 0 },
        slots: {
          default: () => [
            h('p', { class: 'text' }, 'Really?'),
            h('button', { class: 'yes' }, h('span', { class: 'label' }, 'Delete')),
            h('input', { class: 'check', type: 'checkbox' }),
            h('input', { class: 'name' }),
            h('textarea', { class: 'note' }),
          ],
        },
      })
      /** Which of them a press with a finger or the mouse gives the focus to. */
      const focusable = (detail = 1) =>
        ['.text', '.yes', '.label', '.check', '.name', '.note', '.close svg'].filter((selector) => {
          const press = new MouseEvent('mousedown', { bubbles: true, cancelable: true, detail })
          return wrapper.get(selector).element.dispatchEvent(press)
        })
      const all = focusable(0) // From a screen reader: like a key.
      expect(all).toHaveLength(7)

      expect(focusable()).toEqual(['.name', '.note', '.close svg'])
      clock.pass(UNREAD_MS - 1)
      expect(focusable(2)).toEqual(['.name', '.note', '.close svg'])
      clock.pass(1)
      expect(focusable()).toEqual(all)

      // A new question in place has the pause again.
      await wrapper.setProps({ step: 1 })
      expect(focusable()).toEqual(['.name', '.note', '.close svg'])
    })

    // On a phone the button that opens a sheet is mostly above it (#602).
    it('does not close on the dimmed area, and later taps there do', async () => {
      const clock = stopReadingClock()
      const { wrapper } = mountQuestion({ step: 0 })
      const tapBeside = async () => {
        await wrapper.get('dialog').trigger('pointerdown')
        await tap(wrapper.get('dialog').element)
      }

      await tapBeside()
      clock.pass(UNREAD_MS - 1)
      await tapBeside()
      expect(wrapper.props('open')).toBe(true)

      // A new question in place has the pause again.
      clock.pass(1)
      await wrapper.setProps({ step: 1 })
      await tapBeside()
      expect(wrapper.props('open')).toBe(true)

      clock.pass()
      expect(wrapper.props('open')).toBe(true)
      await tapBeside()
      expect(wrapper.props('open')).toBe(false)
    })

    it('starts again when it opens again or asks something new', async () => {
      const clock = stopReadingClock()
      const { wrapper, answered, tapYes } = mountQuestion({ step: 0 })
      clock.pass()

      await wrapper.setProps({ step: 1 })
      await tapYes()
      expect(answered).not.toHaveBeenCalled()

      clock.pass()
      await wrapper.setProps({ open: false })
      await wrapper.setProps({ open: true })
      await tapYes()
      expect(answered).not.toHaveBeenCalled()

      clock.pass()
      await tapYes()
      expect(answered).toHaveBeenCalledOnce()
    })

    // A phone that is slow to draw, or a question that came up while the app
    // was in the background: there are no frames until the user is back.
    it('counts from when it can be seen', async () => {
      const clock = stopReadingClock()
      const frames: FrameRequestCallback[] = []
      vi.mocked(window.requestAnimationFrame).mockImplementation((draw) => frames.push(draw))
      const { answered, tapYes } = mountQuestion()

      clock.pass(60_000)
      await tapYes()
      frames.shift()!(0)
      await tapYes()
      frames.shift()!(0)
      await tapYes()
      expect(answered).not.toHaveBeenCalled()

      clock.pass()
      await tapYes()
      expect(answered).toHaveBeenCalledOnce()
    })
  })

  describe('locked', () => {
    function mountLocked() {
      return mountWithDialog(BaseDialog, {
        props: { open: true, locked: true, title: 'Busy', 'onUpdate:open': vi.fn() },
      })
    }

    it('disables the close button and ignores the dimmed area', async () => {
      const wrapper = mountLocked()

      expect(wrapper.get('button[aria-label="Close"]').attributes('disabled')).toBeDefined()
      await wrapper.get('dialog').trigger('pointerdown')
      await wrapper.get('dialog').trigger('click')

      expect(wrapper.emitted('update:open')).toBeUndefined()
      expect(wrapper.get('dialog').attributes('open')).toBeDefined()
    })

    it('keeps the dialog open on Escape', async () => {
      const wrapper = mountLocked()
      const event = new Event('cancel', { cancelable: true })

      wrapper.get('dialog').element.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(true)
    })

    it('opens again when the browser closes it anyway (second Escape)', async () => {
      const wrapper = mountLocked()
      const element = wrapper.get('dialog').element as HTMLDialogElement

      element.close()
      await wrapper.get('dialog').trigger('close')

      expect(wrapper.emitted('update:open')).toBeUndefined()
      expect(element.open).toBe(true)
    })

    it('does not reopen when the parent closes it', async () => {
      const wrapper = mountLocked()

      await wrapper.setProps({ open: false })

      expect(wrapper.get('dialog').attributes('open')).toBeUndefined()
    })

    it('lets Escape through when not locked', () => {
      const wrapper = mountDialog(true)
      const event = new Event('cancel', { cancelable: true })

      wrapper.get('dialog').element.dispatchEvent(event)

      expect(event.defaultPrevented).toBe(false)
    })
  })
})
