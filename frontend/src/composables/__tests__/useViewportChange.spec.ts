import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope } from 'vue'

import { useViewportChange } from '../useViewportChange'

describe('useViewportChange', () => {
  let frameCallbacks: FrameRequestCallback[]

  beforeEach(() => {
    frameCallbacks = []
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frameCallbacks.push(callback)
      return frameCallbacks.length
    })
    vi.stubGlobal('cancelAnimationFrame', vi.fn())
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  function flushFrames() {
    const pending = frameCallbacks
    frameCallbacks = []
    for (const callback of pending) callback(0)
  }

  it('calls back once per frame on scroll and resize and removes its listeners', () => {
    const addWindow = vi.spyOn(window, 'addEventListener')
    const removeWindow = vi.spyOn(window, 'removeEventListener')
    const addDocument = vi.spyOn(document, 'addEventListener')
    const removeDocument = vi.spyOn(document, 'removeEventListener')
    const callback = vi.fn()

    const scope = effectScope()
    scope.run(() => useViewportChange(callback))

    document.dispatchEvent(new Event('scroll'))
    document.dispatchEvent(new Event('scroll'))
    window.dispatchEvent(new Event('resize'))
    expect(frameCallbacks).toHaveLength(1)
    flushFrames()
    expect(callback).toHaveBeenCalledTimes(1)

    expect(addDocument).toHaveBeenCalledWith('scroll', expect.any(Function), {
      capture: true,
      passive: true,
    })
    scope.stop()
    expect(removeWindow.mock.calls.map(([type]) => type)).toEqual(
      addWindow.mock.calls.map(([type]) => type),
    )
    expect(removeDocument.mock.calls.map(([type]) => type)).toEqual(
      addDocument.mock.calls.map(([type]) => type),
    )

    document.dispatchEvent(new Event('scroll'))
    expect(frameCallbacks).toHaveLength(0)
  })
})
