import { flushPromises, mount } from '@vue/test-utils'
import { disposePinia } from 'pinia'
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'
import { defineComponent, h, ref } from 'vue'

import { useGroupedList } from '@/composables/useGroupedList'
import { provideItemFormControl } from '@/composables/useItemFormControl'
import { UNREAD_MS } from '@/composables/useUnreadPause'
import { createAppI18n } from '@/i18n'
import { rememberGrouped } from '@/services/groupedLists'
import type { ItemCategory } from '@/services/itemCategory/categories'
import { formatHLC } from '@/services/sync/hlc'
import type { OutboxChange } from '@/services/sync/outbox'
import { useToastsStore } from '@/stores/toasts'
import { makeItem, makeList, makeSuggestion } from '@/test/fixtures'
import { stopReadingClock, tap as tapOn } from '@/test/helpers'
import { createFakeStores } from '@/test/stores'
import type { Item, List } from '@/types/api'

import ListItems from '../ListItems.vue'

// "Zuordnen" at "Sonstiges" (AssignCategoriesDialog), as the grouped list opens
// it, with the real word list and stores. It knows milk, but none of the others.

const item = (id: string, name: string, sortKey: string): Item =>
  makeItem({ id, name, sortKey, checked: false, checkedBy: null })

const MILK = item('milk', 'Milch', 'a0')
const ITEMS = [MILK, item('x', 'Xyzzy', 'a1'), item('p', 'Plugh', 'a2'), item('q', 'Quux', 'a3')]

// A new name takes no answer at first (useUnreadPause).
let clock: ReturnType<typeof stopReadingClock>

