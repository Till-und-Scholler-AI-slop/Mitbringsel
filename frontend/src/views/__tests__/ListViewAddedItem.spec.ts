import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h, nextTick } from 'vue'
import { RouterView } from 'vue-router'

import AppToasts from '@/components/layout/AppToasts.vue'
import { provideAppFrameLayout } from '@/composables/useAppFrameLayout'
import type { Need } from '@/services/recipeMerge'
import { AFTER_DIALOG_MS, SHOWN_ROW_MS } from '@/composables/useAddedItem'
import { createAppI18n } from '@/i18n'
import { rememberGrouped } from '@/services/groupedLists'
import { ApiError } from '@/services/api/client'
import { MAX_TOASTS, TOAST_DURATION_MS, useToastsStore } from '@/stores/toasts'
import { makeGroup, makeItem, makeList, makeMember } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Item } from '@/types/api'

import ListView from '../ListView.vue'

// The message about a new item out of sight (#139), through the whole list
// view: the real quick-add bar, item form, rows and toasts. jsdom has no
// layout, so `places` says where rows and the quick-add bar are.

const SCREEN = 800
const ROW = 60
const ABOVE = -200
const IN_SIGHT = 300

let fake: FakeStoresContext
/** Top edge per item name, or "bar". Everything else is in sight. */
let places: Record<string, number>
const scrollIntoView = vi.fn<(this: HTMLElement, options?: ScrollIntoViewOptions) => void>()

const item = (id: string, name: string, listId = 'l1'): Item =>
  makeItem({ id, name, listId, sortKey: `a${id}` })

function rectOf(element: Element): DOMRect {
  if (element.matches('.add-bar')) return new DOMRect(0, places.bar ?? -500, 390, 88)
  if (element.matches('.groups, ul.open')) return new DOMRect(0, -400, 390, 2000)
  const name = element.matches('li.row') && element.querySelector('.name')?.textContent
  return new DOMRect(0, (name && places[name]) || IN_SIGHT, 390, places.rowHeight ?? ROW)
}

// autoOutbox: the server answers at once; without, everything stays unsent.
function createServer(autoOutbox: boolean) {
  fake = createFakeStores({ userId: 'u1', autoOutbox })
  fake.services.groups.list.mockResolvedValue([
    makeGroup({ members: [makeMember({ userId: 'u1' })] }),
  ])
  fake.services.lists.list.mockResolvedValue([
    makeList({ id: 'l1', name: 'Supermarkt' }),
    makeList({ id: 'l2', name: 'Baumarkt' }),
  ])
  fake.services.items.list.mockImplementation((listId) =>
    Promise.resolve(
      listId === 'l1' ? [item('1', 'Milch'), item('2', 'Nudeln')] : [item('3', 'Schrauben', 'l2')],
    ),
  )
  fake.services.items.create.mockImplementation(async (listId, request) =>
    makeItem({
      id: request.id,
      name: request.name,
      listId,
      sortKey: request.sortKey ?? 'b0',
      serverSeq: 50,
    }),
  )
  fake.services.suggestions.list.mockResolvedValue([])
}

beforeEach(() => {
  localStorage.clear()
  rememberGrouped('l1', true)
  places = {}
  vi.useFakeTimers()
  vi.stubGlobal('innerHeight', SCREEN)
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return rectOf(this)
  })
  scrollIntoView.mockClear()
  HTMLElement.prototype.scrollIntoView = scrollIntoView as HTMLElement['scrollIntoView']
  createServer(true)
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView
  localStorage.clear()
})

