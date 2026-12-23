import { flushPromises, mount } from '@vue/test-utils'
import { disposePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, h } from 'vue'

import { useGroupedList } from '@/composables/useGroupedList'
import { provideItemFormControl } from '@/composables/useItemFormControl'
import { SORT_DROP_MS } from '@/composables/useSortDrag'
import { createAppI18n } from '@/i18n'
import { rememberGrouped } from '@/services/groupedLists'
import type { ItemCategory } from '@/services/itemCategory/categories'
import { formatHLC } from '@/services/sync/hlc'
import { useToastsStore } from '@/stores/toasts'
import { makeItem, makeList, makeSuggestion } from '@/test/fixtures'
import { createFakeStores } from '@/test/stores'
import type { Item } from '@/types/api'

import ListItems from '../ListItems.vue'

// Dragging an item into another group (#139): its name goes to that category
// for the whole household, the item to its place there, and "Rückgängig" takes
// both back. Where the row lands is in useSortDragGroups.spec.ts.

const LIST = makeList({ id: 'l1' })

const item = (id: string, name: string, sortKey: string): Item =>
  makeItem({ id, name, sortKey, checked: false, checkedBy: null })

// Shared order: Milch, Vollkornbrot, Spaghetti, Eier, Reis, Xyzzy.
const ITEMS = [
  item('milk', 'Milch', 'a0'),
  item('bread', 'Vollkornbrot', 'a1'),
  item('pasta', 'Spaghetti', 'a2'),
  item('eggs', 'Eier', 'a3'),
  item('rice', 'Reis', 'a4'),
  item('x', 'Xyzzy', 'a5'),
]
const ORDER = ITEMS.map((i) => i.id)
const GROUPS = [
  ['Brot & Backwaren', 'Vollkornbrot'],
  ['Kühlregal', 'Milch', 'Eier'],
  ['Vorrat', 'Spaghetti', 'Reis'],
  ['Sonstiges', 'Xyzzy'],
]

// How far to drag Eier (200–258) for a place in Vorrat (heading at 276, rows
// at 306 and 370) and in Sonstiges (heading at 446).
const TO_TOP = 50
const TO_MIDDLE = 100
const TO_END = 170
const TO_OTHER = 220

const HEAD = 26
const ROW = 58

/** Lays out the groups like the browser; jsdom does not. */
function tops(area: Element): Map<Element, number> {
  const found = new Map<Element, number>()
  let top = 0
  for (const group of area.querySelectorAll('section.group')) {
    found.set(group.querySelector('.head')!, top)
    top += HEAD + 4
    found.set(group.querySelector('ul')!, top)
    const rows = group.querySelectorAll('li[data-sort-id]')
    for (const row of rows) {
      found.set(row, top)
      top += ROW + 6
    }
    if (rows.length > 0) top -= 6
    top += 18
  }
  return found
}

function stubLayout() {
  const define = (name: 'offsetTop' | 'offsetHeight', get: (el: HTMLElement) => number) => {
    const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)!
    Object.defineProperty(HTMLElement.prototype, name, {
      configurable: true,
      get(this: HTMLElement) {
        return get(this)
      },
    })
    onTestFinished(() => {
      Object.defineProperty(HTMLElement.prototype, name, original)
    })
  }
  define('offsetTop', (el) => {
    const area = el.closest('.groups')
    return area ? (tops(area).get(el) ?? 0) : 0
  })
  define('offsetHeight', (el) => (el.matches('.head') ? HEAD : ROW))
  const rect = vi
    .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
    .mockReturnValue({ left: 0, top: 0, right: 390, bottom: 540, height: 540 } as DOMRect)
  onTestFinished(() => rect.mockRestore())
}

function pointer(target: Element, type: string, y: number) {
  target.dispatchEvent(
    new PointerEvent(type, {
      pointerId: 1,
      pointerType: 'mouse',
      clientX: 100,
      clientY: y,
      bubbles: true,
      cancelable: true,
    }),
  )
}

