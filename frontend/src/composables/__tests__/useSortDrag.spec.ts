import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref } from 'vue'

import {
  SORT_DROP_MS,
  SORT_LONG_PRESS_MS,
  SORT_OUTSIDE_MARGIN_PX,
  useSortDrag,
} from '../useSortDrag'

// Rows of different heights, 6px apart: a 0–58, b 64–140, c 146–204,
// d 210–308 (middles 29, 102, 175, 259). The list is 390px wide.
// margin: above and below the row, as of one someone else just changed.
const GEOMETRY: Record<string, { top: number; height: number; margin?: number }> = {
  a: { top: 0, height: 58 },
  b: { top: 64, height: 76 },
  c: { top: 146, height: 58 },
  d: { top: 210, height: 98 },
}

type Geometry = typeof GEOMETRY

/** Lays a row out at a place of `geometry`; jsdom has no layout. */
function place(row: HTMLElement, { top, height, margin = 0 }: Geometry[string]) {
  row.style.marginTop = `${margin}px`
  row.style.marginBottom = `${margin}px`
  Object.defineProperty(row, 'offsetTop', { value: top, configurable: true })
  Object.defineProperty(row, 'offsetHeight', { value: height, configurable: true })
}

let stopScope: (() => void) | null = null

function setup({ reducedMotion = false, geometry = GEOMETRY, gap = 6 } = {}) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: reducedMotion && query.includes('reduce'),
      addEventListener() {},
      removeEventListener() {},
    })),
  )
  const ids = ref(Object.keys(geometry))
  const list = document.createElement('ul')
  list.style.rowGap = `${gap}px`
  document.body.append(list)
  const toggled = vi.fn<(id: string) => void>()
  for (const id of ids.value) {
    const row = document.createElement('li')
    row.dataset.sortId = id
    place(row, geometry[id]!)
    const grip = document.createElement('button')
    grip.dataset.sortGrip = ''
    const toggle = document.createElement('button')
    toggle.className = 'toggle'
    toggle.addEventListener('click', () => toggled(id))
    const edit = document.createElement('button')
    edit.className = 'edit'
    row.append(grip, toggle, edit)
    list.append(row)
  }
  list.getBoundingClientRect = () =>
    ({ left: 0, top: 0, right: 390, bottom: 308, width: 390, height: 308 }) as DOMRect

  const onDrop = vi.fn<(id: string, toIndex: number) => void>()
  const onAnnounce = vi.fn<(id: string, place: number, count: number) => void>()
  const scope = effectScope()
  const drag = scope.run(() =>
    useSortDrag({
      list: () => list,
      openIds: () => ids.value,
      topEdge: () => 40,
      bottomEdge: () => 800,
      onDrop,
      onAnnounce,
    }),
  )!
  stopScope = () => scope.stop()

  const row = (id: string) => list.querySelector<HTMLElement>(`[data-sort-id="${id}"]`)!
  const part = (id: string, selector: string) => row(id).querySelector<HTMLElement>(selector)!
  return { ids, list, toggled, onDrop, onAnnounce, drag, row, part }
}

// jsdom has no ResizeObserver: resize() plays the change of the list's size.
function setupResizable(options: Parameters<typeof setup>[0] = {}) {
  const observed = new Set<Element>()
  let notify = () => {}
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(callback: () => void) {
        notify = callback
      }
      observe(element: Element) {
        observed.add(element)
      }
      disconnect() {
        observed.clear()
      }
    },
  )
  const ctx = setup(options)
  function resize(geometry: Geometry, gap: number) {
    ctx.list.style.rowGap = `${gap}px`
    for (const [id, box] of Object.entries(geometry)) place(ctx.row(id), box)
    if (observed.has(ctx.list)) notify()
  }
  return { ...ctx, observed, resize }
}

