import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores } from '@/test/stores'

import RecipeTopBar from '../RecipeTopBar.vue'

const BAR_BOTTOM = 66

const at = (element: Element, bottom: () => number) => {
  element.getBoundingClientRect = () => ({ bottom: bottom() }) as DOMRect
}

beforeEach(() => {
  createFakeStores()
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    queueMicrotask(() => callback(0))
    return 1
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('RecipeTopBar', () => {
  it('shows the bar once the title has scrolled behind it, unread by screen readers', async () => {
    let bottom = 300
    const title = document.createElement('div')
    at(title, () => bottom)
    const wrapper = mount(RecipeTopBar, {
      props: { title: 'Lasagne', titleElement: null },
      global: { plugins: [createAppI18n(['de'], null), createTestRouter()] },
    })
    at(wrapper.element, () => BAR_BOTTOM)
    const shown = () => wrapper.classes('top--bar')
    const scrollTo = async (y: number) => {
      bottom = y
      document.dispatchEvent(new Event('scroll'))
      await flushPromises()
    }

    await wrapper.setProps({ titleElement: title })
    expect(shown()).toBe(false)
    await scrollTo(BAR_BOTTOM)
    expect(shown()).toBe(false)
    await scrollTo(BAR_BOTTOM - 1)
    expect(shown()).toBe(true)
    await scrollTo(200)
    expect(shown()).toBe(false)

    expect(wrapper.get('.title').text()).toBe('Lasagne')
    expect(wrapper.get('.title').attributes('aria-hidden')).toBe('true')
    expect(wrapper.find('h1').exists()).toBe(false)

    // No recipe any more: no bar either.
    await scrollTo(0)
    await wrapper.setProps({ titleElement: null })
    await flushPromises()
    expect(shown()).toBe(false)
  })

  it.each([
    ['de', 'Rezepte', 'Zurück zu den Rezepten'],
    ['en', 'Recipes', 'Back to recipes'],
  ] as const)(
    'leads back to the recipes, with a word for the desktop (%s)',
    (locale, word, name) => {
      const wrapper = mount(RecipeTopBar, {
        props: { title: 'Lasagne', titleElement: null },
        global: { plugins: [createAppI18n([locale], null), createTestRouter()] },
      })

      const back = wrapper.get('a')
      expect(back.attributes('href')).toBe('/recipes')
      expect(back.text()).toBe(word)
      expect(back.attributes('aria-label')).toBe(name)
    },
  )
})