async function setup({
  items = ITEMS,
  locale = 'de',
}: { items?: Item[]; locale?: 'de' | 'en' } = {}) {
  const fake = createFakeStores({ userId: 'u1' })
  onTestFinished(() => disposePinia(fake.pinia))
  fake.services.items.list.mockImplementation((listId) =>
    Promise.resolve(listId === 'l1' ? items : []),
  )
  await fake.stores.items.load('l1')
  await fake.stores.items.load('l2')
  const list = ref<List>(makeList({ id: 'l1' }))
  const View = defineComponent({
    setup() {
      provideItemFormControl(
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
    global: {
      plugins: [fake.pinia, createAppI18n([locale], null)],
      stubs: { QuickAddBar: true },
    },
  })
  let mounted = true
  const unmount = () => {
    if (mounted) wrapper.unmount()
    mounted = false
  }
  onTestFinished(unmount)
  await flushPromises()
  const toasts = useToastsStore()

  const assignButton = () => wrapper.find('[data-group-assign]')
  const dialog = () => wrapper.find('dialog')
  const open = async () => {
    const button = assignButton().element as HTMLElement
    button.focus()
    button.click()
    await flushPromises()
  }
  // A click right now. detail: 1 for a tap, counted up by a mouse, 0 for a key.
  const tap = (label: string, detail = 1) =>
    tapOn(
      dialog()
        .findAll('.choice')
        .find((choice) => choice.text() === label)!.element,
      detail,
    )
  // An answer to a name that has been read.
  const choose = async (label: string, detail?: number) => {
    clock.pass()
    await tap(label, detail)
  }
  // What the sheet asks right now.
  const asked = () =>
    dialog().exists()
      ? [
          dialog().get('h3').text(),
          ...dialog()
            .findAll('.current .hint')
            .map((hint) => hint.text()),
        ]
      : null
  const headings = () => wrapper.findAll('section.group h2').map((heading) => heading.text())
  const chosen = () =>
    fake.outbox
      .changes()
      .filter((c): c is Extract<OutboxChange, { kind: 'setCategory' }> => c.kind === 'setCategory')
      .map(({ request }) => [request.name, request.category])
  const messages = () => toasts.toasts.map((toast) => toast.text)
  const undo = async () => {
    toasts.runAction(toasts.toasts.at(-1)!.id)
    await flushPromises()
  }
  // Someone else assigns a name.
  const benAssigns = async (name: string, category: ItemCategory, aheadMs = 0) => {
    fake.events.emit({
      type: 'itemCategoryChanged',
      payload: {
        groupId: 'g1',
        actorId: 'ben',
        suggestion: makeSuggestion({
          id: `s-${name}`,
          name,
          category,
          categoryClock: formatHLC(Date.now() + aheadMs, 0, 'ben'),
        }),
      },
    })
    await flushPromises()
  }
  // Someone else adds an item or changes one.
  const benSaves = async (changed: Item) => {
    fake.events.emit({
      type: 'itemChanged',
      payload: { groupId: 'g1', actorId: 'ben', item: { ...changed, serverSeq: 9 } },
    })
    await flushPromises()
  }
  return {
    ...fake,
    wrapper,
    unmount,
    list,
    toasts,
    assignButton,
    dialog,
    open,
    tap,
    choose,
    asked,
    headings,
    chosen,
    messages,
    undo,
    benAssigns,
    benSaves,
  }
}

const focused = () => document.activeElement?.textContent?.trim()

beforeEach(() => {
  localStorage.clear()
  rememberGrouped('l1', true)
  clock = stopReadingClock()
})

afterEach(() => {
  vi.restoreAllMocks()
  localStorage.clear()
})

describe('the button "Zuordnen"', () => {
  it('stands only at "other", and not once every name is known', async () => {
    const { wrapper, assignButton, benAssigns } = await setup()

    expect(wrapper.findAll('[data-group-assign]')).toHaveLength(1)
    expect(assignButton().element.closest('section')!.querySelector('h2')!.textContent).toContain(
      'Sonstiges',
    )
    // The heading itself keeps its plain name.
    expect(wrapper.findAll('section.group h2').at(-1)!.text()).toBe('Sonstiges')

    await benAssigns('Xyzzy', 'other')
    await benAssigns('Plugh', 'other')
    expect(assignButton().exists()).toBe(true)
    await benAssigns('Quux', 'other')
    expect(assignButton().exists()).toBe(false)
  })

  it('stands next to the sentence when there are no headings', async () => {
    const { wrapper, assignButton, headings } = await setup({ items: ITEMS.slice(1) })

    expect(headings()).toEqual([])
    expect(assignButton().element.parentElement!.textContent).toContain('Alles hier ist')
    expect(wrapper.findAll('[data-group-assign]')).toHaveLength(1)
  })

  it('is not in a flat list', async () => {
    rememberGrouped('l1', false)
    const { assignButton, dialog } = await setup()

    expect(assignButton().exists()).toBe(false)
    expect(dialog().exists()).toBe(false)
  })

  it.each([
    ['the heading', ITEMS, 'Sonstiges'],
    [
      'the sentence',
      ITEMS.slice(1),
      'Alles hier ist „Sonstiges“, darum gibt es keine Überschriften.',
    ],
  ])('hands the focus to %s when someone else assigns the last name', async (_, items, target) => {
    const { assignButton, benAssigns } = await setup({ items })
    ;(assignButton().element as HTMLElement).focus()

    await benAssigns('Xyzzy', 'other')
    await benAssigns('Plugh', 'other')
    expect(document.activeElement).toBe(assignButton().element)
    await benAssigns('Quux', 'other')

    expect(focused()).toBe(target)
  })
})

describe('the sheet "Zuordnen"', () => {
  it('goes through the unknown names, saves each and shows one message', async () => {
    const { open, asked, choose, chosen, headings, messages, dialog, toasts } = await setup()

    await open()
    expect(dialog().get('h2').text()).toBe('Wohin gehört das?')
    expect(asked()).toEqual(['Xyzzy', '1 von 3'])

    await choose('Vorrat')
    expect(asked()).toEqual(['Plugh', '2 von 3'])
    expect(chosen()).toEqual([['Xyzzy', 'pantry']])
    expect(messages()).toEqual([])

    await choose('Bleibt in Sonstiges')
    await choose('Drogerie')
    expect(dialog().exists()).toBe(false)
    expect(chosen()).toEqual([
      ['Xyzzy', 'pantry'],
      ['Plugh', 'other'],
      ['Quux', 'drugstore'],
    ])
    expect(headings()).toEqual(['Kühlregal', 'Vorrat', 'Drogerie', 'Sonstiges'])
    expect(toasts.toasts).toMatchObject([
      {
        text: '2 Artikel zugeordnet',
        detail: 'Für alle im Haushalt, auch beim nächsten Einkauf',
        actionLabel: 'Rückgängig',
      },
    ])
  })

  it('speaks English', async () => {
    const { open, asked, choose, messages } = await setup({
      items: ITEMS.slice(0, 3),
      locale: 'en',
    })

    await open()
    expect(asked()).toEqual(['Xyzzy', '1 of 2'])
    await choose('Stays in Other')
    await choose('Pantry')
    expect(messages()).toEqual(['1 item assigned'])
  })

  it('offers ten categories and "stays", labelled by the name', async () => {
    const { open, dialog } = await setup()
    await open()

    const choices = dialog().findAll('[role="group"] button')
    expect(choices).toHaveLength(11)
    expect(choices.map((choice) => choice.text())).not.toContain('Sonstiges')
    // Nothing is chosen yet, so no button claims to be "not pressed".
    expect(choices.some((choice) => 'aria-pressed' in choice.attributes())).toBe(false)
    const labelledBy = dialog().get('[role="group"]').attributes('aria-labelledby')!
    expect(document.getElementById(labelledBy)!.textContent!.trim()).toBe('Xyzzy')
  })

  it('has no "1 von 1" for a single name', async () => {
    const { open, asked } = await setup({ items: ITEMS.slice(0, 2) })
    await open()
    expect(asked()).toEqual(['Xyzzy'])
  })

  it('asks for a name that is on the list twice only once, and moves both', async () => {
    const { wrapper, open, asked, choose, chosen, messages } = await setup({
      items: [MILK, item('x', 'Xyzzy', 'a1'), item('x2', ' xyzzy', 'a2'), item('p', 'Plugh', 'a3')],
    })

    await open()
    expect(asked()).toEqual(['Xyzzy', '1 von 2'])
    await choose('Vorrat')
    expect(asked()).toEqual(['Plugh', '2 von 2'])
    await choose('Bleibt in Sonstiges')

    expect(chosen()).toHaveLength(2)
    expect(wrapper.findAll('section.group')[1]!.findAll('li')).toHaveLength(2)
    expect(messages()).toEqual(['1 Artikel zugeordnet'])
  })

  it('says nothing if everything stays in "other"', async () => {
    const { open, choose, messages, chosen } = await setup({ items: ITEMS.slice(0, 2) })
    await open()
    await choose('Bleibt in Sonstiges')
    expect(chosen()).toEqual([['Xyzzy', 'other']])
    expect(messages()).toEqual([])
  })

  it('takes no answer from a double tap, on "Zuordnen" or on an answer', async () => {
    const { open, tap, asked, chosen } = await setup()

    await open()
    await tap('Vorrat')
    expect(asked()).toEqual(['Xyzzy', '1 von 3'])
    clock.pass()
    await tap('Vorrat')
    expect(asked()).toEqual(['Plugh', '2 von 3'])

    await tap('Vorrat')
    await tap('Bleibt in Sonstiges')
    expect(asked()).toEqual(['Plugh', '2 von 3'])
    expect(chosen()).toEqual([['Xyzzy', 'pantry']])
  })

  it('counts an answer again after a moment, also if some came too early', async () => {
    const { open, tap, asked } = await setup()
    await open()

    clock.pass(UNREAD_MS - 1)
    await tap('Vorrat')
    expect(asked()).toEqual(['Xyzzy', '1 von 3'])
    clock.pass(1)
    await tap('Vorrat')
    expect(asked()).toEqual(['Plugh', '2 von 3'])
  })

  // Whoever clicks quickly with the mouse gets 2, 3 …; Enter and Space give 0.
  it.each([0, 1, 2, 3])('counts an answer with detail %i', async (detail) => {
    const { open, choose, asked } = await setup()
    await open()
    await choose('Bleibt in Sonstiges', detail)
    expect(asked()).toEqual(['Plugh', '2 von 3'])
  })

  // Only the browser moves the focus on showModal(); there it goes to the
  // first [autofocus].
  it('gives the first focus to the name, not to the ×', async () => {
    const { open, dialog } = await setup()
    await open()
    const marked = dialog().findAll('[autofocus]')
    expect(marked.map((element) => element.text())).toEqual(['Xyzzy'])
  })

  it('describes the name by its place', async () => {
    const { open, choose, dialog } = await setup()
    const description = () => {
      const id = dialog().get('h3').attributes('aria-describedby')
      return id && document.getElementById(id)!.textContent!.trim()
    }
    await open()
    expect(description()).toBe('1 von 3')
    await choose('Vorrat')
    expect(description()).toBe('2 von 3')
  })

  it('moves the focus to each new name', async () => {
    const { open, choose } = await setup()
    await open()
    // The clicks here leave the focus where it is, as in Safari. A screen
    // reader only speaks if the focus really moves.
    const moves: string[] = []
    const onFocus = () => moves.push(focused() ?? '')
    document.addEventListener('focusin', onFocus)
    onTestFinished(() => document.removeEventListener('focusin', onFocus))

    await choose('Vorrat')
    await choose('Vorrat')
    expect(moves).toEqual(['Plugh', 'Quux'])
  })
})

describe('the sheet "Zuordnen" while others change the list', () => {
  it('keeps the shown name and skips the later ones that need no answer', async () => {
    const { stores, open, asked, choose, benAssigns, chosen } = await setup({
      items: [...ITEMS, item('f', 'Frobnitz', 'a4')],
    })
    await open()

    await benAssigns('Plugh', 'snacks')
    await stores.items.setChecked('q', true)
    await flushPromises()
    expect(asked()).toEqual(['Xyzzy', '1 von 4'])

    await choose('Vorrat')
    expect(asked()).toEqual(['Frobnitz', '4 von 4'])
    expect(chosen()).toEqual([['Xyzzy', 'pantry']])
  })

  it('keeps the shown name when its item is gone, and still saves the answer', async () => {
    const { open, asked, choose, benSaves, chosen } = await setup()
    await open()

    await benSaves({ ...ITEMS[1]!, name: 'Vollkornbrot' })
    expect(asked()).toEqual(['Xyzzy', '1 von 3'])

    await choose('Vorrat')
    expect(chosen()).toEqual([['Xyzzy', 'pantry']])
  })

  it('still asks for a name that someone writes in another way', async () => {
    const { open, asked, choose, benSaves } = await setup()
    await open()

    await benSaves({ ...ITEMS[2]!, name: ' plugh' })
    await choose('Vorrat')
    expect(asked()).toEqual(['Plugh', '2 von 3'])
  })

  it('leaves what someone else assigned to the shown name if it only "stays"', async () => {
    const { open, choose, benAssigns, chosen, asked } = await setup()
    await open()

    await benAssigns('Xyzzy', 'snacks')
    await choose('Bleibt in Sonstiges')

    expect(chosen()).toEqual([])
    expect(asked()).toEqual(['Plugh', '2 von 3'])
  })

  it('lets an own choice win, and "undo" goes back to the one of the other person', async () => {
    const { open, choose, benAssigns, chosen, undo, messages } = await setup({
      items: ITEMS.slice(0, 2),
    })
    await open()

    await benAssigns('Xyzzy', 'snacks')
    await choose('Vorrat')
    expect(messages()).toEqual(['1 Artikel zugeordnet'])
    await undo()

    expect(chosen()).toEqual([
      ['Xyzzy', 'pantry'],
      ['Xyzzy', 'snacks'],
    ])
  })

  it('gives the focus after "undo" to "Zuordnen", which asks for the names again', async () => {
    const { open, choose, toasts, undo, assignButton } = await setup({ items: ITEMS.slice(0, 2) })
    await open()
    await choose('Vorrat')
    expect(assignButton().exists()).toBe(false)
    const focusAfter = toasts.toasts.at(-1)!.focusAfterAction!

    await undo()

    expect(assignButton().exists()).toBe(true)
    expect(focusAfter()).toBe(assignButton().element)
  })

  it('does not ask for a new item, but the button stays for it', async () => {
    const { open, asked, choose, benSaves, assignButton, dialog } = await setup({
      items: ITEMS.slice(0, 2),
    })
    await open()

    await benSaves(item('n', 'Frobnitz', 'a9'))
    expect(asked()).toEqual(['Xyzzy'])
    await choose('Vorrat')

    expect(dialog().exists()).toBe(false)
    expect(document.activeElement).toBe(assignButton().element)
    await open()
    expect(asked()).toEqual(['Frobnitz'])
  })
})

describe('closing the sheet "Zuordnen"', () => {
  it('halfway keeps the answers, shows the message and returns to the button', async () => {
    const { open, choose, dialog, chosen, messages, assignButton } = await setup()
    await open()
    await choose('Vorrat')

    await dialog().get('.close').trigger('click')
    await flushPromises()

    expect(dialog().exists()).toBe(false)
    expect(chosen()).toEqual([['Xyzzy', 'pantry']])
    expect(messages()).toEqual(['1 Artikel zugeordnet'])
    expect(document.activeElement).toBe(assignButton().element)
  })

  it('without an answer changes nothing and says nothing', async () => {
    const { open, dialog, chosen, messages, assignButton } = await setup()
    await open()

    await dialog().get('.close').trigger('click')
    await flushPromises()

    expect(chosen()).toEqual([])
    expect(messages()).toEqual([])
    expect(document.activeElement).toBe(assignButton().element)
  })

  it.each([
    ['"other" while it is there', ITEMS.slice(0, 2), 'Bleibt in Sonstiges', 'Sonstiges'],
    ['the last group once "other" is empty', ITEMS.slice(0, 2), 'Vorrat', 'Vorrat'],
    [
      'the sentence if there are no headings',
      ITEMS.slice(1, 2),
      'Bleibt in Sonstiges',
      'Alles hier ist „Sonstiges“, darum gibt es keine Überschriften.',
    ],
  ])('gives the focus to %s', async (_, items, answer, target) => {
    const { open, choose, assignButton } = await setup({ items })
    await open()
    await choose(answer)

    expect(assignButton().exists()).toBe(false)
    expect(focused()).toBe(target)
  })

  it('with the page still offers "undo"', async () => {
    const { open, choose, unmount, messages, undo, chosen } = await setup()
    await open()
    await choose('Vorrat')

    unmount()
    await flushPromises()
    expect(messages()).toEqual(['1 Artikel zugeordnet'])

    await undo()
    expect(chosen().at(-1)).toEqual(['Xyzzy', null])
  })

  it('when another list opens, and stays closed on the way back', async () => {
    const { list, open, dialog } = await setup()
    await open()

    list.value = makeList({ id: 'l2', name: 'Baumarkt' })
    await flushPromises()
    expect(dialog().exists()).toBe(false)

    list.value = makeList({ id: 'l1' })
    await flushPromises()
    expect(dialog().exists()).toBe(false)
  })
})

describe('"undo" of several names', () => {
  it('takes all of them back, also "stays in other"', async () => {
    const { open, choose, undo, chosen, headings, assignButton } = await setup()
    await open()
    await choose('Vorrat')
    await choose('Bleibt in Sonstiges')
    await choose('Drogerie')

    await undo()

    expect(chosen().slice(3)).toEqual([
      ['Xyzzy', null],
      ['Plugh', null],
      ['Quux', null],
    ])
    expect(headings()).toEqual(['Kühlregal', 'Sonstiges'])
    expect(assignButton().exists()).toBe(true)
  })

  it('leaves the names someone else has assigned since', async () => {
    const { open, choose, undo, chosen, benAssigns } = await setup()
    await open()
    await choose('Vorrat')
    await choose('Vorrat')
    await choose('Vorrat')

    // Ben is later than the own answer, which still waits for the server.
    await benAssigns('Plugh', 'snacks', 60_000)
    await undo()

    expect(chosen().slice(3)).toEqual([
      ['Xyzzy', null],
      ['Quux', null],
    ])
  })

  it('leaves a name this tab has assigned again since', async () => {
    const { stores, open, choose, undo, chosen, messages } = await setup({
      items: ITEMS.slice(0, 2),
    })
    await open()
    await choose('Vorrat')
    await stores.items.setCategory('g1', 'Xyzzy', 'snacks')

    expect(messages()).toHaveLength(1)
    await undo()

    expect(chosen()).toEqual([
      ['Xyzzy', 'pantry'],
      ['Xyzzy', 'snacks'],
    ])
  })
})
