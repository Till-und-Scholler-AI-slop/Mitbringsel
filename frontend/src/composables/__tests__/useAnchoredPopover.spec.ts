import { afterEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import { openAnchoredPopovers } from '@/composables/useTopLayerOrder'
import { anchoredPosition, minHeightFor3Rows, useAnchoredPopover } from '../useAnchoredPopover'

function rect(top: number, bottom: number, left = 20, width = 300) {
  return { top, bottom, left, right: left + width, width }
}

const AREA = { top: 0, bottom: 800, left: 0, right: 1280 }

describe('anchoredPosition', () => {
  it('opens below the anchor with its left edge and width and the room below as max height', () => {
    const result = anchoredPosition(rect(100, 160), rect(100, 160), AREA, false)

    expect(result.placement).toBe('below')
    expect(result.style).toMatchObject({
      top: '168px',
      bottom: 'auto',
      left: '20px',
      width: '300px',
      // 800 − 168 − 8
      maxHeight: '624px',
    })
    expect(result.style.visibility).toBeUndefined()
    expect(result.style.transform).toBeUndefined()
  })

  it('sits below the vertical element but keeps the width of the anchor', () => {
    const result = anchoredPosition(rect(100, 160, 20, 300), rect(100, 210, 20, 400), AREA, false)
    expect(result.style).toMatchObject({ top: '218px', left: '20px', width: '300px' })
  })

  it('flips above when three rows do not fit below and there is more room above', () => {
    // Below: 800 − 708 − 8 = 84 < 165.
    const result = anchoredPosition(rect(640, 700), rect(640, 700), AREA, false)

    expect(result.placement).toBe('above')
    expect(result.style).toMatchObject({
      // The bottom edge 8px above the anchor: top edge there, moved up by its own height.
      top: '632px',
      bottom: 'auto',
      transform: 'translateY(-100%)',
      // 640 − 8 − 0 − 8
      maxHeight: '624px',
    })
  })

  it('stays below when the room above is even smaller', () => {
    const result = anchoredPosition(rect(40, 100), rect(40, 100), { ...AREA, bottom: 200 }, false)
    expect(result.placement).toBe('below')
    expect(result.style.maxHeight).toBe('84px')
  })

  it('does not flip as long as three rows fit, whatever the result count', () => {
    const limit = minHeightFor3Rows(false)
    expect(limit).toBe(165)
    expect(minHeightFor3Rows(true)).toBe(153)

    // Exactly the room for three rows below.
    const top = 800 - limit - 8 - 8
    const result = anchoredPosition(rect(top - 60, top), rect(top - 60, top), AREA, false)
    expect(result.placement).toBe('below')
  })

  it('measures against the visual viewport while the phone keyboard is open', () => {
    const keyboardOpen = { top: 120, bottom: 520, left: 0, right: 390 }
    const result = anchoredPosition(rect(200, 260), rect(200, 260), keyboardOpen, true)

    expect(result.placement).toBe('below')
    // 520 − 268 − 8
    expect(result.style.maxHeight).toBe('244px')
  })

  it('hides while the anchor is outside the visible area', () => {
    const above = anchoredPosition(rect(-80, -20), rect(-80, -20), AREA, false)
    expect(above.style.visibility).toBe('hidden')
  })
})

describe('useAnchoredPopover', () => {
  afterEach(() => {
    vi.restoreAllMocks()
    // Remove the stubbed Popover API again.
    delete (HTMLElement.prototype as Partial<HTMLElement>).showPopover
    delete (HTMLElement.prototype as Partial<HTMLElement>).hidePopover
    document.body.innerHTML = ''
  })

  function elements(anchorRect = rect(100, 160)) {
    const anchor = document.createElement('div')
    anchor.getBoundingClientRect = () => anchorRect as DOMRect
    const popover = document.createElement('div')
    popover.setAttribute('popover', 'manual')
    document.body.append(anchor, popover)
    return { anchor, popover }
  }

  it('shows the popover in the top layer and hides it when the scope ends', async () => {
    const showPopover = vi.fn()
    const hidePopover = vi.fn()
    Object.assign(HTMLElement.prototype, { showPopover, hidePopover })
    const { anchor, popover } = elements()

    const popoverRef = ref<HTMLElement | null>(null)
    const scope = effectScope()
    const anchored = scope.run(() =>
      useAnchoredPopover(ref(anchor), popoverRef, { compact: () => false }),
    )!
    expect(anchored.fallback).toBe(false)
    popoverRef.value = popover
    await nextTick()

    expect(showPopover).toHaveBeenCalledTimes(1)
    expect(anchored.style.value).toMatchObject({ top: '168px', left: '20px', width: '300px' })
    expect(anchored.placement.value).toBe('below')

    expect(openAnchoredPopovers.value).toBe(1)

    scope.stop()
    expect(hidePopover).toHaveBeenCalledTimes(1)
    expect(openAnchoredPopovers.value).toBe(0)
  })

  it('falls back to fixed positioning without the Popover API', async () => {
    const { anchor, popover } = elements(rect(640, 700))
    const popoverRef = ref<HTMLElement | null>(null)
    const scope = effectScope()
    const anchored = scope.run(() =>
      useAnchoredPopover(ref(anchor), popoverRef, { compact: () => false }),
    )!
    popoverRef.value = popover
    await nextTick()

    expect(anchored.fallback).toBe(true)
    // jsdom's window is 768px high: 768 − 708 − 8 = 52 below, so it flips.
    expect(anchored.placement.value).toBe('above')
    scope.stop()
  })

  it('hides the popover when the anchor goes away while it is open', async () => {
    const showPopover = vi.fn()
    const hidePopover = vi.fn()
    Object.assign(HTMLElement.prototype, { showPopover, hidePopover })
    const { anchor, popover } = elements()

    const anchorRef = ref<HTMLElement | null>(anchor)
    const popoverRef = ref<HTMLElement | null>(null)
    const scope = effectScope()
    const anchored = scope.run(() =>
      useAnchoredPopover(anchorRef, popoverRef, { compact: () => false }),
    )!
    popoverRef.value = popover
    await nextTick()
    expect(showPopover).toHaveBeenCalledTimes(1)

    // E.g. resized to phone width: the popover goes back into the flow.
    anchorRef.value = null
    await nextTick()
    expect(hidePopover).toHaveBeenCalledTimes(1)
    expect(anchored.style.value).toEqual({})

    scope.stop()
    expect(hidePopover).toHaveBeenCalledTimes(1)
  })
})