async function setup({ items = ITEMS, locale = 'de' as 'de' | 'en' } = {}) {
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
  const fake = createFakeStores()
  onTestFinished(() => disposePinia(fake.pinia))
  fake.services.items.list.mockResolvedValue(items)
  await fake.stores.items.load('l1')
  const View = defineComponent({
    setup() {
      provideItemFormControl(
        () => LIST,
        () => false,
      )
      const grouped = useGroupedList(() => LIST.id)
      return () =>
        h(ListItems, {
          list: LIST,
          members: [],
          grouped: grouped.value,
          'onUpdate:grouped': (on: boolean) => (grouped.value = on),
        })
    },
  })
  const wrapper = mount(View, {
    attachTo: document.body,
    global: { plugins: [createAppI18n([locale], null)], stubs: { QuickAddBar: true } },
  })
  onTestFinished(() => wrapper.unmount())
  await flushPromises()
  stubLayout()
  const toasts = useToastsStore()

  const shown = () =>
    wrapper
      .findAll('section.group')
      .map((group) => [group.get('h2').text(), ...group.findAll('li .name').map((n) => n.text())])
  const flat = () => fake.stores.items.openItems('l1').map((i) => i.id)
  const said = () => wrapper.get('p.sr-only[aria-live]').text()
  const grip = (id: string) =>
    wrapper.get(`[data-sort-id="${id}"] [data-sort-grip]`).element as HTMLElement
  // What the server gets, in short.
  const written = () =>
    fake.outbox
      .changes()
      .map((c) =>
        c.kind === 'setCategory'
          ? [c.request.name, c.request.category]
          : c.kind === 'update'
            ? [c.itemId, c.change.sortKey]
            : [c.kind],
      )

  /** Drags a row by so many pixels and holds it there. */
  async function hold(id: string, by: number) {
    const held = grip(id)
    pointer(held, 'pointerdown', 100)
    pointer(held, 'pointermove', 100 + by)
    await flushPromises()
    return { release: () => pointer(held, 'pointerup', 100 + by) }
  }
  async function settle() {
    await vi.advanceTimersByTimeAsync(SORT_DROP_MS)
    await flushPromises()
  }
  async function drop(id: string, by: number) {
    const { release } = await hold(id, by)
    release()
    await settle()
  }
  async function undo() {
    toasts.runAction(toasts.toasts.at(-1)!.id)
    await flushPromises()
  }

  // Someone else changes something.
  async function assign(name: string, category: ItemCategory) {
    fake.events.emit({
      type: 'itemCategoryChanged',
      payload: {
        groupId: 'g1',
        actorId: 'ben',
        suggestion: makeSuggestion({
          id: `s-${name}`,
          name,
          category,
          categoryClock: formatHLC(Date.now() + 1000, 0, 'ben'),
        }),
      },
    })
    await flushPromises()
  }
  async function change(id: string, fields: Partial<Item>) {
    const before = items.find((i) => i.id === id)!
    fake.events.emit({
      type: 'itemChanged',
      payload: { groupId: 'g1', actorId: 'ben', item: { ...before, ...fields, serverSeq: 2 } },
    })
    await flushPromises()
  }
  async function remove(id: string) {
    fake.events.emit({
      type: 'itemDeleted',
      payload: { groupId: 'g1', listId: 'l1', itemId: id, actorId: 'ben', serverSeq: 2 },
    })
    await flushPromises()
  }
  const others = { assign, change, remove }
  return {
    ...fake,
    wrapper,
    toasts,
    shown,
    flat,
    said,
    grip,
    written,
    hold,
    settle,
    drop,
    undo,
    others,
  }
}

