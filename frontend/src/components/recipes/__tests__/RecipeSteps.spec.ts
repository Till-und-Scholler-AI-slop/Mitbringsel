import { flushPromises, mount, type VueWrapper } from '@vue/test-utils'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import { createAppI18n } from '@/i18n'
import { SCREEN_ON_STORAGE_KEY } from '@/services/screenOn'
import { makeRecipe } from '@/test/fixtures'
import { stubWakeLock } from '@/test/wakeLock'
import type { Recipe, RecipeIngredient } from '@/types/api'

import RecipeSteps from '../RecipeSteps.vue'

// The switch "Bildschirm anlassen" at "Zubereitung" (#647) and what each step
// needs (#649). When the lock is taken and given back is in
// useWakeLock.spec.ts, how amounts are scaled in recipeScale.spec.ts.

let browser: ReturnType<typeof stubWakeLock>
let wrapper: VueWrapper

beforeEach(() => {
  localStorage.clear()
  browser = stubWakeLock()
})

afterEach(() => {
  wrapper.unmount()
  browser.restore()
  vi.restoreAllMocks()
})

async function mountSteps(
  locale: 'de' | 'en' = 'de',
  recipe: Partial<Recipe> = { steps: ['Zwiebel schneiden.'] },
  servings?: number,
) {
  const full = makeRecipe(recipe)
  wrapper = mount(RecipeSteps, {
    props: { recipe: full, servings: servings ?? full.servings },
    global: { plugins: [createAppI18n([locale], null)] },
    attachTo: document.body,
  })
  await flushPromises()
}

const screenSwitch = () => wrapper.get('[role="switch"]')

describe('RecipeSteps, the switch for the screen', () => {
  it.each([
    ['de', 'Bildschirm anlassen'],
    ['en', 'Keep screen on'],
  ] as const)('is off at first, in %s', async (locale, name) => {
    await mountSteps(locale)

    expect(screenSwitch().attributes('aria-label')).toBe(name)
    expect(screenSwitch().text().replaceAll('\u00ad', '')).toBe(name)
    expect(screenSwitch().attributes('aria-checked')).toBe('false')
    expect(browser.request).not.toHaveBeenCalled()
    // Not part of the heading, which names the section.
    expect(wrapper.get('h2').text()).not.toContain(name)
  })

  it('is missing where the browser cannot do it', async () => {
    browser.restore()
    await mountSteps()

    expect(wrapper.find('[role="switch"]').exists()).toBe(false)
  })

  it('keeps the screen on, and the next recipe starts the same way', async () => {
    await mountSteps()
    await screenSwitch().trigger('click')
    await flushPromises()
    expect(screenSwitch().attributes('aria-checked')).toBe('true')
    expect(browser.held()).toBe(1)

    wrapper.unmount()
    expect(browser.held()).toBe(0)

    await mountSteps()
    expect(screenSwitch().attributes('aria-checked')).toBe('true')
    expect(browser.held()).toBe(1)
  })

  it('stays off for the next recipe once switched off', async () => {
    localStorage.setItem(SCREEN_ON_STORAGE_KEY, 'on')
    await mountSteps()
    await screenSwitch().trigger('click')
    await flushPromises()
    expect(browser.held()).toBe(0)

    wrapper.unmount()
    await mountSteps()
    expect(screenSwitch().attributes('aria-checked')).toBe('false')
  })

  it('says it when the browser refuses, until a tap helps', async () => {
    localStorage.setItem(SCREEN_ON_STORAGE_KEY, 'on')
    browser.refuse()
    await mountSteps()
    expect(wrapper.get('[role="status"]').text()).toContain('Tippe einmal auf die Seite')

    browser.allow()
    await wrapper.get('.steps').trigger('click')
    await flushPromises()
    expect(wrapper.get('[role="status"]').text()).toBe('')
  })

  it('works without storage, only not remembered', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('blocked', 'SecurityError')
    })
    await mountSteps()

    await screenSwitch().trigger('click')
    await flushPromises()

    expect(browser.held()).toBe(1)
  })
})

function ing(
  name: string,
  step: number | null,
  more: Partial<RecipeIngredient> = {},
): RecipeIngredient {
  return {
    name,
    quantity: null,
    unit: null,
    note: null,
    optional: false,
    section: null,
    step,
    ...more,
  }
}

// Every case of the board "rezepte-kochen-mengen-faelle".
const soup: Partial<Recipe> = {
  servings: 4,
  steps: ['Andünsten.', 'Aufkochen.', 'Köcheln lassen.', 'Unterrühren.'],
  ingredients: [
    ing('Sahne', 4, { quantity: 100, unit: 'ml', optional: true }),
    ing('Baguette', null, { quantity: 1 }),
    ing('Zwiebel', 1, { quantity: 1, note: 'gewürfelt' }),
    ing('Knoblauch', 1, { quantity: 2, unit: 'clove', note: '2–3' }),
    ing('Tomaten', 2, { quantity: 2, unit: 'can' }),
    ing('Salz und Pfeffer', 2),
    ing('Basilikum', 4, { optional: true }),
  ],
}

// What each step shows and what a screen reader hears for it, null without.
const textOf = (selector: string) =>
  wrapper.findAll('.step').map((step) => {
    const found = step.findAll(selector)
    expect(found.length).toBeLessThanOrEqual(1)
    return found[0]?.element.textContent?.trim().replaceAll('\u00a0', ' ') ?? null
  })
