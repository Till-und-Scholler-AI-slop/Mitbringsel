import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount } from '@vue/test-utils'
import { createPinia, setActivePinia } from 'pinia'
import { nextTick } from 'vue'

import { createAppI18n } from '@/i18n'
import { TOAST_DURATION_MS, type ToastEnd, type ToastKind, useToastsStore } from '@/stores/toasts'

import { openAnchoredPopovers } from '@/composables/useTopLayerOrder'
import { UNREAD_MS } from '@/composables/useUnreadPause'

import AppToasts from '../AppToasts.vue'

beforeEach(() => {
  setActivePinia(createPinia())
  vi.useFakeTimers()
})

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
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

  it('shows a hint as one button, and lets clicks next to it through', async () => {
    const store = useToastsStore()
    const ends: ToastEnd[] = []
    const wrapper = mountToasts()
    store.show({
      kind: 'hint',
      text: 'Butter',
      detail: 'Chilled',
      actionLabel: 'Show',
      actionIcon: 'arrowUp',
      onEnd: (r) => ends.push(r),
    })
    await nextTick()

    expect(wrapper.get('.toasts').classes()).toContain('toasts--hint')
    const buttons = wrapper.findAll('button')
    expect(buttons.map((b) => b.text())).toEqual(['Butter, Chilled, Show'])

    await buttons[0]!.trigger('click')
    expect(ends).toEqual(['action'])
    expect(wrapper.get('.toasts').classes()).not.toContain('toasts--hint')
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

// The button of the action goes away with its toast (#583).
describe('AppToasts, the focus after an action', () => {
  // Enter and Space make a click with detail 0.
  const KEY = 0
  const FINGER = 1

  function setup({ found = true, teleportTo = null as HTMLElement | null } = {}) {
    const main = document.createElement('main')
    main.innerHTML = '<h1>List</h1><button class="back">Milk</button>'
    document.body.appendChild(main)
    const back = main.querySelector<HTMLElement>('.back')!
    const wrapper = mountToasts({ teleportTo })
    const press = async (detail: number) => {
      const action = document.querySelector<HTMLElement>('.toast .action')!
      action.focus()
      action.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
      await nextTick()
      await nextTick()
    }
    const show = async (onEnd?: () => void) => {
      useToastsStore().show({
        kind: 'success',
        text: 'Removed',
        actionLabel: 'Undo',
        focusAfterAction: () => (found ? back : null),
        onEnd,
      })
      await nextTick()
    }
    return { wrapper, main, back, press, show }
  }

  it('goes where the toast says, once the action was pressed with a key', async () => {
    const { back, press, show } = setup()
    await show()

    await press(KEY)

    expect(document.activeElement).toBe(back)
  })

  it('stays away from the page after a finger or a mouse', async () => {
    const { main, back, press, show } = setup()
    const focus = vi.spyOn(back, 'focus')
    await show()

    await press(FINGER)

    expect(focus).not.toHaveBeenCalled()
    expect(main.contains(document.activeElement)).toBe(false)
  })

  it('goes to the heading of the page if what came back is not there', async () => {
    const { main, press, show } = setup({ found: false })
    await show()

    await press(KEY)

    expect(document.activeElement).toBe(main.querySelector('h1'))
  })

  it('goes to the content of a page without a heading', async () => {
    const { main, press, show } = setup({ found: false })
    main.querySelector('h1')!.remove()
    await show()

    await press(KEY)

    expect(document.activeElement).toBe(main)
  })

  it('goes to the open dialog if what came back is behind it', async () => {
    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    dialog.innerHTML = '<h2>Settings</h2>'
    document.body.appendChild(dialog)
    const { back, press, show } = setup({ teleportTo: dialog })
    // jsdom does not know inert.
    vi.spyOn(back, 'focus').mockImplementation(() => {})
    await show()

    await press(KEY)

    expect(document.activeElement).toBe(dialog.querySelector('h2'))
  })

  it('leaves the focus where the action put it', async () => {
    const other = document.createElement('button')
    document.body.appendChild(other)
    const { press, show } = setup()
    await show(() => other.focus())

    await press(KEY)

    expect(document.activeElement).toBe(other)
  })

  it('does not press the new place while Enter is still down', async () => {
    const { back, press, show } = setup()
    await show()
    await press(KEY)
    const enter = (repeat: boolean) => {
      const down = new KeyboardEvent('keydown', { key: 'Enter', repeat, cancelable: true })
      back.dispatchEvent(down)
      return down.defaultPrevented
    }

    // The browser clicks the button only if nobody prevents the key.
    expect(enter(true)).toBe(true)
    window.dispatchEvent(new KeyboardEvent('keyup', { key: 'Enter' }))
    expect(enter(false)).toBe(false)
    expect(enter(true)).toBe(false)
  })
})

// × goes away with its toast too (#621).
describe('AppToasts, the focus after a toast is gone', () => {
  const KEY = 0
  const FINGER = 1

  async function setup({ teleportTo = null as HTMLElement | null, texts = ['A', 'B', 'C'] } = {}) {
    const main = document.createElement('main')
    main.innerHTML = '<h1>List</h1><button class="start">Milk</button>'
    document.body.appendChild(main)
    const start = main.querySelector<HTMLElement>('.start')!
    mountToasts({ teleportTo })
    const store = useToastsStore()
    start.focus()
    for (const text of texts) store.show({ kind: 'info', text })
    await nextTick()
    const closeOf = (text: string) =>
      [...document.querySelectorAll('.toast')]
        .find((toast) => toast.querySelector('.text')?.textContent === text)!
        .querySelector<HTMLElement>('.close')!
    const settle = async () => {
      await nextTick()
      await nextTick()
    }
    // Not a second press right after the last one, which counts for nothing.
    const close = async (text: string, detail = KEY) => {
      vi.advanceTimersByTime(UNREAD_MS)
      const button = closeOf(text)
      button.focus()
      button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
      await settle()
    }
    return { main, start, store, closeOf, close, settle }
  }

  it('goes to × of the next toast, then of the one before, then back to the start', async () => {
    const { start, store, closeOf, close } = await setup()

    await close('B')
    expect(document.activeElement).toBe(closeOf('C'))
    expect(store.paused).toBe(true)

    await close('C')
    expect(document.activeElement).toBe(closeOf('A'))

    await close('A')
    expect(document.activeElement).toBe(start)
    expect(store.paused).toBe(false)
  })

  it('goes to a hint, which has no ×', async () => {
    const { store, close } = await setup({ texts: ['A'] })
    store.show({ kind: 'hint', text: 'Butter', actionLabel: 'Show' })
    await nextTick()

    await close('A')

    expect(document.activeElement).toBe(document.querySelector('.hint'))
  })

  it('goes to the heading of the page if the start is gone', async () => {
    const { main, start, close } = await setup({ texts: ['A'] })
    start.remove()

    await close('A')

    expect(document.activeElement).toBe(main.querySelector('h1'))
  })

  it('goes to the open dialog if the start is behind it', async () => {
    const dialog = document.createElement('dialog')
    dialog.setAttribute('open', '')
    dialog.innerHTML = '<h2>Settings</h2>'
    document.body.appendChild(dialog)
    const { start, close } = await setup({ teleportTo: dialog, texts: ['A'] })
    // jsdom does not know inert.
    vi.spyOn(start, 'focus').mockImplementation(() => {})

    await close('A')

    expect(document.activeElement).toBe(dialog.querySelector('h2'))
  })

  it('stays away after a finger or a mouse', async () => {
    const { close } = await setup()

    await close('B', FINGER)

    expect(document.activeElement).toBe(document.body)
  })

  // The focus pauses the time only while the window is in front.
  it.each([
    ['is back at the start if the toast ran out while the user was in another window', false],
    ['stays away if the app took the toast away in front of the user', true],
  ])('%s', async (_, inFront) => {
    const { start, store, closeOf, settle } = await setup({ texts: ['A'] })
    closeOf('A').focus()
    vi.spyOn(document, 'hasFocus').mockReturnValue(inFront)

    if (inFront) store.close(store.toasts[0]!.id)
    else {
      // What the browser sends: the button is still the active element.
      closeOf('A').dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
      await nextTick()
      vi.advanceTimersByTime(TOAST_DURATION_MS)
    }
    await settle()

    expect(store.toasts).toEqual([])
    expect(document.activeElement).toBe(inFront ? document.body : start)
  })

  // A key pressed twice: the first one closed the toast.
  it('takes no second press right away, neither on the next × nor on the start', async () => {
    const { start, store, closeOf, close } = await setup({ texts: ['A', 'B'] })
    const pressed = vi.fn()
    start.addEventListener('click', pressed)
    const enter = () => {
      const down = new KeyboardEvent('keydown', { key: 'Enter', cancelable: true })
      document.activeElement!.dispatchEvent(down)
      return down.defaultPrevented
    }

    await close('A')
    closeOf('B').click()
    expect(enter()).toBe(true)
    expect(store.toasts).toHaveLength(1)
    vi.advanceTimersByTime(UNREAD_MS)
    expect(enter()).toBe(false)

    await close('B')
    start.click()
    expect(pressed).not.toHaveBeenCalled()
    // A finger may.
    start.dispatchEvent(new MouseEvent('click', { detail: FINGER }))
    expect(pressed).toHaveBeenCalledOnce()
    vi.advanceTimersByTime(UNREAD_MS)
    start.click()
    expect(pressed).toHaveBeenCalledTimes(2)
  })

  it('does not press "Undo" with the Enter that removed something', async () => {
    const { store } = await setup({ texts: [] })
    store.show({ kind: 'success', text: 'Gone', actionLabel: 'Undo', focusAction: true })
    await nextTick()
    const undo = document.querySelector<HTMLElement>('.toast .action')!
    expect(document.activeElement).toBe(undo)

    const held = new KeyboardEvent('keydown', { key: 'Enter', repeat: true, cancelable: true })
    undo.dispatchEvent(held)

    // The browser clicks the button only if nobody prevents the key.
    expect(held.defaultPrevented).toBe(true)
  })
})

describe('AppToasts, a new toast in a full stack', () => {
  function setup(kinds: ToastKind[]) {
    mountToasts()
    const store = useToastsStore()
    const show = (kind: ToastKind, text: string) =>
      store.show({ kind, text, actionLabel: 'Undo', onEnd: () => gone.push(text) })
    const gone: string[] = []
    kinds.forEach((kind, i) => show(kind, 'ABC'[i]!))
    return { store, show, gone }
  }

  it.each<[string, ToastKind[], number, ToastKind, string[]]>([
    ['the oldest', ['info', 'info', 'info'], -1, 'info', ['A']],
    ['the oldest without the focus', ['info', 'info', 'info'], 0, 'info', ['B']],
    ['the oldest, with the focus on another', ['info', 'info', 'info'], 1, 'info', ['A']],
    ['a hint', ['info', 'hint', 'info'], 0, 'info', ['B']],
    ['the oldest, with the focus on the hint', ['info', 'hint', 'info'], 1, 'info', ['A']],
    ['itself as a hint, with the focus on another', ['info', 'info', 'info'], 0, 'hint', ['D']],
  ])('pushes out %s', async (_, kinds, focused, kind, expected) => {
    const { store, show, gone } = setup(kinds)
    await nextTick()
    const focus = document.querySelectorAll<HTMLElement>('.toast .action, .hint')[focused]
    focus?.focus()

    show(kind, 'D')
    await nextTick()

    expect(gone).toEqual(expected)
    expect(store.toasts).toHaveLength(3)
    expect(document.activeElement).toBe(focus ?? document.body)
  })
})

describe('AppToasts top layer', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover
    delete (HTMLElement.prototype as Partial<HTMLElement>).hidePopover
    openAnchoredPopovers.value = 0
  })

  function stubPopoverApi() {
    const calls: string[] = []
    Object.assign(HTMLElement.prototype, {
      showPopover: vi.fn(() => calls.push('show')),
      hidePopover: vi.fn(() => calls.push('hide')),
    })
    return calls
  }

  it('is a manual popover, shown on mount, still a single live region', () => {
    const calls = stubPopoverApi()
    const wrapper = mountToasts()
    const stack = wrapper.get('.toasts')

    expect(stack.attributes('popover')).toBe('manual')
    expect(stack.attributes('role')).toBe('status')
    expect(stack.attributes('aria-live')).toBe('polite')
    expect(calls).toEqual(['hide', 'show'])
  })

  it('has no popover attribute and calls nothing without the Popover API', () => {
    const wrapper = mountToasts()
    expect(wrapper.get('.toasts').attributes('popover')).toBeUndefined()
  })

  it('shows itself again when a suggestions popover opens, not when it closes', async () => {
    const calls = stubPopoverApi()
    mountToasts()
    calls.length = 0

    openAnchoredPopovers.value = 1
    await nextTick()
    expect(calls).toEqual(['hide', 'show'])

    calls.length = 0
    openAnchoredPopovers.value = 0
    await nextTick()
    expect(calls).toEqual([])
  })

  it('does not show itself again for a new toast', async () => {
    const calls = stubPopoverApi()
    mountToasts()
    openAnchoredPopovers.value = 1
    await nextTick()
    calls.length = 0

    useToastsStore().show({ kind: 'error', text: 'Failed' })
    await nextTick()
    expect(calls).toEqual([])
  })

  it('shows itself again after moving into a dialog', async () => {
    const dialog = document.createElement('div')
    document.body.append(dialog)
    const calls = stubPopoverApi()
    const wrapper = mountToasts()
    calls.length = 0

    await wrapper.setProps({ teleportTo: dialog })
    await nextTick()

    expect(calls).toEqual(['hide', 'show'])
  })

  it('puts the focus back into the stack when it shows itself again', async () => {
    stubPopoverApi()
    const wrapper = mountToasts()
    useToastsStore().show({ kind: 'success', text: 'A', actionLabel: 'Undo' })
    await nextTick()
    // jsdom hides [popover]:not(:popover-open), so a real focus is impossible;
    // pretend the action button had it and check it is focused again.
    const action = wrapper.get('.action').element as HTMLElement
    vi.spyOn(document, 'activeElement', 'get').mockReturnValue(action)
    const focus = vi.spyOn(action, 'focus')

    openAnchoredPopovers.value = 1
    await nextTick()

    expect(focus).toHaveBeenCalledTimes(1)
  })
})