beforeEach(() => {
  localStorage.clear()
  rememberGrouped('l1', true)
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'requestAnimationFrame', 'cancelAnimationFrame'],
  })
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe('ListItems: dragging into another group', () => {
  it.each([
    ['de', 'nach Vorrat'],
    ['en', 'to Pantry'],
  ] as const)('%s: marks the group and says where the item goes', async (locale, text) => {
    const { wrapper, hold } = await setup({ locale })
    expect(wrapper.find('.goal').exists()).toBe(false)

    await hold('eggs', TO_MIDDLE)

    expect(wrapper.findAll('.goal').map((g) => g.text())).toEqual([text])
    expect(wrapper.get('[data-sort-id="eggs"]').find('.goal').exists()).toBe(true)
    expect(wrapper.findAll('.sort-target')).toHaveLength(1)
    const pantry = wrapper.findAll('section.group')[2]!
    expect(wrapper.findAll('.heading--target')).toHaveLength(1)
    expect(pantry.find('.heading--target').exists()).toBe(true)
    expect(wrapper.findAll('.sort-slot')).toHaveLength(1)
    expect(pantry.find('.sort-slot').exists()).toBe(true)
  })

  it('marks nothing inside its own group', async () => {
    const { wrapper, hold } = await setup()

    await hold('eggs', -64)

    expect(wrapper.find('.sort-slot').exists()).toBe(true)
    expect(wrapper.find('.goal, .sort-target, .heading--target').exists()).toBe(false)
  })

  it.each([
    {
      name: 'at the top',
      by: TO_TOP,
      pantry: ['Eier', 'Spaghetti', 'Reis'],
      order: ['milk', 'bread', 'eggs', 'pasta', 'rice', 'x'],
      place: 1,
    },
    {
      name: 'at the end',
      by: TO_END,
      pantry: ['Spaghetti', 'Reis', 'Eier'],
      order: ['milk', 'bread', 'pasta', 'rice', 'eggs', 'x'],
      place: 3,
    },
  ])('assigns the name and takes the place $name; undo takes both back', async (c) => {
    const { shown, flat, said, written, drop, undo, toasts, wrapper } = await setup()

    await drop('eggs', c.by)

    expect(shown()).toEqual([GROUPS[0], ['Kühlregal', 'Milch'], ['Vorrat', ...c.pantry], GROUPS[3]])
    expect(flat()).toEqual(c.order)
    // The category first: without it the place means nothing.
    expect(written()).toEqual([
      ['Eier', 'pantry'],
      ['eggs', expect.any(String)],
    ])
    expect(said()).toBe(`Eier, Vorrat, Platz ${c.place} von 3`)
    expect(toasts.toasts).toMatchObject([
      { text: '„Eier“ ist jetzt in Vorrat', actionLabel: 'Rückgängig' },
    ])
    expect(wrapper.find('.goal, .sort-target, .heading--target, .sort-slot').exists()).toBe(false)

    // All of it still waits in the outbox, as offline.
    await undo()

    expect(shown()).toEqual(GROUPS)
    expect(flat()).toEqual(ORDER)
    expect(written().slice(2)).toEqual([
      ['Eier', null],
      ['eggs', 'a3'],
    ])
  })

  it('writes no place if the item stands there anyway', async () => {
    const { shown, said, written, drop, undo } = await setup()

    await drop('eggs', TO_MIDDLE)

    expect(shown()[2]).toEqual(['Vorrat', 'Spaghetti', 'Eier', 'Reis'])
    expect(written()).toEqual([['Eier', 'pantry']])
    expect(said()).toBe('Eier, Vorrat, Platz 2 von 3')

    await undo()
    expect(shown()).toEqual(GROUPS)
    expect(written()).toEqual([
      ['Eier', 'pantry'],
      ['Eier', null],
    ])
  })

  it('goes to "Sonstiges" as an assignment by hand, and the old group vanishes', async () => {
    const { shown, written, drop } = await setup({
      items: ITEMS.filter((i) => i.id !== 'milk'),
    })

    // Alone in its group, it stands 64px higher.
    await drop('eggs', TO_OTHER)

    expect(shown()).toEqual([GROUPS[0], GROUPS[2], ['Sonstiges', 'Eier', 'Xyzzy']])
    expect(written()[0]).toEqual(['Eier', 'other'])
  })

  it('takes items of the same name along and lands above them at the top', async () => {
    const { shown, flat, written, drop, undo } = await setup({
      items: [...ITEMS, item('eggs2', 'eier', 'a1V')].sort((a, b) =>
        a.sortKey < b.sortKey ? -1 : 1,
      ),
    })
    const before = flat()

    await drop('eggs', TO_TOP)

    expect(shown()[1]).toEqual(['Kühlregal', 'Milch'])
    expect(shown()[2]).toEqual(['Vorrat', 'Eier', 'eier', 'Spaghetti', 'Reis'])
    // Only the dragged one gets a new place.
    expect(written()).toEqual([
      ['Eier', 'pantry'],
      ['eggs', expect.any(String)],
    ])

    await undo()
    expect(flat()).toEqual(before)
    expect(shown()[1]).toEqual(['Kühlregal', 'Milch', 'eier', 'Eier'])
  })

  it('gives the focus to the same button of the new row', async () => {
    const { grip, drop } = await setup()
    const old = grip('eggs')
    old.focus()

    await drop('eggs', TO_END)

    expect(grip('eggs')).not.toBe(old)
    expect(document.activeElement).toBe(grip('eggs'))
  })
})

