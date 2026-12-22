import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

import { SORT_DROP_MS, SORT_LONG_PRESS_MS, useSortDrag } from '../useSortDrag'

// Dragging inside a group of the grouped view (ADR 0020): one element around
// all groups, each group with a <ul> of its own. The flat list is covered by
// useSortDrag.spec.ts.

type Groups = Record<string, string[]>

const ROW = 58
const GAP = 6
const HEAD = 30

// Shared order: m1 b1 m2 p1 m3. Rows of 58px, 6px apart, a heading of 30px
// above each group. bakery: b1 30–88; chilled: m1 118–176, m2 182–240,
// m3 246–304; pantry: p1 334–392.
const ORDER = ['m1', 'b1', 'm2', 'p1', 'm3']
const GROUPS: Groups = { bakery: ['b1'], chilled: ['m1', 'm2', 'm3'], pantry: ['p1'] }

let stopScope: (() => void) | null = null

function setup({ reducedMotion = false } = {}) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: reducedMotion && query.includes('reduce'),
      addEventListener() {},
      removeEventListener() {},
    })),
  )
  const order = ref(ORDER)
  const groups = ref(GROUPS)
  const area = document.createElement('div')
  // The gap of the area is not that of the rows.
  area.style.rowGap = '18px'
  document.body.append(area)
  const toggled = vi.fn<(id: string) => void>()

  function newRow(id: string) {
    const row = document.createElement('li')
    row.dataset.sortId = id
    const grip = document.createElement('button')
    grip.dataset.sortGrip = ''
    const toggle = document.createElement('button')
    toggle.className = 'toggle'
    toggle.addEventListener('click', () => toggled(id))
    row.append(grip, toggle)
    return row
  }

  // Like Vue: the <ul> of a group stays as long as the group does, and a row
  // stays as long as it is in the same group.
  function render() {
    let top = 0
    const lists = Object.entries(groups.value).map(([name, ids]) => {
      const list =
        area.querySelector<HTMLElement>(`[data-group="${name}"]`) ?? document.createElement('ul')
      list.dataset.group = name
      list.style.rowGap = `${GAP}px`
      top += HEAD
      const from = top
      list.replaceChildren(
        ...ids.map((id) => {
          const row = list.querySelector<HTMLElement>(`[data-sort-id="${id}"]`) ?? newRow(id)
          Object.defineProperty(row, 'offsetTop', { value: top, configurable: true })
          Object.defineProperty(row, 'offsetHeight', { value: ROW, configurable: true })
          top += ROW + GAP
          return row
        }),
      )
      top -= GAP
      const to = top
      list.getBoundingClientRect = () => rect(from, to)
      return list
    })
    area.replaceChildren(...lists)
    const height = top
    area.getBoundingClientRect = () => rect(0, height)
  }
  const rect = (from: number, to: number) =>
    ({
      left: 0,
      right: 390,
      width: 390,
      top: from - window.scrollY,
      bottom: to - window.scrollY,
      height: to - from,
    }) as DOMRect
  render()

  const onDrop = vi.fn<(id: string, toIndex: number) => void>()
  const onAnnounce = vi.fn<(id: string, place: number, count: number) => void>()
  const scope = effectScope()
  const drag = scope.run(() =>
    useSortDrag({
      list: () => area,
      openIds: () => [...order.value],
      groupOf: (id) => Object.values(groups.value).find((ids) => ids.includes(id)) ?? [],
      topEdge: () => 0,
      bottomEdge: () => 800,
      onDrop,
      onAnnounce,
    }),
  )!
  stopScope = () => scope.stop()

  // Someone else assigns names to other categories: the order stays.
  async function regroup(next: Groups) {
    groups.value = next
    render()
    await flushPromises()
  }
  const part = (id: string, selector: string) =>
    area.querySelector<HTMLElement>(`[data-sort-id="${id}"] ${selector}`)!
  const grip = (id: string) => part(id, '[data-sort-grip]')
  return { order, area, toggled, onDrop, onAnnounce, drag, regroup, part, grip }
}

function pointer(target: Element, type: string, y: number) {
  target.dispatchEvent(
    new PointerEvent(type, {
      pointerId: 1,
      pointerType: 'touch',
      clientX: 100,
      clientY: y,
      button: 0,
      bubbles: true,
      cancelable: true,
    }),
  )
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame'] })
  Object.defineProperty(window, 'scrollY', { value: 0, writable: true, configurable: true })
})

