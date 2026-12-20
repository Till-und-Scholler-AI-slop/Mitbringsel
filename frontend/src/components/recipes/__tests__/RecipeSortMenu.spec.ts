import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'

import RecipeSortMenu from '../RecipeSortMenu.vue'
import type { SortMenuOption } from '../sortMenuOption'

type Sort = 'newest' | 'recentlySaved' | 'title' | 'fastest'

const ENGLISH: SortMenuOption<Sort>[] = [
  { value: 'newest', label: 'Newest first', short: 'Newest', description: 'Last created on top' },
  { value: 'title', label: 'A–Z', short: 'A–Z', description: 'By title' },
  { value: 'fastest', label: 'Quickest first', short: 'Quickest', description: 'By total time' },
]

const GERMAN: SortMenuOption<Sort>[] = [
  {
    value: 'recentlySaved',
    label: 'Zuletzt gemerkt',
    short: 'Zuletzt',
    description: 'Was du zuletzt gemerkt hast, oben',
  },
  { value: 'title', label: 'A–Z', short: 'A–Z', description: 'Nach Titel' },
  {
    value: 'fastest',
    label: 'Schnellste zuerst',
    short: 'Schnellste',
    description: 'Nach Gesamtzeit',
  },
]

afterEach(() => {
  vi.useRealTimers()
  document.body.innerHTML = ''
})

function mountMenu(
  modelValue: Sort = 'title',
  options = ENGLISH,
  locale: 'en' | 'de' = 'en',
  alignTo: HTMLElement | null = null,
) {
  // v-model as a parent would bind it: the chosen value comes back as the prop.
  const parent: { update?: (value: Sort) => void } = {}
  const wrapper = mount(RecipeSortMenu<Sort>, {
    props: {
      modelValue,
      options,
      alignTo,
      'onUpdate:modelValue': (value: Sort): void => parent.update?.(value),
    },
    global: { plugins: [createAppI18n([locale], null)] },
    attachTo: document.body,
  })
  parent.update = (value) => void wrapper.setProps({ modelValue: value })
  return wrapper
}

type Wrapper = ReturnType<typeof mountMenu>

function items(wrapper: Wrapper) {
  return wrapper.findAll('[role="menuitemradio"]')
}

function focusedText() {
  return document.activeElement?.querySelector('.label')?.textContent
}

async function openWithClick(wrapper: Wrapper) {
  await wrapper.get('.toggle').trigger('click')
  await flushPromises()
}

async function key(wrapper: Wrapper, name: string) {
  await wrapper.get('[role="menu"]').trigger('keydown', { key: name })
  await flushPromises()
}

