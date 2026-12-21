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

  it('keeps its own width with the right edge at the anchor when it has its own size', () => {
    // A 100px button at 200–300, a 268px menu.
    const button = rect(100, 154, 200, 100)
    const result = anchoredPosition(button, button, AREA, false, { width: 268, height: 220 })

    expect(result.placement).toBe('below')
    expect(result.style).toMatchObject({ top: '162px', left: '32px' })
    expect(result.style.width).toBeUndefined()
  })

  it('shares the left edge of the anchor instead with align start, inside the visible area', () => {
    const own = { width: 268, height: 220, align: 'start' } as const
    const button = rect(100, 154, 200, 100)
    expect(anchoredPosition(button, button, AREA, false, own).style).toMatchObject({
      left: '200px',
    })

    // 1280 − 268 − 8
    const nearRight = rect(100, 154, 1100, 100)
    expect(anchoredPosition(nearRight, nearRight, AREA, false, own).style).toMatchObject({
      left: '1004px',
    })
  })

  it('moves an own-size popover inside the visible area when the anchor is near an edge', () => {
    const phone = { top: 0, bottom: 844, left: 0, right: 390 }
    // Too far left: 150 − 268 < 8.
    const nearLeft = rect(100, 154, 50, 100)
    expect(
      anchoredPosition(nearLeft, nearLeft, phone, false, { width: 268, height: 220 }).style,
    ).toMatchObject({ left: '8px' })

    // Anchor partly beyond the right edge: the right edge stays 8px inside.
    const beyondRight = rect(100, 154, 320, 100)
    expect(
      anchoredPosition(beyondRight, beyondRight, phone, false, { width: 268, height: 220 }).style,
    ).toMatchObject({ left: '114px' })

    // Wider than the screen (200 % font size): the left edge wins.
    const wide = rect(100, 154, 200, 100)
    expect(
      anchoredPosition(wide, wide, phone, false, { width: 500, height: 220 }).style,
    ).toMatchObject({ left: '8px' })
  })

  it('flips an own-size popover by its own height, not by three suggestion rows', () => {
    // Below: 800 − 528 − 8 = 264, enough for three rows (165) but not for 300.
    const button = rect(460, 520, 200, 100)
    expect(anchoredPosition(button, button, AREA, false).placement).toBe('below')
    expect(
      anchoredPosition(button, button, AREA, false, { width: 268, height: 300 }).placement,
    ).toBe('above')
    expect(
      anchoredPosition(button, button, AREA, false, { width: 268, height: 260 }).placement,
    ).toBe('below')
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

  it('measures the popover after showing it when aligned to the end', async () => {
    const shown = new Set<Element>()
    const showPopover = vi.fn(function (this: HTMLElement) {
      shown.add(this)
    })
    Object.assign(HTMLElement.prototype, { showPopover, hidePopover: vi.fn() })
    const { anchor, popover } = elements(rect(100, 154, 200, 100))
    // A hidden popover has no size; only a shown one measures.
    Object.defineProperty(popover, 'offsetWidth', { get: () => (shown.has(popover) ? 268 : 0) })
    Object.defineProperty(popover, 'scrollHeight', { get: () => (shown.has(popover) ? 220 : 0) })

    const popoverRef = ref<HTMLElement | null>(null)
    const scope = effectScope()
    const anchored = scope.run(() =>
      useAnchoredPopover(ref(anchor), popoverRef, { compact: () => false, align: 'end' }),
    )!
    popoverRef.value = popover
    await nextTick()

    expect(anchored.style.value).toMatchObject({ top: '162px', left: '32px' })
    expect(anchored.style.value.width).toBeUndefined()
    scope.stop()
  })

  it('counts the border into the height it flips by when aligned to the end', async () => {
    Object.assign(HTMLElement.prototype, { showPopover: vi.fn(), hidePopover: vi.fn() })
    // jsdom's window is 768px high: 768 − 538 − 8 = 222 below.
    const { anchor, popover } = elements(rect(476, 530, 200, 100))
    // 220px of content plus 2 × 2.5px border: 225 does not fit into 222.
    Object.defineProperty(popover, 'offsetWidth', { get: () => 268 })
    Object.defineProperty(popover, 'scrollHeight', { get: () => 220 })
    Object.defineProperty(popover, 'clientHeight', { get: () => 220 })
    Object.defineProperty(popover, 'offsetHeight', { get: () => 225 })

    const popoverRef = ref<HTMLElement | null>(null)
    const scope = effectScope()
    const anchored = scope.run(() =>
      useAnchoredPopover(ref(anchor), popoverRef, { compact: () => false, align: 'end' }),
    )!
    popoverRef.value = popover
    await nextTick()

    expect(anchored.placement.value).toBe('above')
    scope.stop()
  })

  it('shows the popover again after it moved in the document, but not a closed one', async () => {
    const showPopover = vi.fn()
    Object.assign(HTMLElement.prototype, { showPopover, hidePopover: vi.fn() })
    let anchorRect = rect(100, 160)
    const { anchor, popover } = elements()
    anchor.getBoundingClientRect = () => anchorRect as DOMRect

    const popoverRef = ref<HTMLElement | null>(null)
    const scope = effectScope()
    const anchored = scope.run(() =>
      useAnchoredPopover(ref(anchor), popoverRef, { compact: () => false }),
    )!
    anchored.moved()
    expect(showPopover).not.toHaveBeenCalled()

    popoverRef.value = popover
    await nextTick()
    anchorRect = rect(300, 360)
    anchored.moved()

    expect(showPopover).toHaveBeenCalledTimes(2)
    expect(anchored.style.value).toMatchObject({ top: '368px' })
    expect(openAnchoredPopovers.value).toBe(1)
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