function pointer(
  target: Element,
  type: string,
  y: number,
  { pointerType = 'touch', x = 100, pointerId = 1, button = 0 } = {},
) {
  const event = new PointerEvent(type, {
    pointerId,
    pointerType,
    clientX: x,
    clientY: y,
    button,
    bubbles: true,
    cancelable: true,
  })
  target.dispatchEvent(event)
  return event
}

function touchmove(target: Element) {
  const event = new TouchEvent('touchmove', { bubbles: true, cancelable: true })
  target.dispatchEvent(event)
  return event
}

function click(target: Element) {
  target.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))
}

beforeEach(() => {
  vi.useFakeTimers()
  Object.defineProperty(window, 'scrollY', { value: 0, writable: true, configurable: true })
})

afterEach(() => {
  stopScope?.()
  stopScope = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('useSortDrag: lifting', () => {
  it('lifts a row after a finger rests on it', () => {
    const { drag, part } = setup()

    pointer(part('b', '.toggle'), 'pointerdown', 100)
    vi.advanceTimersByTime(SORT_LONG_PRESS_MS - 1)
    expect(drag.liftOf('b')).toBeNull()

    vi.advanceTimersByTime(1)
    expect(drag.liftOf('b')).toEqual({ phase: 'lift' })
    expect(drag.dragging.value).toBe(true)
    expect(document.documentElement.classList.contains('sort-dragging')).toBe(true)
  })

  it('does not lift when the finger moves before, and lets the page scroll', () => {
    const { drag, part } = setup()
    const toggle = part('b', '.toggle')

    pointer(toggle, 'pointerdown', 100)
    pointer(toggle, 'pointermove', 109)
    const move = touchmove(toggle)
    vi.advanceTimersByTime(SORT_LONG_PRESS_MS)

    expect(drag.liftOf('b')).toBeNull()
    expect(move.defaultPrevented).toBe(false)
  })

  it('does not lift a row held with the mouse', () => {
    const { drag, part } = setup()

    pointer(part('b', '.toggle'), 'pointerdown', 100, { pointerType: 'mouse' })
    vi.advanceTimersByTime(1000)

    expect(drag.liftOf('b')).toBeNull()
  })

  it('starts no long press on the edit button', () => {
    const { drag, part } = setup()

    pointer(part('b', '.edit'), 'pointerdown', 100)
    vi.advanceTimersByTime(1000)

    expect(drag.liftOf('b')).toBeNull()
  })

  it('lifts at once by the grip, for any pointer', () => {
    const { drag, part } = setup()

    const down = pointer(part('b', '[data-sort-grip]'), 'pointerdown', 100, {
      pointerType: 'mouse',
    })

    expect(drag.liftOf('b')).toEqual({ phase: 'lift' })
    expect(down.defaultPrevented).toBe(true)
  })

  it('starts nothing with another mouse button', () => {
    const { drag, part } = setup()

    pointer(part('b', '[data-sort-grip]'), 'pointerdown', 100, {
      pointerType: 'mouse',
      button: 2,
    })

    expect(drag.dragging.value).toBe(false)
  })

  it('keeps the page from scrolling only while a row is lifted', () => {
    const { part } = setup()
    const toggle = part('b', '.toggle')

    pointer(toggle, 'pointerdown', 100)
    expect(touchmove(toggle).defaultPrevented).toBe(false)
    vi.advanceTimersByTime(SORT_LONG_PRESS_MS)
    expect(touchmove(toggle).defaultPrevented).toBe(true)
  })

  it('keeps the menu of a long press away from the row, but not a right click', () => {
    const { part } = setup()
    const toggle = part('b', '.toggle')
    const menu = () => {
      const event = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
      toggle.dispatchEvent(event)
      return event
    }

    expect(menu().defaultPrevented).toBe(false)
    pointer(toggle, 'pointerdown', 100)
    expect(menu().defaultPrevented).toBe(true)
    vi.advanceTimersByTime(SORT_LONG_PRESS_MS)
    expect(menu().defaultPrevented).toBe(true)
  })

  it('does not lift when the page scrolls during the long press', () => {
    const { drag, part } = setup()

    pointer(part('b', '.toggle'), 'pointerdown', 100)
    window.dispatchEvent(new Event('scroll'))
    vi.advanceTimersByTime(SORT_LONG_PRESS_MS)

    expect(drag.liftOf('b')).toBeNull()
  })

  it('does not lift when the browser cancels the pointer during the long press', () => {
    const { drag, part } = setup()
    const toggle = part('b', '.toggle')

    pointer(toggle, 'pointerdown', 100)
    pointer(toggle, 'pointercancel', 100)
    vi.advanceTimersByTime(SORT_LONG_PRESS_MS)

    expect(drag.liftOf('b')).toBeNull()
  })
})

describe('useSortDrag: dragging and dropping', () => {
  it('drops a row two places down after the settle time', () => {
    const { drag, part, onDrop, onAnnounce } = setup()
    const grip = part('a', '[data-sort-grip]')
    // Read before the lift too: the gap has to follow the drag.
    expect(drag.slot.value).toBeNull()

    pointer(grip, 'pointerdown', 29)
    // Lifted, not moved: no gap yet (design "sortieren-gedrueckt").
    expect(drag.slot.value).toBeNull()
    pointer(grip, 'pointermove', 159) // 130px down: past b and c, not d

    expect(drag.liftOf('a')).toEqual({ phase: 'move' })
    // The gap sits where the row lands, b and c move up by a's height + gap.
    expect(drag.slot.value).toEqual({ top: 146, height: 58 })
    expect(drag.styleOf('b')).toMatchObject({ transform: 'translateY(-64px)' })
    expect(drag.styleOf('c')).toMatchObject({ transform: 'translateY(-64px)' })
    expect(drag.styleOf('d')).toMatchObject({ transform: undefined })
    expect(drag.styleOf('a')).toMatchObject({
      transform: 'translateY(130px) scale(1.03) rotate(-2deg)',
    })

    pointer(grip, 'pointerup', 159)
    expect(drag.liftOf('a')?.phase).toBe('drop')
    expect(drag.styleOf('a')).toMatchObject({ transform: 'translateY(146px)' })
    vi.advanceTimersByTime(SORT_DROP_MS - 1)
    expect(onDrop).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('a', 2)
    expect(onAnnounce).toHaveBeenCalledExactlyOnceWith('a', 3, 4)
    expect(drag.dragging.value).toBe(false)
    expect(document.documentElement.classList.contains('sort-dragging')).toBe(false)
  })

  it('does not drop a row released at its own place', () => {
    const { part, onDrop } = setup()
    const grip = part('b', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 100)
    pointer(grip, 'pointermove', 120)
    pointer(grip, 'pointerup', 120)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDrop).not.toHaveBeenCalled()
  })

  it('swallows the click after the release, but not the click of a short tap', () => {
    const { part, toggled } = setup()
    const toggle = part('b', '.toggle')

    pointer(toggle, 'pointerdown', 100)
    vi.advanceTimersByTime(SORT_LONG_PRESS_MS)
    pointer(toggle, 'pointerup', 100)
    click(toggle)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(toggled).not.toHaveBeenCalled()

    pointer(toggle, 'pointerdown', 100, { pointerId: 2 })
    pointer(toggle, 'pointerup', 100, { pointerId: 2 })
    click(toggle)
    expect(toggled).toHaveBeenCalledExactlyOnceWith('b')
  })

  it('ignores a second pointer while a row is lifted', () => {
    const { drag, part } = setup()
    const grip = part('a', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 29)
    pointer(part('c', '[data-sort-grip]'), 'pointerdown', 175, { pointerId: 2 })
    pointer(grip, 'pointermove', 200, { pointerId: 2 })

    expect(drag.liftOf('a')?.phase).toBe('lift')
    expect(drag.liftOf('c')).toBeNull()
  })

  it.each([
    {
      name: 'Escape',
      end: () => document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })),
    },
    {
      name: 'pointercancel',
      end: (grip: HTMLElement) => pointer(grip, 'pointercancel', 159),
    },
    {
      name: 'the app going to the background',
      end: () => {
        vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden')
        document.dispatchEvent(new Event('visibilitychange'))
      },
    },
    {
      name: 'a release 60px below the list',
      end: (grip: HTMLElement) => pointer(grip, 'pointerup', 308 + SORT_OUTSIDE_MARGIN_PX + 12),
    },
  ])('puts the row back on $name', ({ end }) => {
    const { drag, part, onDrop } = setup()
    const grip = part('a', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 29)
    pointer(grip, 'pointermove', 159)
    end(grip)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDrop).not.toHaveBeenCalled()
    expect(drag.liftOf('a')).toBeNull()
    expect(drag.styleOf('a')).not.toHaveProperty('transform')
    expect(drag.slot.value).toBeNull()
  })

  it('puts the row back on Escape while it settles', () => {
    const { drag, part, onDrop } = setup()
    const grip = part('a', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 29)
    pointer(grip, 'pointermove', 159)
    pointer(grip, 'pointerup', 159)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDrop).not.toHaveBeenCalled()
    expect(drag.dragging.value).toBe(false)
  })

  it('keeps the order of the lift when another device adds an item', async () => {
    const { ids, drag, part, onDrop } = setup()
    const grip = part('a', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 29)
    pointer(grip, 'pointermove', 159)
    ids.value = ['x', 'a', 'b', 'c', 'd']
    await nextTick()

    expect(drag.displayedIds(ids.value)).toEqual(['a', 'b', 'c', 'd', 'x'])
    pointer(grip, 'pointerup', 159)
    vi.advanceTimersByTime(SORT_DROP_MS)
    // Dropped between c and d: after c, which is now at index 2 of the others.
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('a', 3)
    expect(drag.displayedIds(ids.value)).toEqual(ids.value)
  })

  it('stops when the dragged item is gone from the open items', async () => {
    const { ids, drag, part, onDrop } = setup()
    const grip = part('a', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 29)
    pointer(grip, 'pointermove', 159)
    ids.value = ['b', 'c', 'd']
    await nextTick()

    expect(drag.dragging.value).toBe(false)
    pointer(grip, 'pointerup', 159)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('swallows the click of the release when the held item is gone', async () => {
    const { ids, part, toggled } = setup()
    const toggle = part('b', '.toggle')

    pointer(toggle, 'pointerdown', 100)
    vi.advanceTimersByTime(SORT_LONG_PRESS_MS)
    // Checked off on another device: the next row moves up under the finger.
    ids.value = ['a', 'c', 'd']
    await nextTick()
    pointer(part('c', '.toggle'), 'pointerup', 100)
    click(part('c', '.toggle'))

    expect(toggled).not.toHaveBeenCalled()
  })

  it('cleans up when the list goes away in the middle of a drag', () => {
    const { list, part } = setup()
    const grip = part('a', '[data-sort-grip]')
    const removed = (target: EventTarget) => {
      const spy = vi.spyOn(target, 'removeEventListener')
      return () => spy.mock.calls.map(([type]) => type)
    }
    const fromDocument = removed(document)
    const fromWindow = removed(window)
    const fromList = removed(list)

    pointer(grip, 'pointerdown', 29)
    pointer(grip, 'pointermove', 159)
    stopScope?.()
    stopScope = null

    expect(document.documentElement.classList.contains('sort-dragging')).toBe(false)
    expect(fromDocument()).toEqual(expect.arrayContaining(['keydown', 'visibilitychange']))
    expect(fromWindow()).toContain('scroll')
    expect(fromList()).toEqual(
      expect.arrayContaining(['pointerdown', 'pointermove', 'pointerup', 'touchmove', 'click']),
    )
  })

  it('drops at once and does not tilt with reduced motion', () => {
    const { drag, part, onDrop } = setup({ reducedMotion: true })
    const grip = part('a', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 29)
    pointer(grip, 'pointermove', 159)
    expect(drag.styleOf('a')).toMatchObject({ transform: 'translateY(130px)' })
    expect(drag.styleOf('b')).toMatchObject({ '--sort-move': '0s' })

    pointer(grip, 'pointerup', 159)
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('a', 2)
  })
})