describe('RecipeSortMenu', () => {
  it('is a closed menu button named after the current choice, with its short and long label', () => {
    const wrapper = mountMenu('title')

    const toggle = wrapper.get('.toggle')
    expect(toggle.attributes('aria-haspopup')).toBe('menu')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.attributes('aria-label')).toBe('Sort: A–Z')
    expect(toggle.get('.short').text()).toBe('A–Z')
    expect(toggle.get('.long').text()).toBe('A–Z')
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
  })

  it('has the short and the long label, the name from the long one', () => {
    const wrapper = mountMenu('newest')

    const toggle = wrapper.get('.toggle')
    expect(toggle.get('.short').text()).toBe('Newest')
    expect(toggle.get('.long').text()).toBe('Newest first')
    expect(toggle.attributes('aria-label')).toBe('Sort: Newest first')
  })

  it('opens with every option, its explanation and the current one checked and focused', async () => {
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)

    const toggle = wrapper.get('.toggle')
    const menu = wrapper.get('[role="menu"]')
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(toggle.attributes('aria-controls')).toBe(menu.attributes('id'))
    expect(menu.attributes('aria-label')).toBe('Sort by')
    expect(wrapper.get('.heading').text()).toBe('Sort')
    expect(wrapper.get('.heading').attributes('aria-hidden')).toBe('true')

    const rows = items(wrapper)
    expect(rows.map((row) => row.get('.label').text())).toEqual([
      'Newest first',
      'A–Z',
      'Quickest first',
    ])
    expect(rows.map((row) => row.get('.description').text())).toEqual([
      'Last created on top',
      'By title',
      'By total time',
    ])
    expect(rows.map((row) => row.attributes('aria-checked'))).toEqual(['false', 'true', 'false'])
    expect(rows.map((row) => row.attributes('tabindex'))).toEqual(['-1', '-1', '-1'])
    expect(rows[1]!.find('svg').exists()).toBe(true)
    expect(rows[0]!.find('svg').exists()).toBe(false)
    expect(document.activeElement).toBe(rows[1]!.element)
  })

  it('moves the focus with the arrow keys, wrapping around, and with Home and End', async () => {
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)

    await key(wrapper, 'ArrowDown')
    expect(focusedText()).toBe('Quickest first')
    await key(wrapper, 'ArrowDown')
    expect(focusedText()).toBe('Newest first')
    await key(wrapper, 'ArrowUp')
    expect(focusedText()).toBe('Quickest first')
    await key(wrapper, 'Home')
    expect(focusedText()).toBe('Newest first')
    await key(wrapper, 'End')
    expect(focusedText()).toBe('Quickest first')
    // Moving the focus does not choose.
    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
  })

  it('chooses with Enter, closes and gives the focus back to the button', async () => {
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)

    await key(wrapper, 'ArrowDown')
    await key(wrapper, 'Enter')

    expect(wrapper.emitted('update:modelValue')).toEqual([['fastest']])
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    const toggle = wrapper.get('.toggle')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(toggle.attributes('aria-label')).toBe('Sort: Quickest first')
    expect(document.activeElement).toBe(toggle.element)
  })

  it('chooses with Space as well', async () => {
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)

    await key(wrapper, 'Home')
    await key(wrapper, ' ')

    expect(wrapper.emitted('update:modelValue')).toEqual([['newest']])
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
  })

  it('chooses with a click', async () => {
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)

    await items(wrapper)[0]!.trigger('click')
    await flushPromises()

    expect(wrapper.emitted('update:modelValue')).toEqual([['newest']])
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.toggle').element)
  })

  it('closes without a change when the current option is chosen again', async () => {
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)

    await key(wrapper, 'Enter')

    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
  })

  it('closes with Escape without choosing and gives the focus back', async () => {
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)

    await key(wrapper, 'ArrowDown')
    await key(wrapper, 'Escape')

    expect(wrapper.emitted('update:modelValue')).toBeUndefined()
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.toggle').element)
  })

  it('closes with Tab and lets the focus move on from the button', async () => {
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)

    await key(wrapper, 'Tab')

    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.toggle').element)
  })

  it('closes with a second click on the button', async () => {
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)
    await openWithClick(wrapper)

    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(wrapper.get('.toggle').attributes('aria-expanded')).toBe('false')
  })

  it('closes on a press outside and gives the focus back unless the press focused something', async () => {
    vi.useFakeTimers()
    const outside = document.createElement('div')
    const field = document.createElement('input')
    document.body.append(outside, field)
    const wrapper = mountMenu('title')

    // A press inside keeps it open.
    await openWithClick(wrapper)
    items(wrapper)[0]!.element.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
    expect(wrapper.find('[role="menu"]').exists()).toBe(true)

    // On something that does not take the focus: back to the button.
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    vi.runAllTimers()
    expect(document.activeElement).toBe(wrapper.get('.toggle').element)

    // On a field: the field keeps the focus.
    await openWithClick(wrapper)
    field.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    field.focus()
    await flushPromises()
    vi.runAllTimers()
    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(field)
  })

  it('only closes on a press outside: the click of that press does not reach a link', async () => {
    vi.useFakeTimers()
    const link = document.createElement('a')
    link.href = '#recipe'
    link.textContent = 'Recipe'
    const followed = vi.fn()
    link.addEventListener('click', followed)
    document.body.append(link)
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)

    link.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
    link.dispatchEvent(new Event('pointerup', { bubbles: true }))
    const click = new MouseEvent('click', { bubbles: true, cancelable: true })
    link.dispatchEvent(click)

    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(followed).not.toHaveBeenCalled()
    expect(click.defaultPrevented).toBe(true)
    expect(window.location.hash).toBe('')

    // Only that one click: the next one goes through.
    link.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    link.click()
    expect(followed).toHaveBeenCalledTimes(1)
    window.location.hash = ''
  })

  it('gives the focus back without scrolling, as the press may start a scroll', async () => {
    vi.useFakeTimers()
    const outside = document.createElement('div')
    document.body.append(outside)
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)
    const focus = vi.spyOn(wrapper.get<HTMLButtonElement>('.toggle').element, 'focus')

    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
    vi.runAllTimers()

    expect(focus).toHaveBeenCalledWith({ preventScroll: true })
  })

  it('lets a later click through when the click of the press never comes', async () => {
    vi.useFakeTimers()
    const outside = document.createElement('div')
    const followed = vi.fn()
    outside.addEventListener('click', followed)
    document.body.append(outside)
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)

    // The press became a scroll: no click; half a second later nothing is swallowed.
    outside.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    outside.dispatchEvent(new Event('pointercancel', { bubbles: true }))
    vi.advanceTimersByTime(500)
    outside.click()

    expect(followed).toHaveBeenCalledTimes(1)
  })

  it('still lets a press into a field focus it', async () => {
    vi.useFakeTimers()
    const field = document.createElement('input')
    document.body.append(field)
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)

    field.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    field.focus()
    field.dispatchEvent(new Event('pointerup', { bubbles: true }))
    field.click()
    await flushPromises()
    vi.runAllTimers()

    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(field)
  })

  it('does not swallow clicks from the keyboard', async () => {
    vi.useFakeTimers()
    const link = document.createElement('a')
    const followed = vi.fn()
    link.addEventListener('click', followed)
    document.body.append(link)
    const wrapper = mountMenu('title')

    // Closed with Escape, no press involved.
    await openWithClick(wrapper)
    await key(wrapper, 'Escape')
    link.click()
    expect(followed).toHaveBeenCalledTimes(1)

    // Closed by a press whose click never came, then Enter on a link.
    await openWithClick(wrapper)
    link.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    await flushPromises()
    link.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    link.click()
    expect(followed).toHaveBeenCalledTimes(2)
  })

  it('checks the option the button shows when the value is not among the options', async () => {
    // E.g. "newest" stored from "All", but "Saved" has no such option.
    const wrapper = mountMenu('newest', GERMAN, 'de')

    expect(wrapper.get('.toggle').attributes('aria-label')).toBe('Sortieren: Zuletzt gemerkt')
    await openWithClick(wrapper)
    const rows = items(wrapper)
    expect(rows.map((row) => row.attributes('aria-checked'))).toEqual(['true', 'false', 'false'])
    expect(rows[0]!.classes()).toContain('item--checked')
    expect(rows[0]!.find('svg').exists()).toBe(true)
    expect(document.activeElement).toBe(rows[0]!.element)
  })

  it('closes and gives the focus back when the options change while it is open', async () => {
    const wrapper = mountMenu('title')
    await openWithClick(wrapper)

    await wrapper.setProps({ options: GERMAN })
    await flushPromises()

    expect(wrapper.find('[role="menu"]').exists()).toBe(false)
    expect(document.activeElement).toBe(wrapper.get('.toggle').element)
  })

  it('opens from the button with ArrowDown on the current option and with ArrowUp on the last', async () => {
    const wrapper = mountMenu('newest')

    await wrapper.get('.toggle').trigger('keydown', { key: 'ArrowDown' })
    await flushPromises()
    expect(focusedText()).toBe('Newest first')

    await key(wrapper, 'Escape')
    await wrapper.get('.toggle').trigger('keydown', { key: 'ArrowUp' })
    await flushPromises()
    expect(focusedText()).toBe('Quickest first')
  })

  it('takes the options of the caller, e.g. "Recently saved" first in German', async () => {
    const wrapper = mountMenu('recentlySaved', GERMAN, 'de')

    const toggle = wrapper.get('.toggle')
    expect(toggle.attributes('aria-label')).toBe('Sortieren: Zuletzt gemerkt')
    expect(toggle.get('.short').text()).toBe('Zuletzt')

    await openWithClick(wrapper)
    expect(wrapper.get('[role="menu"]').attributes('aria-label')).toBe('Sortieren nach')
    expect(wrapper.get('.heading').text()).toBe('Sortieren')
    expect(items(wrapper).map((row) => row.get('.label').text())).toEqual([
      'Zuletzt gemerkt',
      'A–Z',
      'Schnellste zuerst',
    ])
  })

  it('ends at the right edge of the element it is aligned to', async () => {
    // jsdom has no Popover API: the menu is fixed in the page with the same coordinates.
    const row = document.createElement('div')
    row.getBoundingClientRect = () =>
      ({ top: 100, bottom: 154, left: 12, right: 378, width: 366, height: 54 }) as DOMRect
    document.body.append(row)
    const widthSpy = vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(268)
    const wrapper = mountMenu('title', ENGLISH, 'en', row)
    wrapper.get('.toggle').element.getBoundingClientRect = () =>
      ({ top: 100, bottom: 154, left: 220, right: 304, width: 84, height: 54 }) as DOMRect

    await openWithClick(wrapper)

    const popover = wrapper.get('.popover')
    expect(popover.classes()).toContain('popover--fixed')
    // Right edge 378 − 268 = 110, 8px below the button.
    expect(popover.attributes('style')).toContain('left: 110px')
    expect(popover.attributes('style')).toContain('top: 162px')
    widthSpy.mockRestore()
  })

  it('tells the page whether it is open (v-model:open), e.g. to dim behind it', async () => {
    const wrapper = mountMenu()

    await openWithClick(wrapper)
    await key(wrapper, 'Escape')

    expect(wrapper.emitted('update:open')).toEqual([[true], [false]])
  })
})
