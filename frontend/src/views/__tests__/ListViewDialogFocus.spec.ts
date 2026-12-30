import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'

import AppToasts from '@/components/layout/AppToasts.vue'
import { provideAppFrameLayout } from '@/composables/useAppFrameLayout'
import { UNREAD_MS } from '@/composables/useUnreadPause'
import { createAppI18n } from '@/i18n'
import { rememberGrouped } from '@/services/groupedLists'
import { formatHLC } from '@/services/sync/hlc'
import { useToastsStore } from '@/stores/toasts'
import { makeGroup, makeItem, makeList, makeMember, makeSuggestion } from '@/test/fixtures'
import { createTestRouter, stopReadingClock, tap } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Item } from '@/types/api'

import ListView from '../ListView.vue'

// Where the keyboard focus is after the item form closed as a dialog, and after
// the switch "Nach Kategorien" went away (#532), and after "Rückgängig" (#583)
// and × (#621, #628) in a toast. jsdom does not give the focus back when a dialog closes, so what
// the browser does by itself (× and Escape while the button is still there) is
// not seen here.

let fake: FakeStoresContext
let focus: ReturnType<typeof vi.spyOn>
// The form takes no click with the mouse at first (useUnreadPause).
let clock: ReturnType<typeof stopReadingClock>

const item = (id: string, name: string, sortKey: string, checked = false): Item =>
  makeItem({ id, name, sortKey, checked, checkedBy: checked ? 'ben' : null })

// By category: bread | milk, eggs | x.
const ITEMS = [
  item('milk', 'Milch', 'a0'),
  item('bread', 'Vollkornbrot', 'a1'),
  item('eggs', 'Eier', 'a2'),
  item('x', 'Xyzzy', 'a3'),
]
const ONE = [item('milk', 'Milch', 'a0')]
const ONE_AND_DONE = [...ONE, item('soap', 'Seife', 'a1', true)]

beforeEach(() => {
  localStorage.clear()
  clock = stopReadingClock()
  // Below the width of the context column: the form is a dialog.
  vi.stubGlobal('matchMedia', () => ({
    matches: false,
    addEventListener() {},
    removeEventListener() {},
  }))
  focus = vi.spyOn(HTMLElement.prototype, 'focus')
  fake = createFakeStores({ userId: 'u1' })
  fake.services.groups.list.mockResolvedValue([
    makeGroup({ members: [makeMember({ userId: 'u1' })] }),
  ])
  fake.services.lists.list.mockResolvedValue([
    makeList({ id: 'l1', name: 'Supermarkt' }),
    makeList({ id: 'l2', name: 'Drogerie' }),
  ])
  fake.services.suggestions.list.mockResolvedValue([])
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  localStorage.clear()
})

async function setup({ grouped = false, items = ITEMS } = {}) {
  if (grouped) rememberGrouped('l1', true)
  fake.services.items.list.mockResolvedValue(items)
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
        return () => h('div', [h('main', [h(RouterView)]), h(AppToasts)])
      },
    },
    { global: { plugins: [createAppI18n(['de'], null), router] }, attachTo: document.body },
  )
  await flushPromises()

  // The last button of the row, next to the card `.open`.
  const editButton = (id: string) =>
    document.querySelector<HTMLElement>(`[data-sort-id="${id}"] :is(.edit, .open)`)
  const form = () => wrapper.get('dialog[open]')
  // With the focus in the name, as the browser puts it there.
  const openForm = async (id: string) => {
    editButton(id)!.focus()
    editButton(id)!.click()
    await flushPromises()
    form().get<HTMLInputElement>('input').element.focus()
  }
  const save = async () => {
    await form().get('form').trigger('submit')
    await flushPromises()
  }
  const escape = async () => {
    ;(form().element as HTMLDialogElement).close()
    await flushPromises()
  }
  const move = async () => {
    await form().get('.move .chip').trigger('click')
    await flushPromises()
  }
  return { wrapper, editButton, form, openForm, save, escape, move }
}

