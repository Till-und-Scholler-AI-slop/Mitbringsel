import { flushPromises } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, ref } from 'vue'

import type { Neighbours } from '@/services/sortDrag'

import { SORT_DROP_MS, SORT_LONG_PRESS_MS, useSortDrag } from '../useSortDrag'

// Dragging inside a group of the grouped view (ADR 0020): one element around
// all groups, each group with a <ul> of its own. The flat list is covered by
// useSortDrag.spec.ts.

type Groups = Partial<Record<string, string[]>>

const ROW = 58
const GAP = 6
const HEAD = 30

// Shared order: m1 b1 m2 p1 m3. Rows of 58px, 6px apart, a heading of 30px
// above each group. bakery: b1 30–88; chilled: heading 88–118, m1 118–176,
// m2 182–240, m3 246–304; pantry: heading 304–334, p1 334–392.
const ORDER = ['m1', 'b1', 'm2', 'p1', 'm3']
const MIDDLES: Record<string, number> = { b1: 59, m1: 147, m2: 211, m3: 275, p1: 363 }
const GROUPS: Groups = { bakery: ['b1'], chilled: ['m1', 'm2', 'm3'], pantry: ['p1'] }

let stopScope: (() => void) | null = null

// margins: above and below a row, as of one someone else just changed.
function setup({
  reducedMotion = false,
  margins = {},
}: { reducedMotion?: boolean; margins?: Record<string, number> } = {}) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: reducedMotion && query.includes('reduce'),
      addEventListener() {},
      removeEventListener() {},
    })),
  )
  // The browser tells when the list changes its size.
  let resized: (() => void) | null = null
  vi.stubGlobal(
    'ResizeObserver',
    class {
      constructor(private callback: () => void) {}
      observe() {
        resized = this.callback
      }
      disconnect() {
        resized = null
      }
    },
  )
  const order = ref(ORDER)
  const groups = ref(GROUPS)
  const area = document.createElement('div')
  // Set below; the rows are drawn once before.
  const shown: { drag?: ReturnType<typeof useSortDrag> } = {}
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
    // As ListItems shows them: the groups of the lift stay, and late rows of a
    // group come last.
    const names = Object.keys({ ...GROUPS, ...groups.value }).filter(
      (name) => name in groups.value || shown.drag?.heldGroups.value.includes(name),
    )
    const lists = names.flatMap((name) => {
      const own = groups.value[name] ?? []
      const ids = shown.drag?.displayedIds(own, name) ?? own
      const head =
        area.querySelector<HTMLElement>(`[data-sort-head="${name}"]`) ??
        document.createElement('h2')
      head.dataset.sortHead = name
      Object.defineProperty(head, 'offsetTop', { value: top, configurable: true })
      Object.defineProperty(head, 'offsetHeight', { value: HEAD, configurable: true })
      const list =
        area.querySelector<HTMLElement>(`[data-group="${name}"]`) ?? document.createElement('ul')
      list.dataset.group = name
      list.style.rowGap = `${GAP}px`
      top += HEAD
      const from = top
      Object.defineProperty(list, 'offsetTop', { value: from, configurable: true })
      list.replaceChildren(
        ...ids.map((id) => {
          const row = list.querySelector<HTMLElement>(`[data-sort-id="${id}"]`) ?? newRow(id)
          const margin = margins[id] ?? 0
          row.style.marginTop = `${margin}px`
          row.style.marginBottom = `${margin}px`
          Object.defineProperty(row, 'offsetTop', { value: top + margin, configurable: true })
          Object.defineProperty(row, 'offsetHeight', { value: ROW, configurable: true })
          top += margin + ROW + margin + GAP
          return row
        }),
      )
      if (ids.length > 0) top -= GAP
      const to = top
      list.getBoundingClientRect = () => rect(from, to)
      return [head, list]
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
  const onDropInGroup = vi.fn<(id: string, group: string, neighbours: Neighbours) => void>()
  const onAnnounce = vi.fn<(id: string, place: number, count: number) => void>()
  const scope = effectScope()
  const sorting = scope.run(() =>
    useSortDrag({
      list: () => area,
      openIds: () => [...order.value],
      groupOf: (id) => Object.values(groups.value).find((ids) => ids?.includes(id)) ?? [],
      topEdge: () => 0,
      bottomEdge: () => 800,
      onDrop,
      onDropInGroup,
      onAnnounce,
    }),
  )!
  shown.drag = sorting
  stopScope = () => scope.stop()

  // Someone else assigns names to other categories: the order stays.
  async function regroup(next: Groups) {
    const { height } = area.getBoundingClientRect()
    groups.value = next
    render()
    await flushPromises()
    if (area.getBoundingClientRect().height !== height) resized?.()
  }
  const part = (id: string, selector: string) =>
    area.querySelector<HTMLElement>(`[data-sort-id="${id}"] ${selector}`)!
  const grip = (id: string) => part(id, '[data-sort-grip]')
  return {
    order,
    area,
    toggled,
    onDrop,
    onDropInGroup,
    onAnnounce,
    drag: sorting,
    regroup,
    part,
    grip,
  }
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

  it('keeps the order of the lift in every group', async () => {
    const { drag, grip, regroup } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 220)
    await regroup({ bakery: ['b1'], chilled: ['m1', 'm3'], pantry: ['p1', 'm2'] })

    expect(drag.displayedIds(['x', 'm3', 'm1'], 'chilled')).toEqual(['m1', 'm3', 'x'])
    // m2 stood in another group at the lift.
    expect(drag.displayedIds(['m2', 'p1'], 'pantry')).toEqual(['p1', 'm2'])
  })
})

