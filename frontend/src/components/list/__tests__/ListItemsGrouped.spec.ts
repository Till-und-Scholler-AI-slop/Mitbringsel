import { flushPromises, mount } from '@vue/test-utils'
import { disposePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'

import { provideItemFormControl } from '@/composables/useItemFormControl'
import { createAppI18n } from '@/i18n'
import { rememberGrouped } from '@/services/groupedLists'
import { categoryFromName } from '@/services/itemCategory/match'
import { formatHLC } from '@/services/sync/hlc'
import { makeItem, makeList, makeSuggestion } from '@/test/fixtures'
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
      return () => h(ListItems, { list: list.value, members: [] })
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
    wrapper.get(`[data-item-id="${itemId}"] ${selector}`).element as HTMLElement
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

  it('has no grips: sorting is off', async () => {
    const { wrapper } = await setup()

    expect(wrapper.find('[data-sort-grip]').exists()).toBe(false)
    expect(wrapper.find('[data-sort-id]').exists()).toBe(false)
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
