import { afterEach, describe, expect, it, vi } from 'vitest'

import { mountDialog as mountWithDialog } from '@/test/helpers'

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