describe('useSortDrag: into another group', () => {
  it.each([
    {
      name: 'the top of the group below',
      item: 'm1',
      by: 160,
      slot: 270,
      target: { group: 'pantry', top: 240, height: 152 },
      neighbours: { beforeId: null, afterId: 'p1' },
    },
    {
      name: 'the end of the group below, as far as the row goes',
      item: 'm1',
      by: 290,
      slot: 334,
      target: { group: 'pantry', top: 240, height: 152 },
      neighbours: { beforeId: 'p1', afterId: null },
    },
    {
      name: 'the end of the group above',
      item: 'm1',
      by: -40,
      slot: 94,
      target: { group: 'bakery', top: 0, height: 152 },
      neighbours: { beforeId: 'b1', afterId: null },
    },
    {
      name: 'the top of the group above, as far as the row goes',
      item: 'm1',
      by: -190,
      slot: 30,
      target: { group: 'bakery', top: 0, height: 152 },
      neighbours: { beforeId: null, afterId: 'b1' },
    },
    {
      name: 'the middle of a group',
      item: 'p1',
      by: -150,
      slot: 182,
      target: { group: 'chilled', top: 88, height: 280 },
      neighbours: { beforeId: 'm1', afterId: 'm2' },
    },
    {
      name: 'the top of a group, still on its heading',
      item: 'p1',
      by: -240,
      slot: 118,
      target: { group: 'chilled', top: 88, height: 280 },
      neighbours: { beforeId: null, afterId: 'm1' },
    },
    {
      name: 'a group past another one',
      item: 'b1',
      by: 270,
      slot: 270,
      target: { group: 'pantry', top: 240, height: 152 },
      neighbours: { beforeId: null, afterId: 'p1' },
    },
  ])('drops at $name', ({ item, by, slot, target, neighbours }) => {
    const { drag, grip, onDrop, onDropInGroup, onAnnounce } = setup()

    const y = MIDDLES[item]!
    pointer(grip(item), 'pointerdown', y)
    pointer(grip(item), 'pointermove', y + by)
    expect(drag.slot.value).toEqual({ top: slot, height: ROW })
    expect(drag.target.value).toEqual(target)

    pointer(grip(item), 'pointerup', y + by)
    // It settles in the gap, and the group stays marked until then.
    expect(drag.target.value).toEqual(target)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDropInGroup).toHaveBeenCalledExactlyOnceWith(item, target.group, neighbours)
    expect(onDrop).not.toHaveBeenCalled()
    // Its new group and place are only known once the category changed.
    expect(onAnnounce).not.toHaveBeenCalled()
    expect(drag.target.value).toBeNull()
  })

  it('moves everything between the two places aside, headings too', () => {
    const { drag, grip } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    // Only held, it has no target yet.
    expect(drag.target.value).toBeNull()
    pointer(grip('m1'), 'pointermove', 307)

    for (const id of ['m2', 'm3']) {
      expect(drag.styleOf(id)).toMatchObject({ transform: 'translateY(-64px)' })
    }
    expect(drag.headingStyleOf('pantry')).toMatchObject({ transform: 'translateY(-64px)' })
    for (const id of ['b1', 'p1']) expect(drag.styleOf(id)).toMatchObject({ transform: undefined })
    for (const group of ['bakery', 'chilled']) {
      expect(drag.headingStyleOf(group)).toMatchObject({ transform: undefined })
    }
  })

  it('stays in its group until it has left the heading above it', () => {
    const { drag, grip } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 147 - HEAD + 1)
    expect(drag.target.value).toBeNull()
    pointer(grip('m1'), 'pointermove', 147 - HEAD)
    expect(drag.target.value).toMatchObject({ group: 'bakery' })
  })

  it.each([
    { name: 'back at its own place', end: (y: number) => ({ type: 'pointerup', y }) },
    { name: 'far outside the list', end: () => ({ type: 'pointerup', y: 500 }) },
    { name: 'when the browser cancels', end: (y: number) => ({ type: 'pointercancel', y }) },
  ])('writes nothing $name', ({ end }) => {
    const { drag, grip, onDrop, onDropInGroup } = setup()

    pointer(grip('p1'), 'pointerdown', 363)
    pointer(grip('p1'), 'pointermove', 200)
    pointer(grip('p1'), 'pointermove', 363)
    const { type, y } = end(363)
    pointer(grip('p1'), type, y)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(drag.dragging.value).toBe(false)
    expect(onDrop).not.toHaveBeenCalled()
    expect(onDropInGroup).not.toHaveBeenCalled()
  })

  it('writes nothing after Escape over another group', () => {
    const { drag, grip, onDropInGroup } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 307)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(drag.target.value).toBeNull()
    pointer(grip('m1'), 'pointerup', 307)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDropInGroup).not.toHaveBeenCalled()
  })

  it('writes nothing after Escape while the row settles', () => {
    const { drag, grip, part, toggled, onDropInGroup } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 307)
    pointer(grip('m1'), 'pointerup', 307)
    part('m1', '.toggle').click()
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    expect(drag.dragging.value).toBe(false)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDropInGroup).not.toHaveBeenCalled()
    // Only the click of the release was swallowed, not the next tap.
    expect(toggled).not.toHaveBeenCalled()
    part('m1', '.toggle').click()
    expect(toggled).toHaveBeenCalledOnce()
  })

  it('drops at once with reduced motion', () => {
    const { grip, onDropInGroup } = setup({ reducedMotion: true })

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 307)
    pointer(grip('m1'), 'pointerup', 307)

    expect(onDropInGroup).toHaveBeenCalledOnce()
  })

  it('scrolls on through the other groups to the end of the list', () => {
    const { area, grip } = setup()
    area.getBoundingClientRect = () =>
      ({
        left: 0,
        right: 390,
        top: 0 - window.scrollY,
        bottom: 3000 - window.scrollY,
      }) as DOMRect
    vi.stubGlobal(
      'scrollBy',
      vi.fn((_x: number, y: number) => (window.scrollY += y)),
    )

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 795)
    vi.advanceTimersByTime(5000)

    // The end of the list (3000) shows at the bottom edge (800) at 2200.
    expect(window.scrollY).toBeGreaterThanOrEqual(2200)
    expect(window.scrollY).toBeLessThan(2200 + 14)
  })
})

