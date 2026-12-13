import { afterEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'
import { mount } from '@vue/test-utils'

import {
  provideSuggestionsBoundary,
  stackedMaxHeight,
  useStackedPopoverHeight,
} from '../useSuggestionsBoundary'

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('stackedMaxHeight', () => {
  it('reaches up to 8px below the header', () => {
    // popover bottom 700, header bottom 180: 700 − 188
    expect(stackedMaxHeight(700, 180, 0)).toBe(512)
  })

  it('reaches up to 8px below the top of the visible area without a header', () => {
    expect(stackedMaxHeight(700, null, 0)).toBe(692)
  })

  it('uses the visible top when the keyboard pushed the view below the header', () => {
    expect(stackedMaxHeight(700, 180, 300)).toBe(392)
    // Header scrolled away.
    expect(stackedMaxHeight(700, -40, 0)).toBe(692)
  })

  it('never goes below zero', () => {
    expect(stackedMaxHeight(100, 180, 0)).toBe(0)
  })
})

describe('useStackedPopoverHeight', () => {
  function element(bottom: number) {
    const el = document.createElement('div')
    el.getBoundingClientRect = () => ({ bottom }) as DOMRect
    return el
  }

  function mountWith(boundary: HTMLElement | null, offsetTop = 0) {
    vi.stubGlobal('visualViewport', {
      offsetTop,
      offsetLeft: 0,
      height: 500,
      width: 390,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    })
    let api!: ReturnType<typeof useStackedPopoverHeight>
    const Child = defineComponent({
      setup() {
        api = useStackedPopoverHeight(ref(element(700)), () => true)
        return () => null
      },
    })
    const Parent = defineComponent({
      setup() {
        if (boundary) provideSuggestionsBoundary(ref(boundary))
        return () => h(Child)
      },
    })
    mount(Parent)
    api.update()
    return api
  }

  it('limits the height to the space below the provided header', () => {
    expect(mountWith(element(180)).style.value).toEqual({ maxHeight: '512px' })
  })

  it('limits the height to the visible area without a header', () => {
    expect(mountWith(null).style.value).toEqual({ maxHeight: '692px' })
  })

  it('follows the visual viewport offset', () => {
    expect(mountWith(element(180), 300).style.value).toEqual({ maxHeight: '392px' })
  })
})
