import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'
import { defineComponent, h, nextTick } from 'vue'

import { provideItemFormControl } from '@/composables/useItemFormControl'
import { SORT_DROP_MS } from '@/composables/useSortDrag'
import { createAppI18n } from '@/i18n'
import type { FakeOutbox } from '@/services/sync/__tests__/fakeOutbox'
import { useItemsStore } from '@/stores/items'
import { makeItem, makeList } from '@/test/fixtures'
import { createFakeStores } from '@/test/stores'
import type { Item } from '@/types/api'

import ListItems from '../ListItems.vue'

const LIST = makeList({ id: 'l1' })

let services: ReturnType<typeof createFakeStores>['services']
let outbox: FakeOutbox

function item(id: string, name: string, sortKey: string, checked = false): Item {
  return makeItem({ id, name, sortKey, checked, checkedBy: checked ? 'u1' : null })
}

// Three open items and a done one. ListView provides the form control that
// ListItems takes.
async function setup() {
  const store = useItemsStore()
  services.items.list.mockResolvedValue([
    item('i1', 'Mehl', 'a0'),
    item('i2', 'Zucker', 'a1'),
    item('i3', 'Eier', 'a2'),
    item('i4', 'Salz', 'a3', true),
  ])
  await store.load('l1')
  const View = defineComponent({
    setup() {
      provideItemFormControl(
        () => LIST,
        () => false,
      )
      return () => h(ListItems, { list: LIST, members: [], grouped: false })
    },
  })
  const wrapper = mount(View, {
    attachTo: document.body,
    global: {
      plugins: [createAppI18n(['de'], null)],
      stubs: { QuickAddBar: true },
    },
  })
  await flushPromises()
  return wrapper
}

beforeEach(() => {
  const fake = createFakeStores()
  services = fake.services
  outbox = fake.outbox
  // The dialog layout (phone); jsdom has no matchMedia.
  vi.stubGlobal(
    'matchMedia',
    vi.fn(() => ({ matches: false, addEventListener() {}, removeEventListener() {} })),
  )
})

afterEach(() => {
  vi.unstubAllGlobals()
  document.body.innerHTML = ''
})

const openNames = (wrapper: Awaited<ReturnType<typeof setup>>) =>
  wrapper.findAll('.open > li .name').map((n) => n.text())
const gripOf = (wrapper: Awaited<ReturnType<typeof setup>>, id: string) =>
  wrapper.get(`[data-sort-id="${id}"] [data-sort-grip]`).element as HTMLButtonElement
const liveRegion = (wrapper: Awaited<ReturnType<typeof setup>>) => wrapper.get('[aria-live]')

describe('ListItems: sorting with the keyboard', () => {
  it('gives every open row a grip and the done row none', async () => {
    const wrapper = await setup()

    expect(wrapper.findAll('.open > li [data-sort-grip]')).toHaveLength(3)
    expect(wrapper.findAll('li.row--done')).toHaveLength(1)
    expect(wrapper.find('li.row--done [data-sort-grip]').exists()).toBe(false)
  })

  it('moves an item down with ArrowDown, says its place and keeps the focus', async () => {
    const wrapper = await setup()
    const grip = gripOf(wrapper, 'i1')
    grip.focus()

    grip.dispatchEvent(
      new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }),
    )
    await flushPromises()

    expect(openNames(wrapper)).toEqual(['Zucker', 'Mehl', 'Eier'])
    const changes = outbox.changes()
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ kind: 'update', itemId: 'i1' })
    expect(Object.keys((changes[0] as { change: object }).change).sort()).toEqual([
      'clock',
      'sortKey',
    ])
    expect(liveRegion(wrapper).text()).toBe('Mehl, Platz 2 von 3')
    expect(document.activeElement).toBe(gripOf(wrapper, 'i1'))
  })

  it('only says "ganz oben" for ArrowUp on the first item, also a second time', async () => {
    const wrapper = await setup()
    const grip = gripOf(wrapper, 'i1')
    const press = () =>
      grip.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }),
      )

    press()
    await flushPromises()

    expect(outbox.changes()).toEqual([])
    expect(openNames(wrapper)).toEqual(['Mehl', 'Zucker', 'Eier'])
    expect(liveRegion(wrapper).text()).toBe('Mehl, Platz 1 von 3, ganz oben')

    // The same text again: the region is emptied first, so it is spoken again.
    press()
    await nextTick()
    expect(liveRegion(wrapper).text()).toBe('')
    await flushPromises()
    expect(liveRegion(wrapper).text()).toBe('Mehl, Platz 1 von 3, ganz oben')
  })
})

describe('ListItems: sorting by dragging', () => {
  // Three rows of 58px, 6px apart (middles 29, 93 and 157). jsdom has no
  // layout, so the rows and the list get their geometry here.
  const TOPS: Record<string, number> = { i1: 0, i2: 64, i3: 128 }
  const restore: (() => void)[] = []

  function stubLayout(wrapper: Awaited<ReturnType<typeof setup>>) {
    for (const [name, get] of [
      ['offsetTop', (el: HTMLElement) => TOPS[el.dataset.sortId ?? ''] ?? 0],
      ['offsetHeight', () => 58],
    ] as const) {
      const original = Object.getOwnPropertyDescriptor(HTMLElement.prototype, name)!
      Object.defineProperty(HTMLElement.prototype, name, {
        configurable: true,
        get(this: HTMLElement) {
          return get(this)
        },
      })
      restore.push(() => Object.defineProperty(HTMLElement.prototype, name, original))
    }
    wrapper.get('ul.open').element.getBoundingClientRect = () =>
      ({ left: 0, top: 0, right: 390, bottom: 186, width: 390, height: 186 }) as DOMRect
  }

  afterEach(() => {
    restore.splice(0).forEach((undo) => undo())
  })

  function pointer(target: Element, type: string, y: number) {
    target.dispatchEvent(
      new PointerEvent(type, {
        pointerId: 1,
        pointerType: 'mouse',
        clientX: 100,
        clientY: y,
        button: 0,
        bubbles: true,
        cancelable: true,
      }),
    )
  }

  it('drops the first item on the third place by its grip and stores only its key', async () => {
    const wrapper = await setup()
    stubLayout(wrapper)
    const grip = gripOf(wrapper, 'i1')

    pointer(grip, 'pointerdown', 29)
    pointer(grip, 'pointermove', 139) // the bottom of Mehl passes the middle of Eier
    await nextTick()
    expect(wrapper.find('.sort-slot').exists()).toBe(true)
    expect(wrapper.get('[data-sort-id="i1"]').classes()).toContain('row--lifted')

    pointer(grip, 'pointerup', 139)
    await new Promise((resolve) => setTimeout(resolve, SORT_DROP_MS + 20))
    await flushPromises()

    expect(openNames(wrapper)).toEqual(['Zucker', 'Eier', 'Mehl'])
    const changes = outbox.changes()
    expect(changes).toHaveLength(1)
    expect(changes[0]).toMatchObject({ kind: 'update', itemId: 'i1' })
    expect(Object.keys((changes[0] as { change: object }).change).sort()).toEqual([
      'clock',
      'sortKey',
    ])
    expect(liveRegion(wrapper).text()).toBe('Mehl, Platz 3 von 3')
    expect(wrapper.find('.sort-slot').exists()).toBe(false)
    expect(wrapper.findAll('li.row--done .name').map((n) => n.text())).toEqual(['Salz'])
  })
})
