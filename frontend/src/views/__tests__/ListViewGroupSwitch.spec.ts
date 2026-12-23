import { flushPromises, mount } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { h } from 'vue'
import { RouterView } from 'vue-router'

import AppToasts from '@/components/layout/AppToasts.vue'
import { provideAppFrameLayout } from '@/composables/useAppFrameLayout'
import { SORT_DROP_MS } from '@/composables/useSortDrag'
import { createAppI18n } from '@/i18n'
import { isGrouped, rememberGrouped } from '@/services/groupedLists'
import { formatHLC } from '@/services/sync/hlc'
import { makeGroup, makeItem, makeList, makeMember, makeSuggestion } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'
import type { Item } from '@/types/api'

import ListView from '../ListView.vue'

// Switching a list between flat and grouped (#139), through the whole list
// view: what else is on the screen has to follow. What the switch itself shows
// is in GroupSwitch.spec.ts.

let fake: FakeStoresContext
/** Where a row is; everything else is in sight. */
let offScreen: string | null

/** Changes the server got, or would get. */
const sent = () =>
  fake.outbox.changes().length +
  fake.services.items.update.mock.calls.length +
  fake.services.suggestions.setCategory.mock.calls.length

const item = (id: string, name: string, sortKey: string, listId = 'l1'): Item =>
  makeItem({ id, name, listId, sortKey, checked: false, checkedBy: null })

beforeEach(() => {
  localStorage.clear()
  offScreen = null
  vi.useFakeTimers()
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('.add-bar')) return new DOMRect(0, -500, 390, 88)
    if (this.matches('.groups, ul')) return new DOMRect(0, -400, 390, 2000)
    const out = offScreen !== null && this.querySelector('.name')?.textContent === offScreen
    return new DOMRect(0, out ? -200 : 300, 390, 60)
  })
  fake = createFakeStores({ userId: 'u1' })
  fake.services.groups.list.mockResolvedValue([
    makeGroup({ members: [makeMember({ userId: 'u1' })] }),
  ])
  fake.services.lists.list.mockResolvedValue([
    makeList({ id: 'l1', name: 'Supermarkt' }),
    makeList({ id: 'l2', name: 'Drogerie' }),
  ])
  fake.services.items.list.mockImplementation((listId) =>
    Promise.resolve(
      listId === 'l1'
        ? [
            item('milk', 'Milch', 'a0'),
            item('bread', 'Vollkornbrot', 'a1'),
            item('eggs', 'Eier', 'a2'),
            item('x', 'Xyzzy', 'a3'),
          ]
        : [item('soap', 'Shampoo', 'a0', 'l2')],
    ),
  )
  fake.services.items.create.mockImplementation(async (listId, request) =>
    makeItem({ id: request.id, name: request.name, listId, sortKey: request.sortKey ?? 'b0' }),
  )
  fake.services.suggestions.list.mockResolvedValue([])
})

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  document.body.innerHTML = ''
  localStorage.clear()
})

async function setup({ wide = false } = {}) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: !query.includes('reduced-motion') && wide,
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
    { global: { plugins: [createAppI18n(['de'], null), router] }, attachTo: document.body },
  )
  await flushPromises()

  const main = () => wrapper.get('main')
  const theSwitch = () => main().get('[role="switch"]')
  const flip = async () => {
    ;(theSwitch().element as HTMLElement).focus()
    await theSwitch().trigger('click')
    await flushPromises()
  }
  const headings = () =>
    main()
      .findAll('section.group h2')
      .map((heading) => heading.text())
  const open = async (listId: string) => {
    await router.push(`/groups/g1/lists/${listId}`)
    await flushPromises()
  }
  const setChecked = async (ids: string[], checked: boolean) => {
    for (const id of ids) await fake.stores.items.setChecked(id, checked)
    await flushPromises()
  }
  return { wrapper, main, theSwitch, flip, headings, open, setChecked }
}

const ALL = ['milk', 'bread', 'eggs', 'x']
const GROUPS = ['Brot & Backwaren', 'Kühlregal', 'Sonstiges']

