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

  afterEach(() => {
    root.style.removeProperty('--keyboard-inset')
  })

  it('follows the keyboard inset another part of the page sets', async () => {
    const scope = effectScope()
    const open = scope.run(() => useKeyboardOpen())!
    expect(open.value).toBe(false)

    root.style.setProperty('--keyboard-inset', '340px')
    await nextTick()
    // MutationObserver callbacks run as a microtask.
    await Promise.resolve()
    expect(open.value).toBe(true)

    root.style.removeProperty('--keyboard-inset')
    await Promise.resolve()
    expect(open.value).toBe(false)

    scope.stop()
  })

  it('starts open when the keyboard is already up and stops watching with its scope', async () => {
    root.style.setProperty('--keyboard-inset', '300px')
    const scope = effectScope()
    const open = scope.run(() => useKeyboardOpen())!
    expect(open.value).toBe(true)

    scope.stop()
    root.style.removeProperty('--keyboard-inset')
    await Promise.resolve()
    expect(open.value).toBe(true)
  })
})
