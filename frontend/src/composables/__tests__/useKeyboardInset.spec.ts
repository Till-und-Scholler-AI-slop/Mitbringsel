import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { useKeyboardInset, useKeyboardOpen } from '../useKeyboardInset'

/** A visual viewport jsdom does not have: height and scale change by hand. */
class FakeViewport extends EventTarget {
  height = 800
  scale = 1
  offsetTop = 0

  resize(height: number) {
    this.height = height
    this.dispatchEvent(new Event('resize'))
  }
}

describe('useKeyboardInset', () => {
  let viewport: FakeViewport
  let scrollTo: ReturnType<typeof vi.fn>
  const root = document.documentElement

  beforeEach(() => {
    viewport = new FakeViewport()
    vi.stubGlobal('visualViewport', viewport)
    vi.spyOn(root, 'clientHeight', 'get').mockReturnValue(800)
    vi.stubGlobal('scrollY', 120)
    scrollTo = vi.fn()
    vi.stubGlobal('scrollTo', scrollTo)
  })

  afterEach(() => {
    root.style.removeProperty('--keyboard-inset')
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function setup(enabled = () => true) {
    const input = document.createElement('input')
    document.body.append(input)
    const element = ref<HTMLElement | null>(input)
    const scope = effectScope()
    scope.run(() => useKeyboardInset(() => element.value, enabled))
    return { input, scope }
  }

  const inset = () => root.style.getPropertyValue('--keyboard-inset')

  it('sets the keyboard height and scrolls back once when the keyboard opens', () => {
    const { input, scope } = setup()

    input.dispatchEvent(new Event('focus'))
    viewport.resize(460)

    expect(inset()).toBe('340px')
    expect(scrollTo).toHaveBeenCalledExactlyOnceWith(0, 120)

    // The suggestion strip of the keyboard changes its height: only the inset follows.
    viewport.resize(420)
    expect(inset()).toBe('380px')
    expect(scrollTo).toHaveBeenCalledOnce()

    scope.stop()
  })

  it('scrolls back to the position of the tap when the keyboard reopens without a new focus', () => {
    const { input, scope } = setup()

    input.dispatchEvent(new Event('focus'))
    viewport.resize(460)
    // Keyboard swiped away, the field keeps its focus; the user scrolls on.
    viewport.resize(800)
    expect(inset()).toBe('')
    vi.stubGlobal('scrollY', 300)

    input.dispatchEvent(new Event('pointerdown'))
    viewport.resize(460)

    expect(inset()).toBe('340px')
    expect(scrollTo).toHaveBeenLastCalledWith(0, 300)
    scope.stop()
  })

  it('removes the inset on blur', () => {
    const { input, scope } = setup()

    input.dispatchEvent(new Event('focus'))
    viewport.resize(460)
    input.dispatchEvent(new Event('blur'))

    expect(inset()).toBe('')
    scope.stop()
  })

  it('does nothing without focus, when disabled, while zoomed, or for a small difference', () => {
    const enabled = ref(false)
    const { input, scope } = setup(() => enabled.value)

    viewport.resize(460)
    expect(inset()).toBe('')

    input.dispatchEvent(new Event('focus'))
    viewport.resize(450)
    expect(inset()).toBe('')

    enabled.value = true
    viewport.scale = 2
    viewport.resize(440)
    expect(inset()).toBe('')

    viewport.scale = 1
    viewport.resize(780)
    expect(inset()).toBe('')
    expect(scrollTo).not.toHaveBeenCalled()

    scope.stop()
  })

  it('removes its listeners and the inset when the scope ends', () => {
    const { input, scope } = setup()

    input.dispatchEvent(new Event('focus'))
    viewport.resize(460)
    scope.stop()

    expect(inset()).toBe('')
    input.dispatchEvent(new Event('focus'))
    viewport.resize(400)
    expect(inset()).toBe('')
  })
})

describe('useKeyboardOpen', () => {
  const root = document.documentElement
  let viewport: FakeViewport
  let scope: ReturnType<typeof effectScope> | undefined

  beforeEach(() => {
    viewport = new FakeViewport()
    vi.stubGlobal('visualViewport', viewport)
  })

  afterEach(() => {
    scope?.stop()
    scope = undefined
    root.style.removeProperty('--keyboard-inset')
    document.body.replaceChildren()
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function open() {
    scope = effectScope()
    return scope.run(() => useKeyboardOpen())!
  }

  function field(type = 'text') {
    const input = document.createElement('input')
    input.type = type
    document.body.append(input)
    return input
  }

  it('follows the keyboard inset another part of the page sets', async () => {
    const isOpen = open()
    expect(isOpen.value).toBe(false)

    root.style.setProperty('--keyboard-inset', '340px')
    await nextTick()
    // MutationObserver callbacks run as a microtask.
    await Promise.resolve()
    expect(isOpen.value).toBe(true)

    root.style.removeProperty('--keyboard-inset')
    await Promise.resolve()
    expect(isOpen.value).toBe(false)
  })

  it('does not count an inset of zero as open', async () => {
    const isOpen = open()

    root.style.setProperty('--keyboard-inset', '0px')
    await Promise.resolve()
    expect(isOpen.value).toBe(false)
  })

  it('starts open when the keyboard is already up and stops watching with its scope', async () => {
    root.style.setProperty('--keyboard-inset', '300px')
    const isOpen = open()
    expect(isOpen.value).toBe(true)

    scope!.stop()
    root.style.removeProperty('--keyboard-inset')
    await Promise.resolve()
    expect(isOpen.value).toBe(true)
  })

  // Android with interactive-widget=resizes-content: the layout shrinks with
  // the visual viewport, so useKeyboardInset never sets the variable.
  it('sees the keyboard itself while a text field has focus and the viewport shrank', () => {
    const isOpen = open()
    const input = field()

    input.focus()
    expect(isOpen.value).toBe(false)
    viewport.resize(450)
    expect(isOpen.value).toBe(true)

    // Swiped away with the focus kept, then opened again by a tap.
    viewport.resize(800)
    expect(isOpen.value).toBe(false)
    viewport.resize(450)
    expect(isOpen.value).toBe(true)

    input.blur()
    expect(isOpen.value).toBe(false)
  })

  it('stays open while the focus moves from one text field to the next', () => {
    const isOpen = open()
    const first = field()
    const second = document.createElement('textarea')
    document.body.append(second)

    first.focus()
    viewport.resize(450)
    second.focus()

    expect(isOpen.value).toBe(true)
  })

  it('ignores a small change, pinch zoom, and fields without a keyboard', () => {
    const isOpen = open()

    field('checkbox').focus()
    viewport.resize(450)
    expect(isOpen.value).toBe(false)

    viewport.resize(800)
    const input = field()
    input.focus()
    viewport.resize(760)
    expect(isOpen.value).toBe(false)

    viewport.scale = 2
    viewport.resize(400)
    expect(isOpen.value).toBe(false)
  })

  it('stops watching the focus and the viewport with its scope', () => {
    const isOpen = open()
    const input = field()

    scope!.stop()
    input.focus()
    viewport.resize(450)

    expect(isOpen.value).toBe(false)
  })

  // The contract between the two: what useKeyboardInset reports on iOS, this sees.
  it('is open while useKeyboardInset lifts a bar, and closed after the blur', async () => {
    vi.spyOn(root, 'clientHeight', 'get').mockReturnValue(800)
    vi.stubGlobal('scrollTo', vi.fn())
    const input = field()
    scope = effectScope()
    const isOpen = scope.run(() => {
      useKeyboardInset(
        () => input,
        () => true,
      )
      return useKeyboardOpen()
    })!
    await nextTick()

    input.focus()
    viewport.resize(460)
    await Promise.resolve()
    expect(root.style.getPropertyValue('--keyboard-inset')).toBe('340px')
    expect(isOpen.value).toBe(true)

    input.blur()
    await Promise.resolve()
    expect(isOpen.value).toBe(false)
  })
})
