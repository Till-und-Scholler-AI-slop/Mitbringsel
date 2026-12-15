import { afterEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import { type SortEdge, useSortKeyboard } from '../useSortKeyboard'

// A <ul> with one row per ID, each with a grip and a second button, in the
// document so focus works.
function setup(initial: string[]) {
  let ids = [...initial]
  const list = document.createElement('ul')
  document.body.append(list)
  function render() {
    list.replaceChildren(
      ...ids.map((id) => {
        const row = document.createElement('li')
        row.dataset.sortId = id
        const grip = document.createElement('button')
        grip.dataset.sortGrip = ''
        const other = document.createElement('button')
        other.className = 'toggle'
        row.append(grip, other)
        return row
      }),
    )
  }
  render()

  const onMove = vi.fn((itemId: string, toIndex: number) => {
    // Like the store: the new order shows at once, the DOM nodes are new.
    ids = ids.filter((id) => id !== itemId)
    ids.splice(toIndex, 0, itemId)
    render()
  })
  const onAnnounce = vi.fn<(id: string, place: number, count: number, edge: SortEdge) => void>()
  const { onKeydown } = useSortKeyboard({
    list: () => list,
    openIds: () => ids,
    onMove,
    onAnnounce,
  })
  list.addEventListener('keydown', onKeydown)

  const row = (id: string) => list.querySelector<HTMLElement>(`[data-sort-id="${id}"]`)!
  const grip = (id: string) => row(id).querySelector<HTMLElement>('[data-sort-grip]')!
  function press(target: HTMLElement, key: string) {
    const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
    target.dispatchEvent(event)
    return event
  }
  return { list, onMove, onAnnounce, row, grip, press, ids: () => ids }
}

afterEach(() => {
  document.body.replaceChildren()
})

describe('useSortKeyboard', () => {
  it('moves the item one place down and says its new place', () => {
    const { grip, press, onMove, onAnnounce } = setup(['a', 'b', 'c'])

    const event = press(grip('a'), 'ArrowDown')

    expect(onMove).toHaveBeenCalledExactlyOnceWith('a', 1)
    expect(onAnnounce).toHaveBeenCalledExactlyOnceWith('a', 2, 3, null)
    expect(event.defaultPrevented).toBe(true)
  })

  it('moves the item one place up', () => {
    const { grip, press, onMove, onAnnounce } = setup(['a', 'b', 'c'])

    press(grip('c'), 'ArrowUp')

    expect(onMove).toHaveBeenCalledExactlyOnceWith('c', 1)
    expect(onAnnounce).toHaveBeenCalledExactlyOnceWith('c', 2, 3, null)
  })

  it('only announces the edge at the top and at the bottom', () => {
    const { grip, press, onMove, onAnnounce } = setup(['a', 'b', 'c'])

    const up = press(grip('a'), 'ArrowUp')
    const down = press(grip('c'), 'ArrowDown')

    expect(onMove).not.toHaveBeenCalled()
    expect(onAnnounce.mock.calls).toEqual([
      ['a', 1, 3, 'top'],
      ['c', 3, 3, 'bottom'],
    ])
    expect(up.defaultPrevented).toBe(true)
    expect(down.defaultPrevented).toBe(true)
  })

  it('ignores other keys and keys outside a grip', () => {
    const { grip, row, press, onMove, onAnnounce } = setup(['a', 'b', 'c'])

    const other = press(grip('a'), 'ArrowLeft')
    const enter = press(grip('a'), 'Enter')
    const toggle = press(row('a').querySelector<HTMLElement>('.toggle')!, 'ArrowDown')

    expect(onMove).not.toHaveBeenCalled()
    expect(onAnnounce).not.toHaveBeenCalled()
    expect([other, enter, toggle].map((e) => e.defaultPrevented)).toEqual([false, false, false])
  })

  it('gives the focus back to the grip of the moved item', async () => {
    const { grip, press, ids } = setup(['a', 'b', 'c'])
    grip('a').focus()

    press(grip('a'), 'ArrowDown')
    await nextTick()

    expect(ids()).toEqual(['b', 'a', 'c'])
    expect(document.activeElement).toBe(grip('a'))
  })
})