describe('ListItems: others change something while a row is dragged', () => {
  it('only assigns the category if the group is empty by the time of the drop', async () => {
    const { shown, written, hold, settle, others } = await setup()
    const { release } = await hold('eggs', TO_END)
    release()

    await others.change('pasta', { checked: true })
    await others.change('rice', { checked: true })
    await settle()

    expect(written()).toEqual([['Eier', 'pantry']])
    expect(shown()[2]).toEqual(['Vorrat', 'Eier'])
  })

  it('keeps the heading of the group that empties until the drop', async () => {
    const { wrapper, shown, hold, others } = await setup()
    await hold('eggs', TO_TOP)

    await others.change('pasta', { checked: true })
    await others.change('rice', { checked: true })
    expect(shown().map(([heading]) => heading)).toEqual(GROUPS.map(([heading]) => heading))

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    await flushPromises()
    expect(wrapper.findAll('section.group')).toHaveLength(3)
  })

  it('takes the place next to the neighbour that is left', async () => {
    const { shown, flat, hold, settle, others } = await setup({
      items: [
        item('milk', 'Milch', 'a0'),
        item('bread', 'Vollkornbrot', 'a1'),
        item('pasta', 'Spaghetti', 'a2'),
        item('x', 'Xyzzy', 'a3'),
        item('rice', 'Reis', 'a4'),
        item('eggs', 'Eier', 'a5'),
      ],
    })
    // Between Spaghetti and Reis.
    const { release } = await hold('eggs', TO_MIDDLE)
    release()

    // Still open, but not in this group any more: right before Reis counts now.
    await others.assign('Spaghetti', 'bakery')
    await settle()

    expect(shown()[2]).toEqual(['Vorrat', 'Eier', 'Reis'])
    expect(flat()).toEqual(['milk', 'bread', 'pasta', 'x', 'eggs', 'rice'])
  })

  it.each([
    { name: 'checks it off', act: 'change', args: ['eggs', { checked: true }] },
    { name: 'deletes it', act: 'remove', args: ['eggs'] },
    { name: 'assigns it to a third group', act: 'assign', args: ['Eier', 'bakery'] },
    { name: 'assigns it to the group below the pointer', act: 'assign', args: ['Eier', 'pantry'] },
  ] as const)('writes nothing if someone $name', async ({ act, args }) => {
    for (const settling of [false, true]) {
      const { wrapper, written, hold, settle, others, toasts } = await setup()
      const { release } = await hold('eggs', TO_END)
      if (settling) release()

      await (others[act] as (...a: readonly unknown[]) => Promise<void>)(...args)
      if (!settling) release()
      await settle()

      expect(wrapper.find('.row--lifted').exists()).toBe(false)
      expect(written()).toEqual([])
      expect(toasts.toasts).toEqual([])
      wrapper.unmount()
    }
  })

  it.each([
    { name: 'while it is held', settling: false },
    { name: 'while it settles', settling: true },
  ])('writes nothing if the list is switched to flat $name', async ({ settling }) => {
    const { wrapper, flat, written, hold, settle } = await setup()
    const { release } = await hold('eggs', TO_END)
    if (settling) release()

    await wrapper.get('[role="switch"]').trigger('click')
    await flushPromises()
    if (!settling) release()
    await settle()

    expect(wrapper.find('ul.open').exists()).toBe(true)
    expect(wrapper.find('.row--lifted, .sort-slot').exists()).toBe(false)
    expect(written()).toEqual([])
    expect(flat()).toEqual(ORDER)
  })

  it('writes nothing after Escape', async () => {
    const { shown, written, hold, settle } = await setup()
    const { release } = await hold('eggs', TO_END)

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    release()
    await settle()

    expect(shown()).toEqual(GROUPS)
    expect(written()).toEqual([])
  })
})

describe('ListItems: undo after others changed something', () => {
  it('leaves a category that someone else chose since, but takes the place back', async () => {
    const { shown, flat, written, drop, undo, others } = await setup()
    await drop('eggs', TO_TOP)

    await others.assign('Eier', 'bakery')
    await undo()

    // Bens choice is newer than ours; ours still waits, so it shows until sent.
    expect(written().slice(2)).toEqual([['eggs', 'a3']])
    expect(flat()).toEqual(ORDER)
    expect(shown()[1]).toEqual(['Kühlregal', 'Milch'])
  })

  it('leaves the place that someone else gave the item since, but takes the category back', async () => {
    const { shown, written, drop, undo, others } = await setup()
    await drop('eggs', TO_TOP)

    await others.change('eggs', { sortKey: 'a9' })
    await undo()

    expect(written().slice(2)).toEqual([['Eier', null]])
    expect(shown()[1]).toEqual(['Kühlregal', 'Milch', 'Eier'])
  })

  it('takes the category back when the item is gone', async () => {
    const { written, drop, undo, others } = await setup()
    await drop('eggs', TO_TOP)

    await others.remove('eggs')
    const before = written().length
    await undo()

    expect(written().slice(before)).toEqual([['Eier', null]])
  })

  it('takes both back after the server has them', async () => {
    const { shown, flat, written, drop, undo, outbox } = await setup()
    await drop('eggs', TO_TOP)
    const [assigned, moved] = outbox.changes()
    if (assigned?.kind !== 'setCategory' || moved?.kind !== 'update') throw new Error('unexpected')
    outbox.answer({
      kind: 'setCategory',
      suggestion: makeSuggestion({
        id: 's-eggs',
        name: 'Eier',
        category: 'pantry',
        categoryClock: assigned.request.clock,
      }),
    })
    outbox.answer({
      kind: 'update',
      item: { ...ITEMS[3]!, sortKey: moved.change.sortKey!, serverSeq: 2 },
    })
    await flushPromises()

    await undo()

    expect(written()).toEqual([
      ['Eier', null],
      ['eggs', 'a3'],
    ])
    expect(shown()).toEqual(GROUPS)
    expect(flat()).toEqual(ORDER)
  })
})
