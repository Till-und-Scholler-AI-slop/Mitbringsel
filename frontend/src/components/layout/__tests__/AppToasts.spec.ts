import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'

import { createAppI18n } from '@/i18n'
import { TOAST_DURATION_MS, type ToastEnd, useToastsStore } from '@/stores/toasts'

import AppToasts from '../AppToasts.vue'

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

function mountToasts(
  props: { sidebar?: boolean; bottomBar?: boolean; teleportTo?: HTMLElement | null } = {},
) {
  return mount(AppToasts, {
    props,
    global: { plugins: [createAppI18n(['en'], null)] },
    attachTo: document.body,
  })
}

// jsdom has no PointerEvent; a MouseEvent with pointerType is what the
// handler reads.
function pointer(type: 'pointerenter' | 'pointerleave', pointerType: string) {
  const event = new MouseEvent(type)
  Object.defineProperty(event, 'pointerType', { value: pointerType })
  return event
}

describe('AppToasts', () => {
  it('shows the toasts of the store in a live region, newest last', async () => {
    const store = useToastsStore()
    const wrapper = mountToasts()

    store.show({ kind: 'info', text: 'First' })
    store.show({ kind: 'success', text: 'Second' })
    await nextTick()

    expect(wrapper.get('.toasts').attributes('aria-live')).toBe('polite')
    expect(wrapper.findAll('.text').map((text) => text.text())).toEqual(['First', 'Second'])
  })

  it('passes action and close on to the store', async () => {
    const store = useToastsStore()
    const ends: ToastEnd[] = []
    const wrapper = mountToasts()
    store.show({ kind: 'success', text: 'A', actionLabel: 'Undo', onEnd: (r) => ends.push(r) })
    store.show({ kind: 'info', text: 'B', onEnd: (r) => ends.push(r) })
    await nextTick()

    await wrapper.get('.action').trigger('click')
    await wrapper.get('button[aria-label="Close message"]').trigger('click')

    expect(ends).toEqual(['action', 'closed'])
    expect(store.toasts).toHaveLength(0)
  })

  it('pauses while a mouse is over the stack, not for a finger', async () => {
    const store = useToastsStore()
    const wrapper = mountToasts()
    store.show({ kind: 'info', text: 'A' })
    await nextTick()
    const stack = wrapper.get('.toasts').element

    stack.dispatchEvent(pointer('pointerenter', 'touch'))
    await nextTick()
    expect(store.paused).toBe(false)

    stack.dispatchEvent(pointer('pointerenter', 'mouse'))
    await nextTick()
    expect(store.paused).toBe(true)
    vi.advanceTimersByTime(TOAST_DURATION_MS)
    expect(store.toasts).toHaveLength(1)

    stack.dispatchEvent(pointer('pointerleave', 'mouse'))
    await nextTick()
    expect(store.paused).toBe(false)
  })

  it('pauses while the focus is in the stack', async () => {
    const store = useToastsStore()
    const wrapper = mountToasts()
    store.show({ kind: 'success', text: 'A', actionLabel: 'Undo' })
    await nextTick()
    const action = wrapper.get('.action').element as HTMLButtonElement
    const close = wrapper.get('button[aria-label="Close message"]').element as HTMLButtonElement

    action.focus()
    await nextTick()
    expect(store.paused).toBe(true)

    // Moving within the stack keeps it paused, leaving it does not.
    close.focus()
    await nextTick()
    expect(store.paused).toBe(true)
    close.blur()
    await nextTick()
    expect(store.paused).toBe(false)
  })

  it('does not start the next toast paused after the last one went away', async () => {
    const store = useToastsStore()
    const wrapper = mountToasts()
    const first = store.show({ kind: 'info', text: 'A' })
    await nextTick()
    wrapper.get('.toasts').element.dispatchEvent(pointer('pointerenter', 'mouse'))
    await nextTick()

    store.close(first)
    await nextTick()
    store.show({ kind: 'info', text: 'B' })

    expect(store.paused).toBe(false)
  })

  it('sets layout classes only when sidebar or bottomBar are active', async () => {
    const wrapper = mountToasts()
    expect(wrapper.get('.toasts').classes()).toEqual(['toasts'])

    await wrapper.setProps({ sidebar: true })
    expect(wrapper.get('.toasts').classes()).toContain('toasts--sidebar')
    expect(wrapper.get('.toasts').classes()).not.toContain('toasts--bottom-bar')

    await wrapper.setProps({ sidebar: true, bottomBar: true })
    expect(wrapper.get('.toasts').classes()).toContain('toasts--sidebar')
    expect(wrapper.get('.toasts').classes()).toContain('toasts--bottom-bar')

    await wrapper.setProps({ sidebar: false, bottomBar: false })
    expect(wrapper.get('.toasts').classes()).toEqual(['toasts'])
  })

  it('teleports into the target dialog when teleportTo is set and keeps buttons clickable', async () => {
    const store = useToastsStore()
    const ends: ToastEnd[] = []
    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    document.body.appendChild(dialog)

    const wrapper = mountToasts()
    store.show({ kind: 'success', text: 'Saved', actionLabel: 'Undo', onEnd: (r) => ends.push(r) })
    store.show({ kind: 'error', text: 'Failed', onEnd: (r) => ends.push(r) })
    await nextTick()

    expect(wrapper.find('.toasts').exists()).toBe(true)
    expect(dialog.querySelector('.toasts')).toBeNull()

    await wrapper.setProps({ teleportTo: dialog })

    const stack = dialog.querySelector('.toasts')
    expect(stack).not.toBeNull()
    expect(stack?.getAttribute('role')).toBe('status')
    expect(stack?.getAttribute('aria-live')).toBe('polite')
    expect(wrapper.find('.toasts').exists()).toBe(false)

    ;(stack!.querySelector('.action') as HTMLButtonElement).click()
    await nextTick()
    ;(stack!.querySelector('button[aria-label="Close message"]') as HTMLButtonElement).click()
    await nextTick()

    expect(ends).toEqual(['action', 'closed'])
    expect(store.toasts).toHaveLength(0)
  })

  it('does not focus the action button when teleportTo is set', async () => {
    const store = useToastsStore()
    const dialog = document.createElement('dialog')
    const dialogButton = document.createElement('button')
    dialog.setAttribute('open', '')
    dialog.appendChild(dialogButton)
    document.body.appendChild(dialog)
    dialogButton.focus()

    mountToasts({ teleportTo: dialog })
    store.show({ kind: 'success', text: 'Removed', actionLabel: 'Undo', focusAction: true })
    await nextTick()

    const action = dialog.querySelector('.action') as HTMLButtonElement
    expect(action).not.toBeNull()
    expect(document.activeElement).toBe(dialogButton)
  })

  it('resets hovered pause state when teleportTo changes', async () => {
    const store = useToastsStore()
    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    document.body.appendChild(dialog)

    const wrapper = mountToasts()
    store.show({ kind: 'info', text: 'A' })
    await nextTick()

    wrapper.get('.toasts').element.dispatchEvent(pointer('pointerenter', 'mouse'))
    await nextTick()
    expect(store.paused).toBe(true)

    await wrapper.setProps({ teleportTo: dialog })
    expect(store.paused).toBe(false)

    dialog.querySelector('.toasts')!.dispatchEvent(pointer('pointerenter', 'mouse'))
    await nextTick()
    expect(store.paused).toBe(true)

    await wrapper.setProps({ teleportTo: null })
    expect(store.paused).toBe(false)
  })

  it('adds toasts--modal only while teleportTo is set', async () => {
    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    document.body.appendChild(dialog)

    const wrapper = mountToasts()
    expect(wrapper.get('.toasts').classes()).not.toContain('toasts--modal')

    await wrapper.setProps({ teleportTo: dialog })
    const teleported = dialog.querySelector('.toasts')
    expect(teleported).not.toBeNull()
    expect(teleported!.classList.contains('toasts--modal')).toBe(true)

    await wrapper.setProps({ teleportTo: null })
    expect(wrapper.get('.toasts').classes()).not.toContain('toasts--modal')
  })
})