async function setup({ wide = false, reducedMotion = false, locale = 'de' as 'de' | 'en' } = {}) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('reduced-motion') ? reducedMotion : wide,
    addEventListener() {},
    removeEventListener() {},
  }))
  const router = createTestRouter([
    { path: '/', name: 'home', component: { template: '<p />' } },
    { path: '/groups/:groupId', name: 'group', component: ListView, props: true },
    { path: '/settings', name: 'group-settings', component: { template: '<p />' } },
    { path: '/groups/:groupId/lists/:listId', name: 'list', component: ListView, props: true },
  ])
  await router.push('/groups/g1/lists/l1')
  const wrapper = mount(
    {
      setup() {
        provideAppFrameLayout()
        return () => h('div', [h(RouterView), h(AppToasts)])
      },
    },
    {
      global: { plugins: [createAppI18n([locale], null), router] },
      attachTo: document.body,
    },
  )
  await flushPromises()

  const input = () => wrapper.get<HTMLInputElement>('.add-bar input')
  // Until the row was looked at, two frames later.
  const settle = async () => {
    await flushPromises()
    await vi.advanceTimersByTimeAsync(50)
  }
  const add = async (name: string) => {
    input().element.focus()
    await input().setValue(name)
    await wrapper.get('form.add-bar').trigger('submit')
  }
  const messages = () => wrapper.findAll('.toasts .hint').map((m) => m.text())
  const press = async () => {
    await wrapper.get('.toasts .hint').trigger('click')
    await nextTick()
  }
  const idOf = (name: string) => fake.stores.items.itemsOf('l1').find((i) => i.name === name)!.id
  const row = (name: string) => wrapper.get(`[data-item-id="${idOf(name)}"]`)
  const itemForm = () => wrapper.findAll('form').find((form) => form.find('.name-field').exists())!
  return { wrapper, itemForm, router, input, settle, add, messages, press, idOf, row }
}

describe('a new item out of sight in the grouped view', () => {
  it.each([
    ['de', 'Butter, Kühlregal, Zeigen'],
    ['en', 'Butter, Chilled, Show'],
  ] as const)('%s: says where it went, the focus stays in the input', async (locale, text) => {
    places.Butter = ABOVE
    const { input, settle, add, messages } = await setup({ locale })

    await add('Butter')
    await settle()

    expect(messages()).toEqual([text])
    expect(document.activeElement).toBe(input().element)
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it('"Zeigen" scrolls to the row, focuses it and tints it for a moment', async () => {
    places.Butter = ABOVE
    const { settle, add, messages, press, row } = await setup()
    await add('Butter')
    await settle()

    await press()

    expect(messages()).toEqual([])
    expect(scrollIntoView).toHaveBeenCalledExactlyOnceWith({ block: 'center', behavior: 'smooth' })
    expect(scrollIntoView.mock.contexts[0]).toBe(row('Butter').element)
    expect(document.activeElement).toBe(row('Butter').get('.toggle').element)
    expect(row('Butter').classes()).toContain('row--shown')

    await vi.advanceTimersByTimeAsync(SHOWN_ROW_MS)
    expect(row('Butter').classes()).not.toContain('row--shown')
  })

  it('tints the second row for the full time, too', async () => {
    places = { Butter: ABOVE, Bier: ABOVE }
    const { settle, add, press, row } = await setup()
    await add('Butter')
    await settle()
    await press()

    await vi.advanceTimersByTimeAsync(SHOWN_ROW_MS / 2)
    await add('Bier')
    await settle()
    await press()
    expect(row('Butter').classes()).not.toContain('row--shown')

    // By now the time of the first row is over.
    await vi.advanceTimersByTimeAsync(SHOWN_ROW_MS - 1)
    expect(row('Bier').classes()).toContain('row--shown')
    await vi.advanceTimersByTimeAsync(1)
    expect(row('Bier').classes()).not.toContain('row--shown')
  })

  it('does not check the item off if Enter is held on "Zeigen"', async () => {
    places.Butter = ABOVE
    const { settle, add, press, row } = await setup()
    await add('Butter')
    await settle()
    await press()

    // The browser presses a button on keydown, unless that is prevented.
    const keydown = (repeat: boolean) => {
      const event = new KeyboardEvent('keydown', {
        key: 'Enter',
        repeat,
        bubbles: true,
        cancelable: true,
      })
      row('Butter').get('.toggle').element.dispatchEvent(event)
      return event.defaultPrevented
    }
    expect(keydown(true)).toBe(true)
    expect(keydown(false)).toBe(false)
  })

  it('jumps there with reduced motion', async () => {
    places.Butter = ABOVE
    const { settle, add, press } = await setup({ reducedMotion: true })
    await add('Butter')
    await settle()
    await press()

    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'center', behavior: 'auto' })
  })

  it('goes away by itself', async () => {
    places.Butter = ABOVE
    const { settle, add, messages } = await setup()
    await add('Butter')
    await settle()

    await vi.advanceTimersByTimeAsync(TOAST_DURATION_MS)

    expect(messages()).toEqual([])
  })

  it.each([
    ['in the middle', {}, false],
    ['at the top edge', { Butter: 0.5 }, false],
    ['cut at the top', { Butter: -20 }, true],
    ['at the bottom edge', { Butter: SCREEN - ROW }, false],
    ['cut at the bottom', { Butter: SCREEN - ROW + 20 }, true],
    ['right above the bar', { Butter: 700 - ROW, bar: 700 }, false],
    ['behind the bar', { Butter: 690, bar: 700 }, true],
    ['higher than the screen and filling it', { Butter: -10, rowHeight: SCREEN + 100 }, false],
  ])('%s', async (_, at, shown) => {
    places = at as Record<string, number>
    const { settle, add, messages } = await setup()
    await add('Butter')
    await settle()

    expect(messages()).toHaveLength(shown ? 1 : 0)
  })

  it('counts a row behind the phone keyboard as out of sight', async () => {
    // iOS: the page keeps its height, only the visual viewport shrinks.
    const viewport = Object.assign(new EventTarget(), {
      height: 400,
      width: 390,
      offsetTop: 0,
      offsetLeft: 0,
      scale: 1,
    })
    vi.stubGlobal('visualViewport', viewport)
    places.Butter = 450
    const { wrapper, settle, add, messages } = await setup()
    await add('Butter')
    await settle()

    expect(messages()).toHaveLength(1)
    expect(wrapper.find('.hint .action path[d="m19 12-7 7-7-7"]').exists()).toBe(true)
  })

  it('points up or down', async () => {
    places = { Butter: ABOVE, Bier: 2000 }
    const { wrapper, settle, add } = await setup()
    await add('Butter')
    await settle()
    expect(wrapper.find('.hint .action path[d="m5 12 7-7 7 7"]').exists()).toBe(true)

    await add('Bier')
    await settle()
    expect(wrapper.find('.hint .action path[d="m19 12-7 7-7-7"]').exists()).toBe(true)
  })

  it('names no category while there are no headings', async () => {
    fake.services.items.list.mockResolvedValue([item('1', 'Xyzzy')])
    places.Plugh = 2000
    const { settle, add, messages } = await setup()
    await add('Plugh')
    await settle()

    expect(messages()).toEqual(['Plugh, Zeigen'])
  })
})

