import { afterEach, describe, expect, it } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n, type Locale } from '@/i18n'

import RecipeMoreMenu from '../RecipeMoreMenu.vue'

// The press outside, the arrow keys over several entries and the place of
// the menu are in RecipeSortMenu.spec.ts: both use useMenuButton.

afterEach(() => {
  document.body.innerHTML = ''
})

function mountMenu(locale: Locale = 'de') {
  const wrapper = mount(RecipeMoreMenu, {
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

  it.each(['Enter', ' '])('deletes with the key "%s" and gives the focus back', async (name) => {
    const { wrapper, toggle, key, isOpen } = mountMenu()
    await toggle.trigger('click')
    await flushPromises()

    await key(name)

    expect(wrapper.emitted('delete')).toHaveLength(1)
    expect(isOpen()).toBe(false)
    expect(document.activeElement).toBe(toggle.element)
  })

  it.each(['Escape', 'Tab'])('closes with %s without deleting', async (name) => {
    const { wrapper, toggle, key, isOpen } = mountMenu()
    await toggle.trigger('click')
    await flushPromises()

    await key(name)

    expect(isOpen()).toBe(false)
    expect(wrapper.emitted('delete')).toBeUndefined()
    expect(document.activeElement).toBe(toggle.element)
  })

  it('speaks English', async () => {
    const { wrapper, toggle } = mountMenu('en')
    await toggle.trigger('click')

    expect(toggle.attributes('aria-label')).toBe('More actions')
    expect(wrapper.get('[role="menuitem"]').text()).toBe('Delete recipe')
  })
})
