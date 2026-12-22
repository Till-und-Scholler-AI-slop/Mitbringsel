import { describe, expect, it } from 'vitest'

import { makeItem } from '@/test/fixtures'
import type { Item } from '@/types/api'

import { keyboardTarget, moveInGroup } from '../sortDrag'
import { compareOrder, endKey, keysForMove } from '../sortOrder'

// Sorting inside a group of the grouped view (ADR 0014, ADR 0020): a group is
// a part of the one shared order, so a move in it must also make sense in the
// flat list the others may look at.

describe('moveInGroup', () => {
  // The example of ADR 0014: flat Milch, Brot, Joghurt, Nudeln, Butter; the
  // group "Kühlregal" shows Milch, Joghurt, Butter.
  const FLAT = ['milk', 'bread', 'yogurt', 'pasta', 'butter']
  const CHILLED = ['milk', 'yogurt', 'butter']

  function flatAfter(itemId: string, toIndex: number) {
    const rest = FLAT.filter((id) => id !== itemId)
    rest.splice(toIndex, 0, itemId)
    return rest
  }

  it.each([
    {
      name: 'to the top: right before the first one of the group',
      item: 'butter',
      before: null,
      after: 'milk',
      place: 0,
      flat: ['butter', 'milk', 'bread', 'yogurt', 'pasta'],
    },
    {
      name: 'in between: right after the neighbour above',
      item: 'butter',
      before: 'milk',
      after: 'yogurt',
      place: 1,
      flat: ['milk', 'butter', 'bread', 'yogurt', 'pasta'],
    },
    {
      name: 'to the end: right after the last one of the group',
      item: 'milk',
      before: 'butter',
      after: null,
      place: 2,
      flat: ['bread', 'yogurt', 'pasta', 'butter', 'milk'],
    },
    {
      name: 'the neighbour above has left the group: before the one below',
      item: 'milk',
      before: 'bread',
      after: 'butter',
      place: 1,
      flat: ['bread', 'yogurt', 'pasta', 'milk', 'butter'],
    },
  ])('$name', ({ item, before, after, place, flat }) => {
    const move = moveInGroup(FLAT, CHILLED, item, before, after)

    expect(move?.place).toBe(place)
    expect(flatAfter(item, move!.toIndex)).toEqual(flat)
  })

  it('does not touch the flat list if the item keeps its place in the group', () => {
    // Right after yogurt would be another place in the flat list, before pasta.
    expect(moveInGroup(FLAT, CHILLED, 'butter', 'yogurt', null)).toBeNull()
    expect(moveInGroup(FLAT, CHILLED, 'milk', null, 'yogurt')).toBeNull()
  })

  it('is no move without a neighbour or without the item in the group', () => {
    expect(moveInGroup(FLAT, CHILLED, 'milk', 'bread', 'pasta')).toBeNull()
    expect(moveInGroup(FLAT, CHILLED, 'bread', 'milk', 'yogurt')).toBeNull()
    expect(moveInGroup(FLAT, ['bread'], 'bread', null, null)).toBeNull()
  })
})

describe('random moves inside the groups against a simple model', () => {
  // mulberry32: the same numbers in every run.
  function randomFrom(seed: number) {
    let state = seed
    return (below: number) => {
      state = (state + 0x6d2b79f5) | 0
      let t = Math.imul(state ^ (state >>> 15), 1 | state)
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
      return Math.floor((((t ^ (t >>> 14)) >>> 0) / 4294967296) * below)
    }
  }

  const STEPS = 700
  const GROUPS = 4

  it.each([1, 2, 3, 4, 5])('seed %i', (seed) => {
    const random = randomFrom(seed)
    let items: Item[] = []
    const groupById = new Map<string, number>()
    let moves = 0
    let ties = 0

    const sorted = (list: Item[]) => [...list].sort(compareOrder)
    const openIds = () => items.filter((i) => !i.checked).map((i) => i.id)
    const groupOf = (id: string) =>
      openIds().filter((other) => groupById.get(other) === groupById.get(id))
    const pick = <T>(list: readonly T[]) => list[random(list.length)]!

    function add() {
      const id = `i${random(1e9)}`
      groupById.set(id, random(GROUPS))
      items = sorted([...items, makeItem({ id, sortKey: endKey(items), checked: false })])
    }

    /** Moves an item to some place in its group, by drag or by key. */
    function moveOf(itemId: string) {
      const group = groupOf(itemId)
      const others = group.filter((id) => id !== itemId)
      const key = pick(['ArrowUp', 'ArrowDown'] as const)
      // A drag to any place, or one step by key.
      const place =
        random(2) === 0
          ? random(group.length)
          : (keyboardTarget(group.indexOf(itemId), group.length, key) ?? group.indexOf(itemId))
      const move = moveInGroup(
        openIds(),
        group,
        itemId,
        others[place - 1] ?? null,
        others[place] ?? null,
      )
      const changes = move ? keysForMove(items, itemId, move.toIndex) : []
      return { others, place, stays: place === group.indexOf(itemId), changes }
    }

    function apply(changes: { itemId: string; sortKey: string }[]) {
      const keys = new Map(changes.map((c) => [c.itemId, c.sortKey]))
      items = sorted(items.map((i) => ({ ...i, sortKey: keys.get(i.id) ?? i.sortKey })))
    }

    for (let i = 0; i < 16; i++) add()
    for (let step = 0; step < STEPS; step++) {
      const what = random(12)
      if (what === 0 && items.length < 24) {
        add()
        continue
      }
      if (what === 1) {
        const id = pick(items).id
        items = items.map((i) => (i.id === id ? { ...i, checked: !i.checked } : i))
        continue
      }
      if (what === 2) {
        groupById.set(pick(items).id, random(GROUPS))
        continue
      }
      const open = openIds()
      if (open.length < 2) continue
      if (what === 3) {
        // Two devices moved into the same gap at once: equal keys.
        const { sortKey } = pick(items)
        apply([{ itemId: pick(open), sortKey }])
        ties += new Set(items.map((i) => i.sortKey)).size < items.length ? 1 : 0
        continue
      }

      const itemId = pick(open)
      const before = { all: items.map((i) => i.id), open }
      const { others, place, stays, changes } = moveOf(itemId)
      moves += changes.length > 0 ? 1 : 0
      // The model: take the item out of the flat list and put it right after
      // its new neighbour above, at the top of the group right before the one
      // below. On its own place in the group it does not move at all.
      const model = open.filter((id) => id !== itemId)
      const above = others[place - 1]
      const gap = above === undefined ? model.indexOf(others[0]!) : model.indexOf(above) + 1
      model.splice(stays ? open.indexOf(itemId) : gap, 0, itemId)
      apply(changes)

      expect(openIds()).toEqual(model)
      // The group shows the item where it was dropped …
      const shown = [...others]
      shown.splice(place, 0, itemId)
      expect(groupOf(itemId)).toEqual(shown)
      // … and nothing else moves, checked items included.
      expect(items.map((i) => i.id).filter((id) => id !== itemId)).toEqual(
        before.all.filter((id) => id !== itemId),
      )
    }
    // The run did test something, equal keys too.
    expect(moves).toBeGreaterThan(200)
    expect(ties).toBeGreaterThan(0)
  })
})