describe('several items', () => {
  it('has one message, about the last of three added quickly', async () => {
    places = { Butter: ABOVE, Joghurt: ABOVE, Brot: ABOVE }
    const { settle, add, messages } = await setup()

    await add('Butter')
    await add('Joghurt')
    await add('Brot')
    await settle()
    expect(messages()).toEqual(['Brot, Brot & Backwaren, Zeigen'])

    await add('Butter')
    await settle()
    expect(messages()).toEqual(['Butter, Kühlregal, Zeigen'])
  })

  it('drops the message about the one before if the next is in sight', async () => {
    places.Butter = ABOVE
    const { settle, add, messages } = await setup()
    await add('Butter')
    await settle()

    await add('Joghurt')
    await settle()

    expect(messages()).toEqual([])
  })

  it('drops the message once the next item is being typed', async () => {
    places.Butter = ABOVE
    const { input, settle, add, messages } = await setup()
    await add('Butter')
    await settle()

    await input().setValue('J')

    expect(messages()).toEqual([])
  })

  it('never pushes out an "Undo"', async () => {
    places.Butter = ABOVE
    const { settle, add, messages } = await setup()
    const toasts = useToastsStore()
    const ended = vi.fn()
    const undo = () =>
      toasts.show({ kind: 'success', text: 'Weg', actionLabel: 'Rückgängig', onEnd: ended })
    for (let i = 1; i < MAX_TOASTS; i++) undo()

    await add('Butter')
    await settle()
    expect(messages()).toHaveLength(1)

    // The next one takes the place of the message.
    undo()
    await nextTick()
    expect(messages()).toEqual([])
    expect(toasts.toasts).toHaveLength(MAX_TOASTS)

    // And a full stack does not take another message.
    await add('Butter')
    await settle()
    expect(messages()).toEqual([])
    expect(ended).not.toHaveBeenCalled()
  })
})

