import { flushPromises, mount } from '@vue/test-utils'
import { disposePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'

import { useGroupedList } from '@/composables/useGroupedList'
import { provideItemFormControl } from '@/composables/useItemFormControl'
import { SORT_DROP_MS } from '@/composables/useSortDrag'
import { createAppI18n } from '@/i18n'
import { rememberGrouped } from '@/services/groupedLists'
import { categoryFromName } from '@/services/itemCategory/match'
import { formatHLC } from '@/services/sync/hlc'
import { makeItem, makeList, makeRecipe, makeSuggestion } from '@/test/fixtures'
import { createFakeStores } from '@/test/stores'
import type { Item, List } from '@/types/api'

import ListItems from '../ListItems.vue'

// Still the real functions, only their calls are recorded.
vi.mock('@/services/itemCategory/match', { spy: true })

// The grouped view of a list (ADR 0020), with the real word list: eggs, milk
// and butter are "chilled", bread is "bakery", spaghetti is "pantry".

const LIST = makeList({ id: 'l1' })
const FLAT = makeList({ id: 'l2', name: 'Baumarkt' })

const item = (id: string, name: string, sortKey: string, checked = false): Item =>
  makeItem({ id, name, sortKey, checked, checkedBy: checked ? 'u1' : null })

const ITEMS = [
  item('milk', 'Milch', 'a0'),
  item('bread', 'Vollkornbrot', 'a1'),
  item('pasta', 'Spaghetti', 'a2'),
  item('eggs', 'Eier', 'a3'),
  item('salt', 'Salz', 'a4', true),
]

interface Options {
  items?: Item[]
  /** The list column of a large screen, with the form as a card. */
  columnMode?: boolean
  locale?: 'de' | 'en'
}

async function setup({ items = ITEMS, columnMode = false, locale = 'de' }: Options = {}) {
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: columnMode && query.includes('min-width'),
      addEventListener() {},
      removeEventListener() {},
    })),
  )
  const fake = createFakeStores()
  onTestFinished(() => disposePinia(fake.pinia))
  fake.services.items.list.mockImplementation((listId) =>
    Promise.resolve(
      listId === 'l1'
        ? items
        : [
            { ...item('screws', 'Schrauben', 'a0'), listId: 'l2' },
            { ...item('nails', 'Nägel', 'a1', true), listId: 'l2' },
          ],
    ),
  )
  await fake.stores.items.load('l1')
  await fake.stores.items.load('l2')
  const list = ref<List>(LIST)
  let control!: ReturnType<typeof provideItemFormControl>
  const View = defineComponent({
    setup() {
      control = provideItemFormControl(
        () => list.value,
        () => false,
      )
      // As ListView does it.
      const grouped = useGroupedList(() => list.value.id)
      return () =>
        h(ListItems, {
          list: list.value,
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

  // What the screen shows: every group with its heading and its rows.
  const shown = () =>
    wrapper
      .findAll('section.group')
      .map((group) => [
        group.find('h2').exists() ? group.get('h2').text() : null,
        ...group.findAll('li .name').map((name) => name.text()),
      ])
  const button = (itemId: string, selector: string) =>
    wrapper.get(`[data-sort-id="${itemId}"] ${selector}`).element as HTMLElement
  // Someone else assigns a category to a name.
  const assign = async (name: string, category: 'pantry' | 'bakery' | 'chilled') => {
    fake.events.emit({
      type: 'itemCategoryChanged',
      payload: {
        groupId: 'g1',
        actorId: 'ben',
        suggestion: makeSuggestion({
          id: `s-${name}`,
          name,
          category,
          categoryClock: formatHLC(Date.now(), 0, 'ben'),
        }),
      },
    })
    await flushPromises()
  }
  return { ...fake, wrapper, list, control, shown, button, assign }
}

beforeEach(() => {
  localStorage.clear()
  rememberGrouped('l1', true)
})

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

describe.each([
  ['flat', false],
  ['grouped', true],
])('ListItems: where an item comes from (#527), %s', (_, isGrouped) => {
  it('names the recipe in the row of the item, and nothing without one', async () => {
    rememberGrouped('l1', isGrouped)
    const items = [{ ...item('milk', 'Milch', 'a0'), recipeId: 'r1' }, item('bread', 'Brot', 'a1')]
    const { wrapper, stores } = await setup({ items })
    stores.recipes.recipes.r1 = makeRecipe({ id: 'r1', title: 'Pfannkuchen' })
    await flushPromises()

    expect(wrapper.findAll('section.group h2').length > 0).toBe(isGrouped)
    expect(wrapper.get('[data-sort-id="milk"] .origin').text()).toBe('Pfannkuchen')
    expect(wrapper.find('[data-sort-id="bread"] .origin').exists()).toBe(false)
  })
})

describe('ListItems: a list grouped by category', () => {
  it('shows the groups in shop order with the shared order inside', async () => {
    const { shown } = await setup()

    expect(shown()).toEqual([
      ['Brot & Backwaren', 'Vollkornbrot'],
      ['Kühlregal', 'Milch', 'Eier'],
      ['Vorrat', 'Spaghetti'],
    ])
  })

  it('names the groups in English', async () => {
    const { shown } = await setup({ locale: 'en' })

    expect(shown().map(([heading]) => heading)).toEqual(['Bread & bakery', 'Chilled', 'Pantry'])
  })

  it('gives every open row a grip and the done row none', async () => {
    const { wrapper } = await setup()

    expect(wrapper.findAll('section.group li [data-sort-grip]')).toHaveLength(4)
    expect(wrapper.find('li.row--done [data-sort-grip]').exists()).toBe(false)
  })

  it('keeps the done items as one block under a heading of its own', async () => {
    const { wrapper } = await setup()

    expect(wrapper.findAll('h2').map((heading) => heading.text())).toEqual([
      'Brot & Backwaren',
      'Kühlregal',
      'Vorrat',
      'Erledigt (1)',
    ])
    expect(wrapper.findAll('.done-items .name').map((name) => name.text())).toEqual(['Salz'])
  })

  it('takes a checked item out of its group and puts it back in its old place', async () => {
    const { stores, shown } = await setup()

    await stores.items.setChecked('milk', true)
    await stores.items.setChecked('bread', true)
    await flushPromises()
    expect(shown()).toEqual([
      ['Kühlregal', 'Eier'],
      ['Vorrat', 'Spaghetti'],
    ])

    await stores.items.setChecked('milk', false)
    await stores.items.setChecked('bread', false)
    await flushPromises()
    expect(shown()).toEqual([
      ['Brot & Backwaren', 'Vollkornbrot'],
      ['Kühlregal', 'Milch', 'Eier'],
      ['Vorrat', 'Spaghetti'],
    ])
  })

  it('shows only the done items once everything is checked off', async () => {
    const { wrapper } = await setup({ items: [item('salt', 'Salz', 'a0', true)] })

    expect(wrapper.find('.groups').exists()).toBe(false)
    expect(wrapper.find('ul.open').exists()).toBe(false)
    expect(wrapper.findAll('h2').map((heading) => heading.text())).toEqual(['Erledigt (1)'])
  })

  it.each([
    ['de', 'Alles hier ist „Sonstiges“, darum gibt es keine Überschriften.'],
    ['en', 'Everything here is “Other”, so there are no headings.'],
  ] as const)('%s: says why there are no headings if all is "other"', async (locale, text) => {
    const { wrapper, shown } = await setup({ items: [item('x', 'Xyzzy', 'a0')], locale })

    expect(shown()).toEqual([[null, 'Xyzzy']])
    expect(wrapper.get('.only-other').text()).toBe(text)
  })

  it('keeps the heading of a single group that is not "other"', async () => {
    const { wrapper, shown } = await setup({ items: [item('milk', 'Milch', 'a0')] })

    expect(shown()).toEqual([['Kühlregal', 'Milch']])
    expect(wrapper.find('.only-other').exists()).toBe(false)
  })

  it('gets headings with the first item of another category, keeping the rows', async () => {
    const { wrapper, shown, events, button } = await setup({ items: [item('x', 'Xyzzy', 'a0')] })
    const row = button('x', '.toggle')

    events.emit({
      type: 'itemChanged',
      payload: { groupId: 'g1', actorId: 'ben', item: item('milk', 'Milch', 'a1') },
    })
    await flushPromises()

    expect(shown()).toEqual([
      ['Kühlregal', 'Milch'],
      ['Sonstiges', 'Xyzzy'],
    ])
    expect(wrapper.find('.only-other').exists()).toBe(false)
    expect(button('x', '.toggle')).toBe(row)
  })

  it('stays per list: another list is flat, with grips and no heading', async () => {
    const { wrapper, list } = await setup()
    expect(categoryFromName).toHaveBeenCalled()
    vi.mocked(categoryFromName).mockClear()

    list.value = FLAT
    await flushPromises()

    expect(wrapper.find('section.group').exists()).toBe(false)
    expect(wrapper.findAll('.done-items .name').map((name) => name.text())).toEqual(['Nägel'])
    expect(wrapper.find('h2').exists()).toBe(false)
    expect(wrapper.findAll('ul.open > li [data-sort-grip]')).toHaveLength(1)
    // A flat list does not even ask for the categories.
    expect(categoryFromName).not.toHaveBeenCalled()
  })
})

describe('ListItems: sorting inside a group', () => {
  // Shared order: Milch, Vollkornbrot, Spaghetti, Eier, Butter. "Kühlregal"
  // shows Milch, Eier, Butter.
  const SORTED = [...ITEMS, item('butter', 'Butter', 'a5')]

  async function setupSorting(options: Options = {}) {
    const ctx = await setup({ items: SORTED, ...options })
    const flat = () => ctx.stores.items.openItems('l1').map((i) => i.id)
    const said = () => ctx.wrapper.get('p.sr-only[aria-live]').text()
    const press = async (itemId: string, key: 'ArrowUp' | 'ArrowDown') => {
      const grip = ctx.button(itemId, '[data-sort-grip]')
      grip.focus()
      grip.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }))
      await flushPromises()
    }
    return { ...ctx, flat, said, press }
  }

  it('moves an item past its neighbour in the group with the arrow keys', async () => {
    const { shown, flat, said, press, outbox, button } = await setupSorting()

    await press('butter', 'ArrowUp')

    expect(shown()).toEqual([
      ['Brot & Backwaren', 'Vollkornbrot'],
      ['Kühlregal', 'Milch', 'Butter', 'Eier'],
      ['Vorrat', 'Spaghetti'],
    ])
    // Right after Milch in the list the others see.
    expect(flat()).toEqual(['milk', 'butter', 'bread', 'pasta', 'eggs'])
    expect(outbox.changes()).toMatchObject([{ kind: 'update', itemId: 'butter' }])
    expect(said()).toBe('Butter, Kühlregal, Platz 2 von 3')
    expect(document.activeElement).toBe(button('butter', '[data-sort-grip]'))
  })

  it.each([
    ['de', 'milk', 'ArrowUp', 'Milch, Platz 1 von 3, ganz oben in Kühlregal'],
    ['de', 'butter', 'ArrowDown', 'Butter, Platz 3 von 3, ganz unten in Kühlregal'],
    ['en', 'milk', 'ArrowUp', 'Milch, position 1 of 3, already at the top of Chilled'],
    ['en', 'butter', 'ArrowDown', 'Butter, position 3 of 3, already at the bottom of Chilled'],
    ['de', 'bread', 'ArrowDown', 'Vollkornbrot, Platz 1 von 1, ganz unten in Brot & Backwaren'],
  ] as const)('%s: %s stops at the edge of its group', async (locale, id, key, text) => {
    const { said, press, outbox } = await setupSorting({ locale })

    await press(id, key)

    expect(outbox.changes()).toEqual([])
    expect(said()).toBe(text)
  })

  it('names no group where no heading shows one', async () => {
    const { said, press } = await setupSorting({
      items: [item('x', 'Xyzzy', 'a0'), item('y', 'Plugh', 'a1')],
    })

    await press('x', 'ArrowDown')

    expect(said()).toBe('Xyzzy, Platz 2 von 2')
  })

  describe('by dragging', () => {
    // Rows of 58px, 6px apart, and 44px from one group to the next. jsdom has
    // no layout. Headings are 26px high and end 4px above their first row.
    const TOPS: Record<string, number> = {
      bread: 30,
      milk: 132,
      eggs: 196,
      butter: 260,
      pasta: 362,
    }

    function stubLayout() {
      for (const [name, get] of [
        [
          'offsetTop',
          (el: HTMLElement) => {
            const { sortId } = el.dataset
            if (sortId) return TOPS[sortId] ?? 0
            const first = el.closest('section')?.querySelector<HTMLElement>('[data-sort-id]')
            const rowsTop = TOPS[first?.dataset.sortId ?? ''] ?? 0
            return el.matches('.head') ? rowsTop - 30 : rowsTop
          },
        ],
        ['offsetHeight', (el: HTMLElement) => (el.matches('.head') ? 26 : 58)],
      ] as const) {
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
      const rect = vi
        .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
        .mockReturnValue({ left: 0, top: 0, right: 390, bottom: 420, height: 420 } as DOMRect)
      onTestFinished(() => rect.mockRestore())
    }

    const pointer = (target: Element, type: string, y: number) =>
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

    it('drops an item at the top of its group', async () => {
      const { wrapper, shown, flat, said, button, outbox } = await setupSorting()
      stubLayout()
      const grip = button('butter', '[data-sort-grip]')

      pointer(grip, 'pointerdown', 289)
      pointer(grip, 'pointermove', 150)
      await flushPromises()
      // The gap shows once, in the group of the row.
      const slots = wrapper.findAll('.sort-slot')
      expect(slots).toHaveLength(1)
      expect(slots[0]!.element.closest('section')!.querySelector('h2')!.textContent).toContain(
        'Kühlregal',
      )
      pointer(grip, 'pointerup', 150)
      await new Promise((resolve) => setTimeout(resolve, SORT_DROP_MS + 20))
      await flushPromises()

      expect(shown()[1]).toEqual(['Kühlregal', 'Butter', 'Milch', 'Eier'])
      expect(flat()).toEqual(['butter', 'milk', 'bread', 'pasta', 'eggs'])
      expect(outbox.changes()).toMatchObject([{ kind: 'update', itemId: 'butter' }])
      expect(said()).toBe('Butter, Kühlregal, Platz 1 von 3')
      expect(wrapper.find('.sort-slot').exists()).toBe(false)
    })

    it('keeps the group as it is while someone else sorts in it', async () => {
      const { shown, button, events } = await setupSorting()
      stubLayout()
      const grip = button('butter', '[data-sort-grip]')

      pointer(grip, 'pointerdown', 289)
      pointer(grip, 'pointermove', 280)
      events.emit({
        type: 'itemChanged',
        payload: {
          groupId: 'g1',
          actorId: 'ben',
          item: { ...item('milk', 'Milch', 'a6'), serverSeq: 2 },
        },
      })
      await flushPromises()
      expect(shown()[1]).toEqual(['Kühlregal', 'Milch', 'Eier', 'Butter'])

      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      await flushPromises()
      expect(shown()[1]).toEqual(['Kühlregal', 'Eier', 'Butter', 'Milch'])
    })

    it('scrolls near the quick-add bar at the bottom, not only at the screen edge', async () => {
      const { button } = await setupSorting()
      stubLayout()
      // The list goes on below the bar, which sticks to the bottom.
      const barTop = window.innerHeight - 100
      vi.mocked(HTMLElement.prototype.getBoundingClientRect).mockImplementation(function (
        this: HTMLElement,
      ) {
        const top = this.classList.contains('add-bar') ? barTop : 0
        return { left: 0, top, right: 390, bottom: 3000, height: 3000 - top } as DOMRect
      })
      const scrollBy = vi.fn<(x: number, y: number) => void>()
      vi.stubGlobal('scrollBy', scrollBy)
      const grip = button('milk', '[data-sort-grip]')

      pointer(grip, 'pointerdown', 161)
      pointer(grip, 'pointermove', barTop - 10)

      await vi.waitFor(() => expect(scrollBy).toHaveBeenCalled())
      expect(scrollBy.mock.calls[0]![1]).toBeGreaterThan(0)
    })

    it('stops when someone else assigns the dragged item to another group', async () => {
      const { wrapper, shown, button, assign, outbox } = await setupSorting()
      stubLayout()
      const grip = button('butter', '[data-sort-grip]')

      pointer(grip, 'pointerdown', 289)
      pointer(grip, 'pointermove', 150)
      await flushPromises()
      expect(wrapper.find('.row--lifted').exists()).toBe(true)
      await assign('Butter', 'pantry')

      expect(wrapper.find('.row--lifted').exists()).toBe(false)
      expect(wrapper.find('.sort-slot').exists()).toBe(false)
      expect(shown().at(-1)).toEqual(['Vorrat', 'Spaghetti', 'Butter'])
      expect(outbox.changes()).toEqual([])
    })
  })
})

describe('ListItems: a row changes its group', () => {
  it('when someone else assigns its name, and the focus goes along', async () => {
    const { shown, button, assign } = await setup()
    const focus = vi.spyOn(HTMLElement.prototype, 'focus')
    onTestFinished(() => focus.mockRestore())
    button('eggs', '.edit').focus()

    await assign('Eier', 'pantry')

    expect(shown()).toEqual([
      ['Brot & Backwaren', 'Vollkornbrot'],
      ['Kühlregal', 'Milch'],
      ['Vorrat', 'Spaghetti', 'Eier'],
    ])
    expect(document.activeElement).toBe(button('eggs', '.edit'))
    // The page stays where it is, wherever the row went.
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
  })

  it('when its old group vanishes with it', async () => {
    const { shown, button, assign } = await setup()
    button('bread', '.toggle').focus()

    await assign('Vollkornbrot', 'chilled')

    expect(shown()).toEqual([
      ['Kühlregal', 'Milch', 'Vollkornbrot', 'Eier'],
      ['Vorrat', 'Spaghetti'],
    ])
    expect(document.activeElement).toBe(button('bread', '.toggle'))
  })

  it('when someone else renames it', async () => {
    const { shown, events, button } = await setup()
    button('eggs', '.toggle').focus()

    events.emit({
      type: 'itemChanged',
      payload: {
        groupId: 'g1',
        actorId: 'ben',
        item: { ...item('eggs', 'Brötchen', 'a3'), serverSeq: 2 },
      },
    })
    await flushPromises()

    expect(shown()[0]).toEqual(['Brot & Backwaren', 'Vollkornbrot', 'Brötchen'])
    expect(document.activeElement).toBe(button('eggs', '.toggle'))
  })

  it('when the server answers an own assignment with a later one of someone else', async () => {
    const { stores, outbox, shown, button } = await setup()
    await stores.items.setCategory('g1', 'Eier', 'pantry')
    await flushPromises()
    expect(shown().at(-1)).toEqual(['Vorrat', 'Spaghetti', 'Eier'])
    button('eggs', '.toggle').focus()

    outbox.answer({
      kind: 'setCategory',
      suggestion: makeSuggestion({
        id: 's-eggs',
        name: 'Eier',
        category: 'bakery',
        categoryClock: formatHLC(Date.now() + 1000, 0, 'ben'),
      }),
    })
    await flushPromises()

    expect(shown()[0]).toEqual(['Brot & Backwaren', 'Vollkornbrot', 'Eier'])
    expect(document.activeElement).toBe(button('eggs', '.toggle'))
  })

  it('leaves the focus where it is if it is somewhere else', async () => {
    const { button, assign } = await setup()
    button('milk', '.toggle').focus()

    await assign('Eier', 'pantry')
    expect(document.activeElement).toBe(button('milk', '.toggle'))

    button('milk', '.toggle').blur()
    await assign('Eier', 'bakery')
    expect(document.activeElement).toBe(document.body)
  })

  it('does not follow a row that is checked off, as in the flat list', async () => {
    const { button } = await setup()
    const toggle = button('milk', '.toggle')
    toggle.focus()

    toggle.click()
    await flushPromises()

    expect(document.activeElement).toBe(document.body)
  })

  it('gets the focus back from the card that renamed it into another group', async () => {
    const { stores, control, shown, button } = await setup({ columnMode: true })
    button('eggs', '.open').focus()
    control.startEdit(stores.items.byId('eggs')!)
    button('eggs', '.open').blur()

    // As ItemForm saves: the change shows at once, then the form closes.
    void stores.items.update('eggs', { name: 'Brötchen' })
    await control.close()
    await flushPromises()

    expect(shown()[0]).toEqual(['Brot & Backwaren', 'Vollkornbrot', 'Brötchen'])
    expect(document.activeElement).toBe(button('eggs', '.open'))
  })
})