// Someone else just changed p1: it has a margin of 6px, 340–398 (issue #533).
describe('useSortDrag: into a group with a changed row', () => {
  it.each([
    { name: 'above it', y: 300, top: 270 },
    { name: 'below it', y: 400, top: 346 },
  ])('shows the place where the row lands $name', ({ y, top }) => {
    const { drag, grip } = setup({ margins: { p1: 6 } })

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', y)

    expect(drag.slot.value).toEqual({ top, height: ROW })
    // Around the heading and both rows with the margin, as they stand then.
    expect(drag.target.value).toEqual({ group: 'pantry', top: 240, height: 164 })
  })
})

describe('useSortDrag: scrolling at the edge with groups', () => {
  // A page of 3000px, scrolled by 400; the screen shows 0–800 of it above the
  // bar at the bottom and ends at 900.
  function setupPage() {
    const context = setup()
    context.area.getBoundingClientRect = () =>
      ({
        left: 0,
        right: 390,
        top: 0 - window.scrollY,
        bottom: 3000 - window.scrollY,
      }) as DOMRect
    window.scrollY = 400
    vi.stubGlobal('innerHeight', 900)
    vi.stubGlobal(
      'scrollBy',
      vi.fn((_x: number, y: number) => (window.scrollY += y)),
    )
    /** Moves the finger there and lets it rest. */
    function rest(id: string, ys: number[], ms = 1000) {
      for (const y of ys) {
        pointer(context.grip(id), 'pointermove', y)
        vi.advanceTimersByTime(ms)
      }
    }
    return { ...context, rest }
  }

  it.each([
    { name: 'bottom', id: 'm3', from: 780, ys: [785, 775, 788, 780] },
    { name: 'bottom, at the bar', id: 'm3', from: 799, ys: [804, 794, 807] },
    { name: 'top', id: 'm1', from: 40, ys: [35, 45, 32, 40] },
    { name: 'top, at the very edge', id: 'm1', from: 6, ys: [1, 11, 1] },
  ])('assigns nothing when the finger trembles at the $name', ({ id, from, ys }) => {
    const { grip, rest, onDrop, onDropInGroup } = setupPage()

    pointer(grip(id), 'pointerdown', from)
    rest(id, ys)
    expect(window.scrollY).toBe(400)
    pointer(grip(id), 'pointerup', ys.at(-1)!)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDrop).not.toHaveBeenCalled()
    expect(onDropInGroup).not.toHaveBeenCalled()
  })

  it.each([
    { name: 'into the bottom zone', from: 600, ys: [750], down: true },
    { name: 'into the top zone', from: 200, ys: [50], down: false },
    { name: 'down inside the zone', from: 770, ys: [794], down: true },
    { name: 'up inside the zone', from: 50, ys: [26], down: false },
    // No 24px left to the end of the screen.
    { name: 'up right below the top', from: 20, ys: [7], down: false },
    { name: 'away from the bottom and back to the start', from: 780, ys: [500, 780], down: true },
    { name: 'away from the top and back to the start', from: 6, ys: [300, 6], down: false },
  ])('scrolls when the finger goes $name', ({ from, ys, down }) => {
    const { grip, rest } = setupPage()

    pointer(grip('m2'), 'pointerdown', from)
    // Two frames are enough: a real drag does not wait.
    rest('m2', ys, 40)

    expect(Math.sign(window.scrollY - 400)).toBe(down ? 1 : -1)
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

    // Its old place went up by 64px (182 to 118) and the pointer moved 10px, so
    // it is past m3 now, but not past the next heading.
    expect(drag.styleOf('m1')).toMatchObject({
      transform: 'translateY(74px) scale(1.03) rotate(-2deg)',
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
    expect(drag.slot.value).toEqual({ top: 182, height: ROW })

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

  it('keeps a group that someone else empties while the row is over it', async () => {
    const { drag, grip, regroup, onDropInGroup } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 350)
    await regroup({ bakery: ['b1'], chilled: ['m1', 'm2', 'm3'] })

    expect(drag.heldGroups.value).toEqual(['bakery', 'chilled', 'pantry'])
    expect(drag.slot.value).toEqual({ top: 270, height: ROW })
    expect(drag.target.value).toEqual({ group: 'pantry', top: 240, height: 88 })
    pointer(grip('m1'), 'pointerup', 350)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDropInGroup).toHaveBeenCalledExactlyOnceWith('m1', 'pantry', {
      beforeId: null,
      afterId: null,
    })
    expect(drag.heldGroups.value).toEqual([])
  })

  it('writes nothing when only the list moving puts the row back to its place', async () => {
    const { drag, grip, regroup, onDrop, onDropInGroup } = setup()

    pointer(grip('m3'), 'pointerdown', 275)
    pointer(grip('m3'), 'pointermove', 325)
    expect(drag.target.value).toMatchObject({ group: 'pantry' })
    // Pushed down by a new row further up, while another one joins above it.
    await regroup({ bakery: ['b1', 'x'], chilled: ['m1', 'm2', 'y', 'm3'], pantry: ['p1'] })
    expect(drag.target.value).toBeNull()

    pointer(grip('m3'), 'pointerup', 325)
    vi.advanceTimersByTime(SORT_DROP_MS)
    expect(onDrop).not.toHaveBeenCalled()
    expect(onDropInGroup).not.toHaveBeenCalled()
  })

  it('reaches an emptied group above, too', async () => {
    const { drag, grip, regroup } = setup()

    pointer(grip('p1'), 'pointerdown', 363)
    pointer(grip('p1'), 'pointermove', 10)
    await regroup({ chilled: ['m1', 'm2', 'm3'], pantry: ['p1'] })

    expect(drag.slot.value).toEqual({ top: 30, height: ROW })
    expect(drag.target.value).toEqual({ group: 'bakery', top: 0, height: 88 })
  })

  it.each([
    { name: 'a row', next: { bakery: ['b1'], chilled: ['m2', 'm3', 'x', 'm1'], pantry: ['p1'] } },
    {
      name: 'a group',
      next: { bakery: ['b1'], chilled: ['m1', 'm2', 'm3'], frozen: ['x'], pantry: ['p1'] },
    },
  ])('makes room with $name that came after the lift, but is no place there', async ({ next }) => {
    const { drag, grip, regroup, onDropInGroup } = setup()
    pointer(grip('p1'), 'pointerdown', 363)
    pointer(grip('p1'), 'pointermove', 320)
    expect(drag.target.value).toMatchObject({ group: 'chilled' })
    await regroup(next)

    // Still at the pointer, wherever its old place is now.
    pointer(grip('p1'), 'pointermove', 319)
    pointer(grip('p1'), 'pointerup', 319)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDropInGroup).toHaveBeenCalledExactlyOnceWith('p1', 'chilled', {
      beforeId: 'm3',
      afterId: null,
    })
  })

  it('does not land right below the heading of a group that came after the lift', async () => {
    const { drag, grip, regroup, onDropInGroup } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 307)
    await regroup({ ...GROUPS, frozen: ['x'] })
    // As far down as it goes: the new group stands below pantry.
    pointer(grip('m1'), 'pointermove', 700)
    pointer(grip('m1'), 'pointermove', 440)
    expect(drag.target.value).toMatchObject({ group: 'pantry' })
    pointer(grip('m1'), 'pointerup', 440)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDropInGroup).toHaveBeenCalledExactlyOnceWith('m1', 'pantry', {
      beforeId: 'p1',
      afterId: null,
    })
  })

  it('keeps the chosen place when a late row comes in above while the row settles', async () => {
    const { drag, grip, regroup, onDropInGroup } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 400)
    pointer(grip('m1'), 'pointerup', 400)
    await regroup({ bakery: ['b1', 'x'], chilled: ['m1', 'm2', 'm3'], pantry: ['p1'] })
    expect(drag.target.value).toMatchObject({ group: 'pantry' })
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDropInGroup).toHaveBeenCalledExactlyOnceWith('m1', 'pantry', {
      beforeId: 'p1',
      afterId: null,
    })
  })

  it('writes nothing when the dragged item itself goes to the group it is over', async () => {
    const { drag, grip, regroup, onDrop, onDropInGroup } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 307)
    await regroup({ bakery: ['b1'], chilled: ['m2', 'm3'], pantry: ['m1', 'p1'] })
    expect(drag.dragging.value).toBe(false)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDrop).not.toHaveBeenCalled()
    expect(onDropInGroup).not.toHaveBeenCalled()
  })

  it('writes nothing when the dragged item is gone', async () => {
    const { order, drag, grip, onDropInGroup } = setup()

    pointer(grip('m1'), 'pointerdown', 147)
    pointer(grip('m1'), 'pointermove', 307)
    pointer(grip('m1'), 'pointerup', 307)
    order.value = ORDER.filter((id) => id !== 'm1')
    await flushPromises()
    expect(drag.dragging.value).toBe(false)
    vi.advanceTimersByTime(SORT_DROP_MS)

    expect(onDropInGroup).not.toHaveBeenCalled()
  })
})