describe('the item meanwhile', () => {
  async function withMessage() {
    places.Butter = ABOVE
    const view = await setup()
    await view.add('Butter')
    await view.settle()
    expect(view.messages()).toHaveLength(1)
    return view
  }

  // Someone else changes it.
  async function change(id: string, over: Partial<Item>) {
    fake.events.emit({
      type: 'itemChanged',
      payload: {
        groupId: 'g1',
        actorId: 'ben',
        item: { ...fake.stores.items.byId(id)!, ...over, serverSeq: 99 },
      },
    })
    await flushPromises()
  }

  it('is gone: so is the message', async () => {
    const { idOf, messages } = await withMessage()
    fake.events.emit({
      type: 'itemDeleted',
      payload: {
        groupId: 'g1',
        actorId: 'ben',
        listId: 'l1',
        itemId: idOf('Butter'),
        serverSeq: 99,
      },
    })
    await flushPromises()

    expect(messages()).toEqual([])
    expect(scrollIntoView).not.toHaveBeenCalled()
  })

  it.each([
    ['checked off', { checked: true, checkedBy: 'ben' }],
    ['moved to another list', { listId: 'l2' }],
  ])('is %s: the message goes', async (_, over) => {
    const { idOf, messages } = await withMessage()
    await change(idOf('Butter'), over)

    expect(messages()).toEqual([])
  })

  it('has another name and group: the message says so and "Zeigen" finds it', async () => {
    places['Brötchen'] = 2000
    const { idOf, messages, press, row, settle } = await withMessage()
    await change(idOf('Butter'), { name: 'Brötchen' })
    await settle()
    expect(messages()).toEqual(['Brötchen, Brot & Backwaren, Zeigen'])

    await press()

    expect(row('Brötchen').element.closest('section')!.querySelector('h2')!.textContent).toBe(
      'Brot & Backwaren',
    )
    expect(document.activeElement).toBe(row('Brötchen').get('.toggle').element)
  })

  it('comes into sight with its new group: the message goes', async () => {
    const { idOf, messages, settle } = await withMessage()
    await change(idOf('Butter'), { name: 'Brötchen' })
    await settle()

    expect(messages()).toEqual([])
  })

  it('is on a list that is no longer open: the message goes', async () => {
    const { router, messages } = await withMessage()
    await router.push('/groups/g1/lists/l2')
    await flushPromises()

    expect(messages()).toEqual([])
  })

  it('is on a page that was left: the message goes', async () => {
    const { router, messages } = await withMessage()
    await router.push('/')
    await flushPromises()

    expect(messages()).toEqual([])
  })

  it('was added right before the list switched: no message', async () => {
    places.Butter = ABOVE
    const { router, add, settle, messages } = await setup()
    await add('Butter')
    await router.push('/groups/g1/lists/l2')
    await settle()

    expect(messages()).toEqual([])
  })

  it('was refused by the server: the message goes', async () => {
    createServer(false)
    const { messages } = await withMessage()

    fake.outbox.reject(new ApiError('ITEM_NAME_INVALID'))
    await flushPromises()

    expect(messages()).toEqual([])
  })
})