describe('useSortDrag: the measured layout', () => {
  // GEOMETRY at 200 % font size: everything twice as large, 12px apart.
  const LARGE: Geometry = {
    a: { top: 0, height: 116 },
    b: { top: 128, height: 152 },
    c: { top: 292, height: 116 },
    d: { top: 420, height: 196 },
  }

  it('moves the neighbours by the gap of the list, not by a fixed one', () => {
    const { drag, part } = setup({ geometry: LARGE, gap: 12 })
    const grip = part('a', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 58)
    pointer(grip, 'pointermove', 318) // past b and c

    expect(drag.styleOf('b')).toMatchObject({ transform: 'translateY(-128px)' })
    expect(drag.styleOf('c')).toMatchObject({ transform: 'translateY(-128px)' })
    expect(drag.styleOf('d')).toMatchObject({ transform: undefined })
  })

  it('finds the gap with only one other row', () => {
    const { drag, part } = setup({ geometry: { a: LARGE.a!, b: LARGE.b! }, gap: 12 })
    const grip = part('b', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 204)
    pointer(grip, 'pointermove', 60)

    expect(drag.styleOf('a')).toMatchObject({ transform: 'translateY(164px)' })
  })

  it('measures again when the font size changes during the drag', () => {
    const { drag, part, resize, onDrop } = setupResizable()
    const grip = part('a', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 29)
    pointer(grip, 'pointermove', 159) // past b and c
    resize(LARGE, 12)

    // 130px down now only passes b (middle 204).
    expect(drag.slot.value).toEqual({ top: 164, height: 116 })
    expect(drag.styleOf('b')).toMatchObject({ transform: 'translateY(-128px)' })
    expect(drag.styleOf('c')).toMatchObject({ transform: undefined })

    pointer(grip, 'pointerup', 159)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('a', 1)
  })

  it('keeps the row at the pointer when the rows above it grow', () => {
    const { drag, part, resize } = setupResizable()
    const grip = part('c', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 175)
    pointer(grip, 'pointermove', 185)
    resize(LARGE, 12)

    // Its old place went from 146 to 292; the pointer stayed.
    expect(drag.styleOf('c')).toMatchObject({
      transform: 'translateY(-136px) scale(1.03) rotate(-2deg)',
    })
  })

  it('lets a row that settles land in the new place of its gap', () => {
    const { drag, part, resize, onDrop } = setupResizable()
    const grip = part('a', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 29)
    pointer(grip, 'pointermove', 159)
    pointer(grip, 'pointerup', 159)
    resize(LARGE, 12)

    expect(drag.styleOf('a')).toMatchObject({ transform: 'translateY(292px)' })
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('a', 2)
  })

  it('closes the gap of a row that another device took away', async () => {
    const { ids, drag, row, part, resize, onDrop } = setupResizable()
    const grip = part('a', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 29)
    pointer(grip, 'pointermove', 109) // past b
    ids.value = ['a', 'c', 'd']
    await nextTick()
    row('b').remove()
    resize({ c: { top: 64, height: 58 }, d: { top: 128, height: 98 } }, 6)

    expect(drag.slot.value).toEqual({ top: 64, height: 58 })
    pointer(grip, 'pointerup', 109)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('a', 1)
  })

  // The list a–d without b: the rows below it move up by 82px.
  const WITHOUT_B: Geometry = {
    a: { top: 0, height: 58 },
    c: { top: 64, height: 58 },
    d: { top: 128, height: 98 },
  }

  function addRow(list: HTMLElement, id: string, box: { top: number; height: number }) {
    const row = document.createElement('li')
    row.dataset.sortId = id
    place(row, box)
    list.append(row)
  }

  function listRect(list: HTMLElement, top: number, height: number) {
    list.getBoundingClientRect = () =>
      ({ left: 0, right: 390, width: 390, top, bottom: top + height, height }) as DOMRect
  }

  it('does not sort a row that is only held while a row above it goes', async () => {
    const { ids, drag, row, part, resize, onDrop } = setupResizable()
    const grip = part('c', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 175)
    ids.value = ['a', 'c', 'd']
    row('b').remove()
    await nextTick()
    resize(WITHOUT_B, 6)

    // Still at the finger, 82px below its place, where d would be passed.
    expect(drag.styleOf('c')).toMatchObject({
      transform: 'translateY(82px) scale(1.03) rotate(-1.5deg)',
    })
    expect(drag.styleOf('d')).toMatchObject({ transform: undefined })
    pointer(grip, 'pointerup', 175)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('keeps the row at the pointer when it measures again after scrolling', () => {
    const { list, drag, part, resize } = setupResizable()
    const grip = part('b', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 102)
    pointer(grip, 'pointermove', 112)
    window.scrollY = 20
    listRect(list, -20, 308)
    window.dispatchEvent(new Event('scroll'))
    const moved = { transform: 'translateY(30px) scale(1.03) rotate(-2deg)' }
    expect(drag.styleOf('b')).toMatchObject(moved)

    resize(GEOMETRY, 6)
    expect(drag.styleOf('b')).toMatchObject(moved)
  })

  it('leaves a row that came after the lift out of the places to drop', async () => {
    const { ids, list, drag, part, resize, onDrop } = setupResizable()
    const grip = part('a', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 29)
    pointer(grip, 'pointermove', 340)
    ids.value = ['a', 'b', 'c', 'd', 'x']
    addRow(list, 'x', { top: 314, height: 58 })
    await nextTick()
    resize({}, 6)

    // The last place is the one after d, not after x.
    expect(drag.slot.value).toEqual({ top: 250, height: 58 })
    pointer(grip, 'pointerup', 340)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('a', 3)
  })

  it('keeps the chosen place when a row goes while the row settles', async () => {
    const { ids, row, part, resize, onDrop } = setupResizable()
    const grip = part('a', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 29)
    pointer(grip, 'pointermove', 159)
    pointer(grip, 'pointerup', 159) // between c and d
    ids.value = ['a', 'c', 'd']
    row('b').remove()
    await nextTick()
    resize(WITHOUT_B, 6)

    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('a', 1)
  })

  it.each([
    { name: 'only held', y: 175 },
    { name: 'moved, but not past a row', y: 185 },
  ])('writes nothing when a row comes in above a row that is $name', async ({ y }) => {
    const { ids, part, onDrop, onAnnounce } = setupResizable()
    const grip = part('c', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 175)
    pointer(grip, 'pointermove', y)
    // Someone else unchecks x, which stands between b and c.
    ids.value = ['a', 'b', 'x', 'c', 'd']
    await nextTick()
    pointer(grip, 'pointerup', y)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDrop).not.toHaveBeenCalled()
    expect(onAnnounce).not.toHaveBeenCalled()
  })

  it('keeps a real move when the row it passed goes and another one comes', async () => {
    const { ids, list, drag, row, part, resize, onDrop } = setupResizable()
    const grip = part('c', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 175)
    pointer(grip, 'pointermove', 120) // past b, right after a
    ids.value = ['a', 'x', 'c', 'd']
    row('b').remove()
    addRow(list, 'x', { top: 232, height: 58 })
    await nextTick()
    resize(WITHOUT_B, 6)

    // Without b this is the measured place of c, but x stands before it now.
    expect(drag.slot.value).toEqual({ top: 64, height: 58 })
    pointer(grip, 'pointermove', 121)
    pointer(grip, 'pointerup', 121)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('c', 1)
  })

  it('keeps a real move when rows go and come back while the row settles', async () => {
    const { ids, list, row, part, resize, onDrop } = setupResizable()
    const grip = part('b', '[data-sort-grip]')
    const a = row('a')

    pointer(grip, 'pointerdown', 102)
    ids.value = ['b', 'c', 'd']
    a.remove()
    await nextTick()
    resize(
      { b: { top: 0, height: 76 }, c: { top: 82, height: 58 }, d: { top: 146, height: 98 } },
      6,
    )
    pointer(grip, 'pointermove', 112)
    pointer(grip, 'pointerup', 112) // between c and d
    // As many rows as at the release, but b is the second one again.
    ids.value = ['a', 'b', 'c']
    list.prepend(a)
    row('d').remove()
    await nextTick()
    resize({ a: GEOMETRY.a!, b: GEOMETRY.b!, c: GEOMETRY.c! }, 6)

    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('b', 2)
  })

  it('measures again when a row goes and one of the same height comes', async () => {
    const { ids, list, drag, row, part } = setupResizable()
    const grip = part('c', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 175)
    pointer(grip, 'pointermove', 185)
    ids.value = ['a', 'c', 'd', 'x']
    row('b').remove()
    for (const [id, box] of Object.entries(WITHOUT_B)) place(row(id), box)
    addRow(list, 'x', { top: 232, height: 76 })
    await flushPromises()

    // The list is as high as before, so the observer says nothing. The old
    // place of c went up by 82px; the pointer moved 10px.
    expect(drag.styleOf('c')).toMatchObject({
      transform: 'translateY(92px) scale(1.03) rotate(-2deg)',
    })
  })

  it('measures only once when a row goes and the list gets smaller', async () => {
    const { ids, list, row, part, resize } = setupResizable()
    const grip = part('c', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 175)
    pointer(grip, 'pointermove', 185)
    const measured = vi.spyOn(window, 'getComputedStyle')
    ids.value = ['a', 'c', 'd']
    row('b').remove()
    listRect(list, 0, 226)
    await flushPromises()
    resize(WITHOUT_B, 6)

    // The gap of the list is read once each time.
    expect(measured.mock.calls.filter(([element]) => element === list)).toHaveLength(1)
  })

  it('watches the size of the list only during a drag', () => {
    const { list, part, observed } = setupResizable()
    const grip = part('a', '[data-sort-grip]')

    expect(observed.size).toBe(0)
    pointer(grip, 'pointerdown', 29)
    expect(observed.has(list)).toBe(true)
    pointer(grip, 'pointerup', 29)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(observed.size).toBe(0)
  })
})

// Someone else just changed b: it has a margin of 6px (ItemRow, issue #533).
describe('useSortDrag: a row with a margin', () => {
  const CHANGED: Geometry = {
    a: { top: 0, height: 58 },
    b: { top: 70, height: 76, margin: 6 },
    c: { top: 158, height: 58 },
    d: { top: 222, height: 98 },
  }

  // What the page shows after the drop, so nothing moves then.
  it.each([
    {
      name: 'a row down onto its place',
      drag: { id: 'a', from: 29, to: 130 },
      slot: { top: 94, height: 58 },
      moved: { b: -64, c: 0, d: 0 },
    },
    {
      name: 'a row up onto its place',
      drag: { id: 'c', from: 187, to: 100 },
      slot: { top: 64, height: 58 },
      moved: { a: 0, b: 64, d: 0 },
    },
    {
      name: 'the row itself down',
      drag: { id: 'b', from: 108, to: 190 },
      slot: { top: 134, height: 76 },
      moved: { a: 0, c: -94, d: 0 },
    },
    {
      name: 'the row itself up',
      drag: { id: 'b', from: 108, to: 30 },
      slot: { top: 6, height: 76 },
      moved: { a: 94, c: 0, d: 0 },
    },
  ])('shows the place where it lands: $name', ({ drag: { id, from, to }, slot, moved }) => {
    const { drag, part } = setup({ geometry: CHANGED })
    const grip = part(id, '[data-sort-grip]')

    pointer(grip, 'pointerdown', from)
    pointer(grip, 'pointermove', to)

    expect(drag.slot.value).toEqual(slot)
    for (const [other, by] of Object.entries(moved)) {
      expect(drag.styleOf(other)).toMatchObject({
        transform: by === 0 ? undefined : `translateY(${by}px)`,
      })
    }
    // The row settles exactly in the gap.
    pointer(grip, 'pointerup', to)
    expect(drag.styleOf(id)).toMatchObject({
      transform: `translateY(${slot.top - CHANGED[id]!.top}px)`,
    })
  })

  it('keeps the row at the pointer when its margin goes during the drag', () => {
    const { drag, part, resize } = setupResizable({ geometry: CHANGED })
    const grip = part('b', '[data-sort-grip]')

    pointer(grip, 'pointerdown', 108)
    pointer(grip, 'pointermove', 118)
    resize(GEOMETRY, 6)

    // The row went up by the 6px of its margin; the pointer moved 10px.
    expect(drag.styleOf('b')).toMatchObject({
      transform: 'translateY(16px) scale(1.03) rotate(-2deg)',
    })
    expect(drag.slot.value).toEqual({ top: 64, height: 76 })
  })
})

describe('useSortDrag: auto-scroll', () => {
  // A list from y 200 to 1400 of the page, scrolled by `scrollY`; the screen
  // shows y 40–800 (topEdge, bottomEdge of setup).
  function dragTo(id: string, from: number, to: number, { scrollY = 0, ms = 100 } = {}) {
    const ctx = setup()
    window.scrollY = scrollY
    ctx.list.getBoundingClientRect = () =>
      ({
        left: 0,
        right: 390,
        width: 390,
        top: 200 - window.scrollY,
        bottom: 1400 - window.scrollY,
      }) as DOMRect
    const scrollBy = vi.fn((_x: number, y: number) => {
      window.scrollY += y
    })
    vi.stubGlobal('scrollBy', scrollBy)
    const grip = ctx.part(id, '[data-sort-grip]')
    pointer(grip, 'pointerdown', from)
    pointer(grip, 'pointermove', to)
    vi.advanceTimersByTime(ms)
    return scrollBy
  }

  it('scrolls down while the pointer is near the bottom edge', () => {
    const scrollBy = dragTo('a', 29, 790)

    expect(scrollBy.mock.calls.length).toBeGreaterThan(1)
    expect(scrollBy.mock.calls.every(([x, y]) => x === 0 && y > 0)).toBe(true)
  })

  it('scrolls up while the pointer is near the top edge, below the status bar', () => {
    const scrollBy = dragTo('d', 259, 90, { scrollY: 400 })

    expect(scrollBy.mock.calls.length).toBeGreaterThan(1)
    expect(scrollBy.mock.calls.every(([x, y]) => x === 0 && y < 0)).toBe(true)
  })

  it('needs no way towards the edge without groups', () => {
    const scrollBy = dragTo('a', 780, 785)

    expect(scrollBy).toHaveBeenCalled()
  })

  it('does not scroll in the middle', () => {
    const scrollBy = dragTo('a', 29, 400)

    expect(scrollBy).not.toHaveBeenCalled()
  })

  it('stops at the end of the list and leaves no frame running', () => {
    dragTo('a', 29, 790, { ms: 2000 })

    // The bottom of the list (1400) shows at the bottom edge (800) at 600.
    expect(window.scrollY).toBeGreaterThanOrEqual(600)
    expect(window.scrollY).toBeLessThan(600 + 14)
    expect(vi.getTimerCount()).toBe(0)
  })

  it('stops at the start of the list', () => {
    dragTo('d', 259, 50, { scrollY: 400, ms: 2000 })

    // The top of the list (200) shows at the top edge (40) at 160.
    expect(window.scrollY).toBeLessThanOrEqual(160)
    expect(window.scrollY).toBeGreaterThan(160 - 14)
    expect(vi.getTimerCount()).toBe(0)
  })
})
