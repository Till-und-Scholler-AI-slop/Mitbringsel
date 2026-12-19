import { afterEach, describe, expect, it, vi } from 'vitest'
import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import type { LocationQueryRaw } from 'vue-router'

import { createAppI18n, type Locale } from '@/i18n'
import { createTestRouter } from '@/test/helpers'

import RecipeAreaBar from '../RecipeAreaBar.vue'
import type { RecipeArea } from '../recipeAreas'

interface BarProps {
  current: RecipeArea
  query?: LocationQueryRaw
  unreachable?: RecipeArea[]
  counts?: Partial<Record<RecipeArea, number>>
}

let wrapper: VueWrapper | undefined

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  document.documentElement.style.removeProperty('--keyboard-inset')
})

async function mountBar(props: BarProps, locale: Locale = 'en', path = '/recipes') {
  const router = createTestRouter()
  await router.push(path)
  await router.isReady()
  wrapper = mount(RecipeAreaBar, {
    props,
    global: { plugins: [createAppI18n([locale], null), router] },
    attachTo: document.body,
  })
  return { wrapper, router }
}

/** The text of the elements an aria-describedby points to. */
function description(el: Element): string {
  const ids = el.getAttribute('aria-describedby')?.split(' ') ?? []
  return ids.map((id) => document.getElementById(id)?.textContent?.trim() ?? '').join(' ')
}

function entries(w: VueWrapper) {
  return w.findAll('li').map((li) => li.element.firstElementChild as HTMLElement)
}