describe('the item form', () => {
  it('dialog: waits until the sheet and the keyboard are gone', async () => {
    places.Butter = ABOVE
    const { wrapper, itemForm, settle, messages } = await setup()
    await wrapper.get('.add-bar .details').trigger('click')
    const form = itemForm()
    await form.get('input').setValue('Butter')
    await form.trigger('submit')
    await settle()
    expect(messages()).toEqual([])

    await vi.advanceTimersByTimeAsync(AFTER_DIALOG_MS)

    expect(messages()).toEqual(['Butter, Kühlregal, Zeigen'])
  })

  // Behind a modal dialog "Zeigen" could scroll, but not focus the row.
  it.each([
    ['the button beside the input', '.add-bar .details'],
    ['"…" of another item', '[data-item-id="1"] .edit'],
  ])('dialog: opening it with %s closes the message', async (_, button) => {
    places.Butter = ABOVE
    const { wrapper, settle, add, messages } = await setup()
    await add('Butter')
    await settle()
    expect(messages()).toHaveLength(1)

    await wrapper.get(button).trigger('click')

    expect(wrapper.find('dialog[open]').exists()).toBe(true)
    expect(messages()).toEqual([])
  })

  it('dialog: opened again right away, the message still waiting does not come', async () => {
    places.Butter = ABOVE
    const { wrapper, itemForm, settle, messages } = await setup()
    await wrapper.get('.add-bar .details').trigger('click')
    await itemForm().get('input').setValue('Butter')
    await itemForm().trigger('submit')
    await settle()
    expect(wrapper.find('dialog[open]').exists()).toBe(false)

    await wrapper.get('.add-bar .details').trigger('click')
    await vi.advanceTimersByTimeAsync(AFTER_DIALOG_MS)
    await settle()

    expect(wrapper.find('dialog[open]').exists()).toBe(true)
    expect(messages()).toEqual([])
  })

  it('card: stays for the next item with the focus in its name', async () => {
    places.Butter = ABOVE
    const { wrapper, itemForm, settle, messages, press, row } = await setup({ wide: true })
    await wrapper.get('.add-bar .details').trigger('click')
    const form = itemForm()
    await form.get('input').setValue('Butter')
    await form.trigger('submit')
    await settle()

    expect(messages()).toEqual(['Butter, Kühlregal, Zeigen'])
    expect(document.activeElement).toBe(form.get('input').element)

    // On a large screen the button with all the details opens the form.
    await press()
    expect(document.activeElement).toBe(row('Butter').get('.open').element)
  })
})

describe('"Zuordnen"', () => {
  // The sheet is a modal dialog, too, and its answers may move the new item.
  it('closes the message', async () => {
    places.Dübel = ABOVE
    const { wrapper, settle, add, messages } = await setup()
    await add('Dübel')
    await settle()
    expect(messages()).toEqual(['Dübel, Sonstiges, Zeigen'])

    await wrapper.get('[data-group-assign]').trigger('click')

    expect(wrapper.get('dialog[open] h3').text()).toBe('Dübel')
    expect(messages()).toEqual([])
  })
})

describe('no message', () => {
  it('in a flat list', async () => {
    rememberGrouped('l1', false)
    places.Butter = ABOVE
    const frame = vi.spyOn(window, 'requestAnimationFrame')
    const { wrapper, add, settle } = await setup()
    frame.mockClear()
    await add('Butter')
    await settle()

    expect(wrapper.text()).toContain('Butter')
    expect(useToastsStore().toasts).toEqual([])
    expect(wrapper.find('.toasts .hint').exists()).toBe(false)
    expect(frame).not.toHaveBeenCalled()
  })

  it('for an item of someone else, an edit, an undo or a recipe', async () => {
    createServer(false)
    places = { Butter: ABOVE, Quark: ABOVE, Joghurt: ABOVE, Milch: ABOVE, Mehl: ABOVE }
    const { messages, settle } = await setup()
    const { items } = fake.stores

    fake.events.emit({
      type: 'itemChanged',
      payload: { groupId: 'g1', actorId: 'ben', item: item('9', 'Butter') },
    })
    await items.update('2', { name: 'Quark' })
    items.startRemovingItem('1')!.undo()
    await items.addBatch('l1', { id: 'r1', title: 'Kuchen' }, [
      {
        kind: 'create',
        need: { name: 'Mehl' } as Need,
        item: { name: 'Mehl', quantity: null, unit: null, note: null },
        beside: null,
      },
    ])
    await settle()

    expect(messages()).toEqual([])
  })
})