afterEach(() => {
  stopScope?.()
  stopScope = null
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

describe('useSortDrag: inside a group', () => {
  it('moves only the rows of the group, by the gap of its own <ul>', () => {
    const { drag, grip } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 220) // past m2

    expect(drag.liftedId.value).toBe('m1')
    expect(drag.slot.value).toEqual({ top: 182, height: ROW })
    expect(drag.styleOf('m2')).toMatchObject({ transform: 'translateY(-64px)' })
    for (const id of ['b1', 'm3', 'p1']) {
      expect(drag.styleOf(id)).toMatchObject({ transform: undefined })
    }
  })

  it.each([
    // Right after m2 in the flat list, not after m3's neighbour p1.
    { name: 'one place down', item: 'm1', y: 220, toIndex: 2, place: 2 },
    // After m3, the last of the group: past p1 in the flat list.
    { name: 'to the end', item: 'm1', y: 275, toIndex: 4, place: 3 },
    // Before m1, the first of the group, not after b1 above it.
    { name: 'to the top', item: 'm3', y: 147, toIndex: 0, place: 1 },
    { name: 'one place up', item: 'm3', y: 200, toIndex: 1, place: 2 },
  ])('drops $name between its neighbours in the group', ({ item, y, toIndex, place }) => {
    const { grip, onDrop, onAnnounce } = setup()

    pointer(grip(item), 'pointerdown', item === 'm1' ? 147 : 275)
    pointer(grip(item), 'pointermove', y)
    pointer(grip(item), 'pointerup', y)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDrop).toHaveBeenCalledExactlyOnceWith(item, toIndex)
    expect(onAnnounce).toHaveBeenCalledExactlyOnceWith(item, place, 3)
  })

  it('writes nothing if the row lands on its own place of the group', () => {
    // Right after m2 would be before p1 in the flat list: a jump for others.
    const { grip, onDrop, onAnnounce } = setup()

    pointer(grip('m3'), 'pointerdown', 275)
    pointer(grip('m3'), 'pointermove', 260)
    pointer(grip('m3'), 'pointerup', 260)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDrop).not.toHaveBeenCalled()
    expect(onAnnounce).not.toHaveBeenCalled()
  })

  it('stops at the edge of the group and goes back when released over another one', () => {
    const { drag, grip, onDrop } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 380)
    expect(drag.styleOf('m1')).toMatchObject({
      transform: 'translateY(128px) scale(1.03) rotate(-2deg)',
    })
    expect(drag.styleOf('p1')).toMatchObject({ transform: undefined })

    pointer(grip('m1'), 'pointerup', 380) // 76px below the group
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('keeps the only row of a group where it is', () => {
    const { drag, grip, onDrop } = setup()

    pointer(grip('p1'), 'pointerdown', 363)
    pointer(grip('p1'), 'pointermove', 330)
    expect(drag.styleOf('p1')).toMatchObject({
      transform: 'translateY(0px) scale(1.03) rotate(-2deg)',
    })
    pointer(grip('p1'), 'pointerup', 330)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDrop).not.toHaveBeenCalled()
  })

  it('stops scrolling at the end of the group, not of the list', () => {
    const { area, grip } = setup()
    const chilled = area.querySelector<HTMLElement>('[data-group="chilled"]')!
    const far = (bottom: number) => () =>
      ({
        left: 0,
        right: 390,
        top: 100 - window.scrollY,
        bottom: bottom - window.scrollY,
      }) as DOMRect
    chilled.getBoundingClientRect = far(1000)
    area.getBoundingClientRect = far(3000)
    vi.stubGlobal(
      'scrollBy',
      vi.fn((_x: number, y: number) => (window.scrollY += y)),
    )

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 795)
    vi.advanceTimersByTime(3000)

    // The end of the group (1000) shows at the bottom edge (800) at 200.
    expect(window.scrollY).toBeGreaterThanOrEqual(200)
    expect(window.scrollY).toBeLessThan(200 + 14)
  })

  it('keeps the order of the lift only in the group of the dragged row', async () => {
    const { drag, grip, regroup } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 220)
    await regroup({ bakery: ['b1'], chilled: ['m1', 'm3'], pantry: ['p1', 'm2'] })

    expect(drag.displayedIds(['x', 'm1', 'm3'])).toEqual(['m1', 'm3', 'x'])
    // m2 was measured with the dragged row, but stands in another group now.
    expect(drag.displayedIds(['p1', 'm2'])).toEqual(['p1', 'm2'])
  })
})