const lines = () => textOf('.line')
const spoken = () => textOf('.spoken')

describe('RecipeSteps, what each step needs', () => {
  it('shows it below each step that needs something, in the order of the slip', async () => {
    await mountSteps('de', soup)

    expect(lines()).toEqual([
      '1 Zwiebel · 2–3 Zehen Knoblauch',
      '2 Dosen Tomaten · Salz und Pfeffer',
      null,
      '100 ml Sahne (optional) · Basilikum (optional)',
    ])
    // Only amounts stand out.
    expect(wrapper.findAll('.line b').map((b) => b.text())).toEqual([
      '1',
      '2–3 Zehen',
      '2 Dosen',
      '100 ml',
    ])
    // Neither a note nor what belongs to no step.
    expect(wrapper.text()).not.toContain('gewürfelt')
    expect(wrapper.text()).not.toContain('Baguette')
    expect(wrapper.find('.scaled').exists()).toBe(false)
  })

  it('reads it out once, as one text after the text of the step', async () => {
    await mountSteps('de', soup)

    expect(spoken()).toEqual([
      'Dafür: 1 Zwiebel, 2–3 Zehen Knoblauch',
      'Dafür: 2 Dosen Tomaten, Salz und Pfeffer',
      null,
      'Dafür: 100 ml Sahne (optional), Basilikum (optional)',
    ])
    expect(wrapper.findAll('.line').map((l) => l.attributes('aria-hidden'))).toEqual(
      Array(3).fill('true'),
    )
    expect(wrapper.findAll('.spoken *')).toHaveLength(0)
    const parts = wrapper.get('.step .body').findAll(':scope > *')
    expect(parts.map((p) => p.classes().at(-1))).toEqual(['text', 'spoken', 'line'])
  })

  it('follows the chosen servings and says so, without an announcement', async () => {
    await mountSteps('de', soup)
    await wrapper.setProps({ servings: 6 })

    expect(wrapper.get('.scaled').text()).toBe('Mengen für 6 statt 4 Portionen')
    expect(lines()).toEqual([
      '1½ Zwiebel · 3–5 Zehen Knoblauch',
      '3 Dosen Tomaten · Salz und Pfeffer',
      null,
      '150 ml Sahne (optional) · Basilikum (optional)',
    ])
    expect(spoken()[0]).toBe('Dafür: 1½ Zwiebel, 3–5 Zehen Knoblauch')
    for (const changed of wrapper.findAll('.scaled, .spoken')) {
      expect(changed.element.closest('[aria-live], [role="status"], [role="alert"]')).toBeNull()
    }

    await wrapper.setProps({ servings: 4 })
    expect(wrapper.find('.scaled').exists()).toBe(false)
  })

  it('writes an eighth as a fraction, also one that the servings make (#668)', async () => {
    const milk = [
      ing('Milch', 1, { quantity: 0.125, unit: 'l' }),
      ing('Sahne', 2, { quantity: 0.25, unit: 'l' }),
    ]
    await mountSteps('de', { servings: 4, steps: ['Verrühren.', 'Kühlen.'], ingredients: milk })
    expect(lines()).toEqual(['⅛ l Milch', '¼ l Sahne'])

    await wrapper.setProps({ servings: 2 })
    expect(lines()).toEqual(['0,06 l Milch', '⅛ l Sahne'])
  })

  it.each([
    ['de', 1, 3, 'Mengen für 3 statt 1 Portion'],
    ['de', 3, 1, 'Mengen für 1 statt 3 Portionen'],
    ['en', 1, 3, 'Amounts for 3 instead of 1 serving'],
    ['en', 3, 1, 'Amounts for 1 instead of 3 servings'],
  ] as const)('names the servings in %s, %i as %i', async (locale, from, to, text) => {
    await mountSteps(locale, { ...soup, servings: from }, to)

    expect(wrapper.get('.scaled').text()).toBe(text)
  })

  it.each<[string, Partial<Recipe>]>([
    ['a single step', { steps: ['Rühren.'], ingredients: [ing('Mehl', 1), ing('Salz', null)] }],
    [
      'all ingredients at one of several steps',
      { steps: ['Rühren.', 'Backen.'], ingredients: [ing('Mehl', 2), ing('Salz', null)] },
    ],
    ['ingredients of no step', { steps: ['Rühren.', 'Backen.'], ingredients: [ing('Mehl', null)] }],
  ])('shows nothing with %s, also for other servings', async (_, recipe) => {
    await mountSteps('de', { ...recipe, servings: 4 }, 6)

    expect(wrapper.findAll('.step').length).toBe(recipe.steps?.length)
    expect(wrapper.find('.line').exists()).toBe(false)
    expect(wrapper.find('.spoken').exists()).toBe(false)
    expect(wrapper.find('.scaled').exists()).toBe(false)
  })

  it('marks the names where the recipe is in another language than the app', async () => {
    await mountSteps('en', soup)

    expect(spoken()).toEqual([
      'For this step: 1 Zwiebel, 2–3 cloves Knoblauch',
      'For this step: 2 cans Tomaten, Salz und Pfeffer',
      null,
      'For this step: 100 ml Sahne (optional), Basilikum (optional)',
    ])
    expect(wrapper.findAll('.spoken [lang="de"]').map((name) => name.text())).toEqual([
      'Zwiebel',
      'Knoblauch',
      'Tomaten',
      'Salz und Pfeffer',
      'Sahne',
      'Basilikum',
    ])
  })
})