describe('RecipeAreaBar', () => {
  it('is a navigation with the four areas, icon and word, no tabs', async () => {
    const { wrapper } = await mountBar({ current: 'mine' })

    const nav = wrapper.get('nav')
    expect(nav.attributes('aria-label')).toBe('Recipe areas')
    expect(wrapper.find('[role="tab"]').exists()).toBe(false)
    expect(wrapper.find('[role="tablist"]').exists()).toBe(false)
    expect(entries(wrapper).map((e) => e.textContent?.trim())).toEqual([
      'Mine',
      'Households',
      'Saved',
      expect.stringContaining('Discover'),
    ])
    for (const entry of entries(wrapper)) expect(entry.querySelector('svg')).not.toBeNull()
  })

  it('links the first three areas to the recipes route and marks the current one', async () => {
    const { wrapper } = await mountBar({ current: 'households' })

    const links = wrapper.findAll('a')
    expect(links.map((a) => a.attributes('href'))).toEqual([
      '/recipes',
      '/recipes?area=households',
      '/recipes?area=saved',
    ])
    expect(links.map((a) => a.attributes('aria-current'))).toEqual([undefined, 'page', undefined])
  })

  it('carries the query the caller passes and sets only the area', async () => {
    const { wrapper } = await mountBar({
      current: 'saved',
      query: { diet: 'vegan,glutenFree', time: '45', area: 'saved' },
    })

    expect(wrapper.findAll('a').map((a) => a.attributes('href'))).toEqual([
      '/recipes?diet=vegan,glutenFree&time=45',
      '/recipes?diet=vegan,glutenFree&time=45&area=households',
      '/recipes?diet=vegan,glutenFree&time=45&area=saved',
    ])
  })

  it('switches the area without a new history entry', async () => {
    const { wrapper, router } = await mountBar({ current: 'mine', query: { q: 'curry' } })
    const push = vi.spyOn(router, 'push')
    const replace = vi.spyOn(router, 'replace')

    await wrapper.findAll('a')[2]!.trigger('click')
    await flushPromises()

    expect(push).not.toHaveBeenCalled()
    expect(replace).toHaveBeenCalledOnce()
    expect(router.currentRoute.value.name).toBe('recipes')
    expect(router.currentRoute.value.query).toEqual({ q: 'curry', area: 'saved' })
  })

  it('shows "Discover" locked: no link, focusable, aria-disabled, and says why', async () => {
    const { wrapper, router } = await mountBar({ current: 'mine' })
    const replace = vi.spyOn(router, 'replace')
    const push = vi.spyOn(router, 'push')

    const discover = entries(wrapper)[3]!
    expect(discover.tagName).not.toBe('A')
    expect(discover.hasAttribute('href')).toBe(false)
    expect(discover.getAttribute('role')).toBe('link')
    expect(discover.getAttribute('aria-disabled')).toBe('true')
    expect(discover.getAttribute('aria-current')).toBeNull()
    expect(description(discover)).toBe('Coming soon: discover public recipes.')
    // The visible mark is decoration; the description says it for screen readers.
    const mark = discover.querySelector('[aria-hidden="true"].soon')
    expect(mark?.textContent?.trim()).toBe('Soon')

    discover.focus()
    expect(document.activeElement).toBe(discover)
    discover.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }))
    discover.click()
    await flushPromises()
    expect(push).not.toHaveBeenCalled()
    expect(replace).not.toHaveBeenCalled()
    expect(router.currentRoute.value.fullPath).toBe('/recipes')
  })

  it('dims unreachable areas offline but keeps them links with the description "offline"', async () => {
    const { wrapper } = await mountBar({
      current: 'mine',
      unreachable: ['households', 'saved'],
    })

    const [mine, households, saved] = wrapper.findAll('a')
    expect(mine!.attributes('aria-describedby')).toBeUndefined()
    expect(mine!.classes()).not.toContain('entry--offline')
    for (const link of [households!, saved!]) {
      expect(link.attributes('href')).toBeDefined()
      expect(link.attributes('aria-disabled')).toBeUndefined()
      expect(link.classes()).toContain('entry--offline')
      expect(description(link.element)).toBe('offline')
      link.element.focus()
      expect(document.activeElement).toBe(link.element)
    }
  })

  it('describes the current area as offline without dimming it', async () => {
    const { wrapper } = await mountBar({ current: 'households', unreachable: ['households'] })

    const households = wrapper.findAll('a')[1]!
    expect(households.attributes('aria-current')).toBe('page')
    expect(description(households.element)).toBe('offline')
    expect(households.classes()).not.toContain('entry--offline')
  })

  it('shows the counts it is given, none for an area without a count', async () => {
    const { wrapper } = await mountBar({ current: 'mine', counts: { mine: 14, households: 1 } })

    const [mine, households, saved] = wrapper.findAll('a')
    expect(mine!.get('.count').text()).toContain('14')
    expect(mine!.get('.count .sr-only').text()).toBe('14 recipes')
    expect(households!.get('.count .sr-only').text()).toBe('1 recipe')
    expect(saved!.find('.count').exists()).toBe(false)
    expect(entries(wrapper)[3]!.querySelector('.count')).toBeNull()
  })

  it('shows no counts without the prop', async () => {
    const { wrapper } = await mountBar({ current: 'mine' })
    expect(wrapper.find('.count').exists()).toBe(false)
  })

  it('gets out of the way while the on-screen keyboard is open', async () => {
    const { wrapper } = await mountBar({ current: 'mine' })
    const nav = wrapper.get('nav')
    expect(nav.classes()).not.toContain('area-bar--keyboard')

    // useKeyboardInset sets the variable while a field has the keyboard.
    document.documentElement.style.setProperty('--keyboard-inset', '320px')
    await flushPromises()
    expect(nav.classes()).toContain('area-bar--keyboard')

    document.documentElement.style.removeProperty('--keyboard-inset')
    await flushPromises()
    expect(nav.classes()).not.toContain('area-bar--keyboard')
  })

  it('speaks German', async () => {
    const { wrapper } = await mountBar(
      { current: 'mine', unreachable: ['saved'], counts: { mine: 2 } },
      'de',
    )

    expect(wrapper.get('nav').attributes('aria-label')).toBe('Rezepte-Bereiche')
    const all = entries(wrapper)
    expect(all.map((e) => e.querySelector('.word')?.textContent?.trim())).toEqual([
      'Meine',
      'Haushalte',
      'Gemerkt',
      'Entdecken',
    ])
    expect(all[0]!.querySelector('.count .sr-only')?.textContent).toBe('2 Rezepte')
    expect(description(all[2]!)).toBe('offline')
    expect(all[3]!.querySelector('.soon')?.textContent?.trim()).toBe('Bald')
    expect(description(all[3]!)).toBe('Kommt bald: öffentliche Rezepte entdecken.')
  })
})