// What someone else does meanwhile.
async function othersChange(id: string, over: Partial<Item>) {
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
async function othersDelete(id: string) {
  fake.events.emit({
    type: 'itemDeleted',
    payload: { groupId: 'g1', listId: 'l1', itemId: id, serverSeq: 99, actorId: 'ben' },
  })
  await flushPromises()
}
async function othersAssign(name: string, category: 'pantry' | 'bakery') {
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

const CHECKED: Partial<Item> = { checked: true, checkedBy: 'ben' }

describe.each([
  ['flat', false],
  ['grouped', true],
])('the focus after the item form closed as a dialog, %s list', (_, grouped) => {
  it('is on the button of the item after saving, and the page does not scroll', async () => {
    const { editButton, openForm, save } = await setup({ grouped })
    await openForm('eggs')

    await save()

    expect(document.querySelector('dialog[open]')).toBeNull()
    expect(document.activeElement).toBe(editButton('eggs'))
    expect(focus).toHaveBeenLastCalledWith({ preventScroll: true })
  })

  it.each([
    ['moved to another list', (view: Awaited<ReturnType<typeof setup>>) => view.move()],
    ['deleted by someone else', () => othersDelete('eggs')],
    ['moved by someone else', () => othersChange('eggs', { listId: 'l2' })],
    [
      'checked off by someone else, then saved',
      async (view: Awaited<ReturnType<typeof setup>>) => {
        await othersChange('eggs', CHECKED)
        await view.save()
      },
    ],
    [
      'deleted in the form with the mouse',
      async (view: Awaited<ReturnType<typeof setup>>) => {
        clock.pass()
        await tap(view.form().get('.remove').element)
      },
    ],
  ])('goes to the next row if the item was %s', async (_, end) => {
    const view = await setup({ grouped })
    await view.openForm('eggs')

    await end(view)

    expect(document.querySelector('dialog[open]')).toBeNull()
    expect(view.editButton('eggs')).toBeNull()
    expect(document.activeElement).toBe(view.editButton('x'))
  })

  it('goes to the row before if the item was the last', async () => {
    const { editButton, openForm, move } = await setup({ grouped })
    await openForm('x')

    await move()

    expect(document.activeElement).toBe(editButton('eggs'))
  })

  it('goes to "Erledigt" without an open item', async () => {
    const { wrapper, openForm, move } = await setup({ grouped, items: ONE_AND_DONE })
    await openForm('milk')

    await move()

    expect(document.activeElement).toBe(wrapper.get('.done-toggle').element)
  })

  it('goes to the note of the empty list without any item', async () => {
    const { wrapper, openForm, move } = await setup({ grouped, items: ONE })
    await openForm('milk')

    await move()

    expect(document.activeElement).toBe(wrapper.get('.empty-state').element)
  })

  // Enter and Space make a click with detail 0, like click().
  it('stays on "Rückgängig" after deleting with the keyboard', async () => {
    const { wrapper, form, openForm } = await setup({ grouped })
    await openForm('eggs')

    form().get<HTMLElement>('.remove').element.click()
    await flushPromises()

    expect(document.activeElement).toBe(wrapper.get('.toast .action').element)
  })

  // Safari does not focus a button on click.
  it('goes nowhere if nothing had it before', async () => {
    const { editButton, openForm, save, escape } = await setup({ grouped })
    await openForm('milk')
    await escape()
    ;(document.activeElement as HTMLElement).blur()

    editButton('eggs')!.click()
    await flushPromises()
    await save()

    expect(document.activeElement).toBe(document.body)
  })

  it('does not open the form again while Enter is held', async () => {
    const { editButton, openForm, save } = await setup({ grouped })
    await openForm('eggs')
    await save()

    const held = new KeyboardEvent('keydown', {
      key: 'Enter',
      repeat: true,
      bubbles: true,
      cancelable: true,
    })
    editButton('eggs')!.dispatchEvent(held)

    // The browser clicks the button only if nobody prevents the key.
    expect(held.defaultPrevented).toBe(true)
  })
})

describe('the focus after the item form closed as a dialog, item in another group', () => {
  it('is on the button of the new row after saving another name', async () => {
    const { editButton, form, openForm, save } = await setup({ grouped: true })
    await openForm('eggs')
    const before = editButton('eggs')

    await form().get('input').setValue('Brötchen')
    await save()

    expect(editButton('eggs')).not.toBe(before)
    expect(document.activeElement).toBe(editButton('eggs'))
  })

  it('is there after Escape too, if someone else assigned the name meanwhile', async () => {
    const { editButton, openForm, escape } = await setup({ grouped: true })
    await openForm('eggs')
    const before = editButton('eggs')

    await othersAssign('Eier', 'pantry')
    expect(editButton('eggs')).not.toBe(before)
    await escape()

    expect(document.activeElement).toBe(editButton('eggs'))
  })
})

/** Presses "Rückgängig" with a key: the button has the focus, the click detail 0. */
async function undo() {
  const action = document.querySelector<HTMLElement>('.toast .action')!
  action.focus()
  action.click()
  await flushPromises()
}

describe.each([
  ['flat', false],
  ['grouped', true],
])('the focus after "Rückgängig" with a key, %s list', (_, grouped) => {
  async function removeEggs() {
    const view = await setup({ grouped })
    await view.openForm('eggs')
    view.form().get<HTMLElement>('.remove').element.click()
    await flushPromises()
    expect(view.editButton('eggs')).toBeNull()
    return view
  }

  it('is on the item that came back', async () => {
    const { editButton } = await removeEggs()

    await undo()

    expect(editButton('eggs')).not.toBeNull()
    expect(document.activeElement).toBe(editButton('eggs'))
  })

  it('is on the next row if someone else deleted the item meanwhile', async () => {
    const { editButton } = await removeEggs()
    await othersDelete('eggs')

    await undo()

    expect(editButton('eggs')).toBeNull()
    expect(document.activeElement).toBe(editButton('x'))
  })

  it('is on "Erledigt" for the checked items, not on the button that removes them', async () => {
    const { wrapper } = await setup({ grouped, items: ONE_AND_DONE })
    wrapper.get<HTMLElement>('.done .remove').element.click()
    await flushPromises()
    expect(wrapper.find('.done').exists()).toBe(false)

    await undo()

    expect(document.activeElement).toBe(wrapper.get('.done-toggle').element)
  })
})

// On a large screen the form is a card next to the list (#620).
describe('the focus after deleting an item in the card', () => {
  it.each([
    ['is on "Rückgängig" after a key', 0, '.toast .action'],
    ['is on the overview after the mouse', 1, '[role="tab"][aria-selected="true"]'],
  ])('%s', async (_, detail, target) => {
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener() {},
      removeEventListener() {},
    }))
    const { wrapper } = await setup()
    wrapper.get<HTMLElement>('[data-sort-id="eggs"] button:last-of-type').element.click()
    await flushPromises()
    const remove = wrapper.get<HTMLElement>('form .remove').element
    remove.focus()

    remove.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
    await flushPromises()

    expect(wrapper.find('[data-sort-id="eggs"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get(target).element)
  })
})

describe('the focus after "Rückgängig" for a category', () => {
  it('is on the item, in the group it went back to', async () => {
    const { editButton, form, openForm, save } = await setup({ grouped: true })
    const groupOf = () => editButton('eggs')!.closest('.group')!.querySelector('h2')!.textContent
    const before = groupOf()
    await openForm('eggs')
    await form().get('.field .current').trigger('click')
    const pantry = form()
      .findAll('.choices button')
      .find((choice) => choice.text().includes('Vorrat'))!
    await pantry.trigger('click')
    await save()
    expect(groupOf()).not.toBe(before)

    await undo()

    expect(groupOf()).toBe(before)
    expect(document.activeElement).toBe(editButton('eggs'))
  })
})

// The row the form was opened from is gone (#628).
describe.each([
  ['flat', false],
  ['grouped', true],
])('the focus after × on the toast of a removed item, %s list', (_, grouped) => {
  async function remove(id: string, options: { items?: Item[]; column?: boolean } = {}) {
    if (options.column) {
      vi.stubGlobal('matchMedia', () => ({
        matches: true,
        addEventListener() {},
        removeEventListener() {},
      }))
    }
    const view = await setup({ grouped, items: options.items })
    if (options.column) {
      view.editButton(id)!.focus()
      view.editButton(id)!.click()
      await flushPromises()
    } else await view.openForm(id)
    const button = document.querySelector<HTMLElement>('form .remove, dialog[open] .remove')!
    button.focus()
    button.click()
    await flushPromises()
    expect(view.editButton(id)).toBeNull()
    return view
  }
  async function close(detail = 0) {
    const button = document.querySelector<HTMLElement>('.toast .close')!
    button.focus()
    button.dispatchEvent(new MouseEvent('click', { bubbles: true, detail }))
    await flushPromises()
  }

  it.each([
    ['the row that took its place', 'eggs', 'x', false],
    ['the row before, after the last one', 'x', 'eggs', false],
    ['the row that took its place, from the card', 'eggs', 'x', true],
  ])('is on %s', async (_, removed, neighbour, column) => {
    const { editButton } = await remove(removed, { column })

    await close()

    expect(document.activeElement).toBe(editButton(neighbour))
  })

  it.each([
    ['without an open item', ONE_AND_DONE],
    ['without any item', ONE],
  ])('is on the heading %s', async (_, items) => {
    const { wrapper } = await remove('milk', { items })

    await close()

    expect(document.activeElement).toBe(wrapper.get('main h1, main h2').element)
  })

  it('is there too after × on another toast in between', async () => {
    const { editButton } = await remove('eggs')
    useToastsStore().show({ kind: 'info', text: 'Hallo' })
    await flushPromises()

    vi.useFakeTimers({ toFake: ['setTimeout'] })
    await close()
    expect(document.activeElement).toBe(document.querySelector('.toast .close'))
    // Later than a key pressed twice.
    vi.advanceTimersByTime(UNREAD_MS)
    vi.useRealTimers()
    await close()

    expect(document.activeElement).toBe(editButton('x'))
  })

  it('does not open the form of the row with a second Enter', async () => {
    const { editButton } = await remove('eggs')
    await close()

    editButton('x')!.click()
    await flushPromises()

    expect(document.querySelector('dialog[open]')).toBeNull()
  })

  it('moves nothing after a finger or a mouse', async () => {
    const { wrapper } = await remove('eggs')
    focus.mockClear()

    await close(1)

    expect(wrapper.find('.toast').exists()).toBe(false)
    expect(document.activeElement).toBe(document.body)
  })
})

// A row that changes its group is a new element (#621).
describe('the focus after × of a toast', () => {
  it('is on the item it came from, in the group it is in by now', async () => {
    const { editButton } = await setup({ grouped: true })
    const before = editButton('eggs')!
    before.focus()
    useToastsStore().show({ kind: 'info', text: 'Hallo' })
    await flushPromises()
    const close = document.querySelector<HTMLElement>('.toast .close')!
    close.focus()
    await othersAssign('Eier', 'pantry')

    close.click()
    await flushPromises()

    expect(before.isConnected).toBe(false)
    expect(document.activeElement).toBe(editButton('eggs'))
  })
})

describe('the focus on the switch "Nach Kategorien" when the last open item goes', () => {
  it.each([
    ['checks it off', ONE, () => othersChange('milk', CHECKED), '.done-toggle'],
    ['deletes it, with done items', ONE_AND_DONE, () => othersDelete('milk'), '.done-toggle'],
    ['deletes it, the only one', ONE, () => othersDelete('milk'), '.empty-state'],
  ])('goes to what is left of the list if someone %s', async (_, items, change, target) => {
    const { wrapper } = await setup({ items })
    wrapper.get<HTMLElement>('[role="switch"]').element.focus()

    await change()

    expect(wrapper.find('[role="switch"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get(target).element)
  })

  it('is left alone somewhere else', async () => {
    const { wrapper } = await setup({ items: ONE })
    const input = wrapper.get<HTMLElement>('.add-bar input').element
    input.focus()

    await othersChange('milk', CHECKED)

    expect(document.activeElement).toBe(input)
  })
})
