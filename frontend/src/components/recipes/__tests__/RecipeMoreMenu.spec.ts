import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n, type Locale } from '@/i18n'

import RecipeMoreMenu from '../RecipeMoreMenu.vue'

// The press outside, the arrow keys over several entries and the height of
// the menu are in RecipeSortMenu.spec.ts: both use useMenuButton.

afterEach(() => {
  vi.restoreAllMocks()
  document.body.innerHTML = ''
})

function mountMenu(locale: Locale = 'de', onPage = false, entry: 'delete' | 'copy' = 'delete') {
  const wrapper = mount(RecipeMoreMenu, {
    props: { entry, onPage },
    global: { plugins: [createAppI18n([locale], null)] },
    attachTo: document.body,
  })
  const toggle = wrapper.get<HTMLButtonElement>('button')
  const key = async (name: string) => {
    await wrapper.get('[role="menu"]').trigger('keydown', { key: name })
    await flushPromises()
  }
  const isOpen = () => wrapper.find('[role="menu"]').exists()
  return { wrapper, toggle, key, isOpen }
}

describe('RecipeMoreMenu', () => {
  it('is a closed menu button', () => {
    const { toggle, isOpen } = mountMenu()

    expect(toggle.attributes('aria-label')).toBe('Weitere Aktionen')
    expect(toggle.attributes('aria-haspopup')).toBe('menu')
    expect(toggle.attributes('aria-expanded')).toBe('false')
    expect(isOpen()).toBe(false)
  })

  it.each(['ArrowDown', 'ArrowUp'])('opens with %s and focuses its entry', async (name) => {
    const { wrapper, toggle } = mountMenu()

    await toggle.trigger('keydown', { key: name })
    await flushPromises()

    const item = wrapper.get('[role="menuitem"]')
    expect(item.text()).toBe('Rezept löschen')
    expect(document.activeElement).toBe(item.element)
    expect(toggle.attributes('aria-expanded')).toBe('true')
    expect(toggle.attributes('aria-controls')).toBe(wrapper.get('[role="menu"]').attributes('id'))
  })

  it.each(['Enter', ' '])('chooses with the key "%s" and gives the focus back', async (name) => {
    const { wrapper, toggle, key, isOpen } = mountMenu()
    await toggle.trigger('click')
    await flushPromises()

    await key(name)

    expect(wrapper.emitted('choose')).toHaveLength(1)
    expect(isOpen()).toBe(false)
    expect(document.activeElement).toBe(toggle.element)
  })

  it.each(['Escape', 'Tab'])('closes with %s without choosing', async (name) => {
    const { wrapper, toggle, key, isOpen } = mountMenu()
    await toggle.trigger('click')
    await flushPromises()

    await key(name)

    expect(isOpen()).toBe(false)
    expect(wrapper.emitted('choose')).toBeUndefined()
    expect(document.activeElement).toBe(toggle.element)
  })

  // The right edges are the same in the top bar of the phone (456 − 316); on
  // the page the left ones are, or the menu would lie over the sidebar.
  it.each([
    ['in the top bar', false, '140px'],
    ['on the page', true, '400px'],
  ])('shares the fitting edge with its button %s', async (_, onPage, left) => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(316)
    const { wrapper, toggle } = mountMenu('de', onPage)
    toggle.element.getBoundingClientRect = () => new DOMRect(400, 100, 56, 56)

    await toggle.trigger('click')
    await flushPromises()

    expect(wrapper.get<HTMLElement>('.popover').element.style.left).toBe(left)
  })

  it.each([
    ['de', 'Kopieren und anpassen', 'Wird dein eigenes, privates Rezept'],
    ['en', 'Copy and adapt', 'Becomes your own private recipe'],
  ] as const)('says what copying gives (%s)', async (locale, label, detail) => {
    const { wrapper, toggle } = mountMenu(locale, false, 'copy')
    await toggle.trigger('click')

    const item = wrapper.get('[role="menuitem"]')
    expect(item.get('.label').text()).toBe(label)
    expect(item.get('.detail').text()).toBe(detail)
    expect(item.classes()).not.toContain('item--danger')

    await item.trigger('click')
    expect(wrapper.emitted('choose')).toHaveLength(1)
  })

  it('speaks English', async () => {
    const { wrapper, toggle } = mountMenu('en')
    await toggle.trigger('click')

    expect(toggle.attributes('aria-label')).toBe('More actions')
    expect(wrapper.get('[role="menuitem"]').text()).toBe('Delete recipe')
  })
})