describe('the switch in the head of the list', () => {
  it('groups the list and makes it flat again, and keeps the focus', async () => {
    const { main, theSwitch, flip, headings } = await setup()
    expect(theSwitch().attributes('aria-checked')).toBe('false')
    expect(headings()).toEqual([])
    const flat = main().get('ul.open').html()

    await flip()
    expect(theSwitch().attributes('aria-checked')).toBe('true')
    expect(headings()).toEqual(GROUPS)
    expect(main().find('ul.open').exists()).toBe(false)
    expect(document.activeElement).toBe(theSwitch().element)
    expect(isGrouped('l1')).toBe(true)

    await flip()
    expect(main().get('ul.open').html()).toBe(flat)
    expect(document.activeElement).toBe(theSwitch().element)
    expect(isGrouped('l1')).toBe(false)
    expect(sent()).toBe(0)
  })

  it('counts for one list, and is still on when it opens again', async () => {
    const { theSwitch, flip, headings, open, main } = await setup()
    // Already there, so the switch does not go away in between.
    await fake.stores.items.load('l2')
    await flip()
    expect(main().find('.group-switch .hint').exists()).toBe(true)

    await open('l2')
    expect(theSwitch().attributes('aria-checked')).toBe('false')
    expect(headings()).toEqual([])
    // The hint belonged to the list that was switched.
    expect(main().find('.group-switch .hint').exists()).toBe(false)

    await open('l1')
    expect(theSwitch().attributes('aria-checked')).toBe('true')
    expect(headings()).toEqual(GROUPS)
    expect(main().find('.group-switch .hint').exists()).toBe(false)
  })

  it('leaves the list as it is when another tab switches it, until it opens again', async () => {
    const { headings, open } = await setup()

    rememberGrouped('l1', true)
    window.dispatchEvent(new StorageEvent('storage'))
    await flushPromises()
    expect(headings()).toEqual([])

    await open('l2')
    await open('l1')
    expect(headings()).toEqual(GROUPS)
  })

  it('is not there without open items and comes back in its state', async () => {
    const { main, theSwitch, flip, setChecked } = await setup()
    await flip()

    await setChecked(ALL, true)
    expect(main().find('[role="switch"]').exists()).toBe(false)
    expect(main().find('.group-switch .hint').exists()).toBe(false)

    await setChecked(['milk'], false)
    expect(theSwitch().attributes('aria-checked')).toBe('true')
    // The first time is over.
    expect(main().find('.group-switch .hint').exists()).toBe(false)
  })

  it('is not there on an empty list', async () => {
    fake.services.items.list.mockResolvedValue([])
    const { main } = await setup()

    expect(main().text()).toContain('Noch nichts auf der Liste')
    expect(main().find('[role="switch"]').exists()).toBe(false)
  })

  it('works on an archived list', async () => {
    fake.services.lists.list.mockResolvedValue([
      makeList({ id: 'l1', name: 'Supermarkt', archivedAt: '2026-01-02T10:00:00Z' }),
    ])
    const { flip, headings } = await setup()

    await flip()

    expect(headings()).toEqual(GROUPS)
  })

  it('moves a row once if its learned category arrives late', async () => {
    let answer!: (value: ReturnType<typeof makeSuggestion>[]) => void
    fake.services.suggestions.list.mockReturnValue(new Promise((resolve) => (answer = resolve)))
    const { flip, headings, main } = await setup()
    await flip()
    expect(headings()).toEqual(GROUPS)
    const milk = main().get('[data-sort-id="milk"]').element

    answer([
      makeSuggestion({
        name: 'Xyzzy',
        category: 'pantry',
        categoryClock: formatHLC(Date.now(), 0, 'ben'),
      }),
    ])
    await flushPromises()

    expect(headings()).toEqual(['Brot & Backwaren', 'Kühlregal', 'Vorrat'])
    // The others stay what they are.
    expect(main().get('[data-sort-id="milk"]').element).toBe(milk)
  })
})

describe('switching while something else is going on', () => {
  it('shows and hides the category in the open card, and keeps what was typed', async () => {
    const { wrapper, flip } = await setup({ wide: true })
    await wrapper.get('main [data-sort-id="milk"] .open').trigger('click')
    const card = () => wrapper.get('.context-column > section:last-child')
    const name = () => card().get('input')
    await name().setValue('Hafermilch')
    expect(card().text()).not.toContain('Kategorie')

    await flip()
    expect(card().text()).toContain('Kategorie')
    expect(name().element.value).toBe('Hafermilch')

    await flip()
    expect(card().text()).not.toContain('Kategorie')
    expect(name().element.value).toBe('Hafermilch')
  })

  it.each([false, true])('the card gives the focus back to the row, grouped: %s', async (on) => {
    rememberGrouped('l1', on)
    const { wrapper, flip } = await setup({ wide: true })
    const row = () => wrapper.get('main [data-sort-id="milk"] .open')
    ;(row().element as HTMLElement).focus()
    await row().trigger('click')
    await flushPromises()

    await flip()
    await wrapper
      .get('.context-column > section:last-child input')
      .trigger('keydown', { key: 'Escape' })
    await flushPromises()

    expect(document.activeElement).toBe(row().element)
  })

  it('takes "Zuordnen" and the message with "Zeigen" away with the groups', async () => {
    const { wrapper, main, flip } = await setup()
    await flip()
    expect(main().find('[data-group-assign]').exists()).toBe(true)
    offScreen = 'Butter'
    await wrapper.get('.add-bar input').setValue('Butter')
    await wrapper.get('form.add-bar').trigger('submit')
    await vi.advanceTimersByTimeAsync(100)
    expect(wrapper.findAll('.toasts .hint')).toHaveLength(1)

    await flip()
    expect(main().find('[data-group-assign]').exists()).toBe(false)
    expect(wrapper.findAll('.toasts .hint')).toHaveLength(0)

    await flip()
    await vi.advanceTimersByTimeAsync(100)
    expect(wrapper.findAll('.toasts .hint')).toHaveLength(0)
  })

  it.each([false, true])('ends a drag and sorts nothing, grouped: %s', async (on) => {
    rememberGrouped('l1', on)
    const { main, flip } = await setup()
    const grip = () => main().get('[data-sort-id="eggs"] [data-sort-grip]').element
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
    const lifted = () => document.documentElement.classList.contains('sort-dragging')
    pointer(grip(), 'pointerdown', 330)
    pointer(grip(), 'pointermove', 250)
    expect(lifted()).toBe(true)

    // With the space bar, or a second finger.
    await flip()
    expect(lifted()).toBe(false)
    pointer(grip(), 'pointerup', 250)
    await vi.advanceTimersByTimeAsync(SORT_DROP_MS + 20)

    expect(main().find('.sort-slot').exists()).toBe(false)
    expect(sent()).toBe(0)
  })
})