describe('useSortDrag: the groups change during a drag', () => {
  it('puts the row back when it changes its group itself', async () => {
    const { drag, grip, regroup, onDrop, toggled, part } = setup()

    pointer(grip('m2'), 'pointerdown', 211)
    pointer(grip('m2'), 'pointermove', 150)
    await regroup({ bakery: ['b1'], chilled: ['m1', 'm3'], pantry: ['m2', 'p1'] })

    expect(drag.dragging.value).toBe(false)
    expect(drag.liftedId.value).toBeNull()
    expect(drag.styleOf('m1')).not.toHaveProperty('transform')
    // The release over the row that moved up does not check it off.
    pointer(grip('m1'), 'pointerup', 150)
    part('m1', '.toggle').click()
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).not.toHaveBeenCalled()
    expect(toggled).not.toHaveBeenCalled()
  })

  it('puts the row back when its group vanishes with it', async () => {
    const { drag, part, regroup, onDrop } = setup()

    pointer(part('b1', '.toggle'), 'pointerdown', 59)
    vi.advanceTimersByTime(SORT_LONG_PRESS_MS)
    expect(drag.dragging.value).toBe(true)
    await regroup({ chilled: ['m1', 'b1', 'm2', 'm3'], pantry: ['p1'] })

    expect(drag.dragging.value).toBe(false)
    expect(onDrop).not.toHaveBeenCalled()
  })

  it('drops nothing when the row changes its group while it settles', async () => {
    const { grip, regroup, onDrop } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 220)
    pointer(grip('m1'), 'pointerup', 220)
    await regroup({ bakery: ['b1'], chilled: ['m2', 'm3'], pantry: ['m1', 'p1'] })
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDrop).not.toHaveBeenCalled()
  })

  it('stays at the pointer when a row above goes to a group below', async () => {
    // The list is as high as before and the group of the dragged row did not
    // change, so neither the observer nor openIds() tells.
    const { drag, grip, regroup, onDrop } = setup()
    await regroup({ bakery: ['b1', 'm2'], chilled: ['m1', 'm3'], pantry: ['p1'] })

    pointer(grip('m1'), 'pointerdown', 211)
    pointer(grip('m1'), 'pointermove', 221)
    await regroup({ bakery: ['b1'], chilled: ['m1', 'm3'], pantry: ['m2', 'p1'] })

    // Its old place went up by 64px (182 to 118); the pointer moved 10px, so
    // it is past m3 now, where the group ends.
    expect(drag.styleOf('m1')).toMatchObject({
      transform: 'translateY(64px) scale(1.03) rotate(-2deg)',
    })
    expect(drag.slot.value).toEqual({ top: 182, height: ROW })
    pointer(grip('m1'), 'pointerup', 221)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('m1', 4)
  })

  it('closes the gap of a neighbour that leaves the group', async () => {
    const { drag, grip, regroup, onDrop, onAnnounce } = setup()

    pointer(grip('m3'), 'pointerdown', 275)
    pointer(grip('m3'), 'pointermove', 200) // between m1 and m2
    await regroup({ bakery: ['b1'], chilled: ['m1', 'm3'], pantry: ['m2', 'p1'] })
    expect(drag.slot.value).toEqual({ top: 182, height: ROW })

    pointer(grip('m3'), 'pointerup', 200)
    vi.advanceTimersByTime(SORT_DROP_MS)
    // Its own place in what is left of the group.
    expect(onDrop).not.toHaveBeenCalled()
    expect(onAnnounce).not.toHaveBeenCalled()
  })

  it('does not follow a neighbour that leaves while the row settles', async () => {
    const { grip, regroup, onDrop } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 220) // between m2 and m3
    pointer(grip('m1'), 'pointerup', 220)
    await regroup({ bakery: ['b1'], chilled: ['m1', 'm3'], pantry: ['m2', 'p1'] })
    vi.advanceTimersByTime(SORT_DROP_MS)

    // Still before m3: nothing to write.
    expect(onDrop).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'only held', y: 275 },
    { name: 'moved, but not past a row', y: 265 },
  ])('writes nothing when a row joins the group above a row that is $name', async ({ y }) => {
    const { grip, regroup, onDrop, onAnnounce } = setup()

    pointer(grip('m3'), 'pointerdown', 275)
    pointer(grip('m3'), 'pointermove', y)
    // p1 stands between m2 and m3 in the shared order.
    await regroup({ bakery: ['b1'], chilled: ['m1', 'm2', 'p1', 'm3'] })
    pointer(grip('m3'), 'pointerup', y)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDrop).not.toHaveBeenCalled()
    expect(onAnnounce).not.toHaveBeenCalled()
  })

  it('keeps a real move when the row it passed leaves and another one joins', async () => {
    const { drag, grip, regroup, onDrop, onAnnounce } = setup()

    pointer(grip('m3'), 'pointerdown', 275)
    pointer(grip('m3'), 'pointermove', 200) // past m2, right after m1
    await regroup({ bakery: ['b1'], chilled: ['m1', 'p1', 'm3'], pantry: ['m2'] })
    // Among the rows of the lift this is the place of m3 itself.
    expect(drag.slot.value).toEqual({ top: 246, height: ROW })

    pointer(grip('m3'), 'pointermove', 201)
    pointer(grip('m3'), 'pointerup', 201)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).toHaveBeenCalledExactlyOnceWith('m3', 1)
    expect(onAnnounce).toHaveBeenCalledExactlyOnceWith('m3', 2, 3)
  })

  it('does not lift a row that changes its group during the long press', async () => {
    const { drag, part, regroup, toggled } = setup()
    const held = part('m2', '.toggle')

    pointer(held, 'pointerdown', 211)
    vi.advanceTimersByTime(SORT_LONG_PRESS_MS - 100)
    await regroup({ bakery: ['b1'], chilled: ['m1', 'm3'], pantry: ['m2', 'p1'] })
    vi.advanceTimersByTime(100)

    // Its new row is somewhere else, not under the finger.
    expect(drag.dragging.value).toBe(false)
    // The next tap counts, however soon it comes.
    pointer(held, 'pointerup', 211)
    const next = part('m3', '.toggle')
    pointer(next, 'pointerdown', 211)
    pointer(next, 'pointerup', 211)
    next.click()
    expect(toggled).toHaveBeenCalledExactlyOnceWith('m3')
  })
})
