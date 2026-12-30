import { describe, expect, it } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'

import { createAppI18n, type Locale } from '@/i18n'
import { makeRecipe } from '@/test/fixtures'
import type { Recipe, RecipeIngredient } from '@/types/api'

import RecipeSlip from '../RecipeSlip.vue'

function ing(name: string, more: Partial<RecipeIngredient> = {}): RecipeIngredient {
  return {
    name,
    quantity: null,
    unit: null,
    note: null,
    optional: false,
    section: null,
    step: null,
    ...more,
  }
}

// Starts with the servings of the recipe and keeps what the slip chooses, as
// the page does.
function mountSlip(recipe: Partial<Recipe>, locale: Locale = 'de') {
  const full = makeRecipe(recipe)
  const wrapper = mount(RecipeSlip, {
    props: {
      recipe: full,
      servings: full.servings,
      'onUpdate:servings': (servings: number) => wrapper.setProps({ servings }),
    },
    global: { plugins: [createAppI18n([locale], null)] },
  })
  return wrapper
}

const spoken = (w: VueWrapper) => w.findAll('.spoken').map((s) => s.text())
const amounts = (w: VueWrapper) => w.findAll('.quantity').map((s) => s.text())
const press = (w: VueWrapper, label: string) => w.get(`[aria-label="${label}"]`).trigger('click')

describe('RecipeSlip', () => {
  it('lists the ingredients under their steps, those of no step first, with their number', () => {
    const wrapper = mountSlip({
      steps: ['Schneiden.', 'Rühren.', 'Backen.'],
      ingredients: [
        ing('Mehl', { step: 3, quantity: 500, unit: 'g' }),
        ing('Salz'),
        ing('Eier', { step: 1, quantity: 2 }),
      ],
    })

    expect(wrapper.get('section').attributes('aria-labelledby')).toBe(
      wrapper.get('h2').attributes('id'),
    )
    // Step 2 needs nothing and has no heading.
    expect(wrapper.findAll('h3').map((h) => h.text())).toEqual(['Schritt 1', 'Schritt 3'])
    expect(spoken(wrapper)).toEqual(['Salz', 'Eier, 2', 'Mehl, 500 g'])
    expect(wrapper.get('.total').text()).toMatch(/^Summe\s+3 Zutaten$/)
  })

  it('is one list without headings when the recipe has a single step', () => {
    const wrapper = mountSlip({
      steps: ['Rühren.'],
      ingredients: [ing('Gurke', { step: 1, quantity: 1 }), ing('Brot'), ing('Dill', { step: 1 })],
    })

    expect(wrapper.find('h3').exists()).toBe(false)
    expect(wrapper.findAll('ul')).toHaveLength(1)
    expect(spoken(wrapper)).toEqual(['Brot', 'Gurke, 1', 'Dill'])
    expect(wrapper.get('.total').text()).toMatch(/3 Zutaten$/)
  })

  it('keeps the heading when all ingredients belong to one of several steps', () => {
    const wrapper = mountSlip({
      steps: ['Vorheizen.', 'Rühren.'],
      ingredients: [ing('Mehl', { step: 2 })],
    })

    expect(wrapper.findAll('h3').map((h) => h.text())).toEqual(['Schritt 2'])
  })

  it('has no empty list for a single step without ingredients', () => {
    expect(
      mountSlip({ steps: ['Rühren.'] })
        .find('ul')
        .exists(),
    ).toBe(false)
  })

  it('reads name, notes and amount in one go, the parts and the dots are only for the eye', () => {
    const wrapper = mountSlip({
      ingredients: [
        ing('Basilikum', { quantity: 1, unit: 'bunch', note: 'frisch', optional: true }),
      ],
    })

    const row = wrapper.get('.row')
    expect(row.get('.spoken').element.textContent).toBe('Basilikum, frisch, optional, 1 Bund')
    const shown = row.findAll(':scope > :not(.spoken)')
    expect(shown.map((s) => s.attributes('aria-hidden'))).toEqual(['true', 'true'])
    expect(row.get('.dots').text()).toBe('')
    expect(wrapper.get('.tape').attributes('aria-hidden')).toBe('true')
  })

  it('reads name and note in the language of the recipe, the rest in that of the app', () => {
    const wrapper = mountSlip({
      locale: 'en',
      ingredients: [
        ing('Basil', { quantity: 1, unit: 'bunch', note: 'fresh', optional: true }),
        ing('Salt'),
      ],
    })

    expect(wrapper.findAll('.spoken [lang="en"]').map((s) => s.text())).toEqual([
      'Basil, fresh',
      'Salt',
    ])
    expect(spoken(wrapper)).toEqual(['Basil, fresh, optional, 1 Bund', 'Salt'])
  })

  // The recipe says how its numbers are read, the app how they are shown.
  it.each<{ recipe: Locale; app: Locale; quantity: number; note: string; want: string[] }>([
    { recipe: 'de', app: 'en', quantity: 1, note: '1–1,250', want: ['1–1¼ kg', '2–2½ kg'] },
    { recipe: 'en', app: 'de', quantity: 1, note: '1–1.250', want: ['1–1¼ kg', '2–2½ kg'] },
    { recipe: 'de', app: 'en', quantity: 1, note: '1–1,2', want: ['1–1.2 kg', '2–2.4 kg'] },
    { recipe: 'en', app: 'de', quantity: 1, note: '1–1.2', want: ['1–1,2 kg', '2–2,4 kg'] },
    {
      recipe: 'de',
      app: 'en',
      quantity: 500,
      note: '500–1.000',
      want: ['500–1000 kg', '1000–2000 kg'],
    },
    {
      recipe: 'en',
      app: 'de',
      quantity: 500,
      note: '500–1,000',
      want: ['500–1000 kg', '1000–2000 kg'],
    },
  ])(
    'reads the range $note of a recipe in $recipe the same with the app in $app',
    async ({ recipe, app, quantity, note, want }) => {
      const wrapper = mountSlip(
        { locale: recipe, servings: 1, ingredients: [ing('Mehl', { quantity, unit: 'kg', note })] },
        app,
      )

      expect(amounts(wrapper)).toEqual([want[0]])
      await press(wrapper, app === 'de' ? 'Eine Portion mehr' : 'One serving more')
      expect(amounts(wrapper)).toEqual([want[1]])
    },
  )

  it('has no dots without an amount', () => {
    const wrapper = mountSlip({ ingredients: [ing('Salz und Pfeffer')] })

    expect(spoken(wrapper)).toEqual(['Salz und Pfeffer'])
    expect(wrapper.find('.dots').exists()).toBe(false)
  })

  it('scales the amounts and announces only the number', async () => {
    const wrapper = mountSlip({
      servings: 4,
      ingredients: [
        ing('Salz'),
        ing('Linsen', { quantity: 250, unit: 'g' }),
        ing('Zwiebel', { quantity: 1 }),
      ],
    })
    expect(wrapper.get('.servings').text()).toBe('für 4 Portionen')

    await press(wrapper, 'Eine Portion weniger')
    expect(amounts(wrapper)).toEqual(['188 g', '¾'])
    expect(wrapper.get('.servings').text()).toBe('für 3 statt 4 Portionen')

    const live = wrapper.findAll('[aria-live], [role="status"]')
    expect(live.map((l) => l.text())).toEqual(['3'])

    await press(wrapper, 'Eine Portion mehr')
    expect(amounts(wrapper)).toEqual(['250 g', '1'])
    expect(wrapper.get('.servings').text()).toBe('für 4 Portionen')
  })

  it.each([
    [4, 'Eine Portion weniger', 3, 'für 1 statt 4 Portionen'],
    [1, 'Eine Portion mehr', 3, 'für 4 statt 1 Portion'],
  ])(
    'names the servings of a recipe for %i in the right number',
    async (from, label, times, text) => {
      const wrapper = mountSlip({ servings: from, ingredients: [ing('Ei', { quantity: 1 })] })

      for (let i = 0; i < times; i++) await press(wrapper, label)
      expect(wrapper.get('.servings').text()).toBe(text)
    },
  )

  it('stays between 1 and 100 servings', async () => {
    const wrapper = mountSlip({ servings: 1, ingredients: [ing('Ei', { quantity: 1 })] })

    await press(wrapper, 'Eine Portion weniger')
    expect(wrapper.get('.servings').text()).toBe('für 1 Portion')

    await wrapper.setProps({
      recipe: makeRecipe({ servings: 100, ingredients: [ing('Ei')] }),
      servings: 100,
    })
    await press(wrapper, 'Eine Portion mehr')
    expect(wrapper.get('.servings').text()).toBe('für 100 Portionen')
  })

  it('shows the amounts for the servings the page says and only asks for others', async () => {
    const wrapper = mount(RecipeSlip, {
      props: {
        recipe: makeRecipe({ servings: 4, ingredients: [ing('Linsen', { quantity: 250 })] }),
        servings: 8,
        // A page that does not follow: the slip has no number of its own.
        'onUpdate:servings': () => {},
      },
      global: { plugins: [createAppI18n(['de'], null)] },
    })
    expect(amounts(wrapper)).toEqual(['500'])
    expect(wrapper.get('.servings').text()).toBe('für 8 statt 4 Portionen')

    await press(wrapper, 'Eine Portion mehr')

    expect(wrapper.emitted('update:servings')).toEqual([[9]])
    expect(amounts(wrapper)).toEqual(['500'])
  })

  it('shows a range as the amount and scales both ends', async () => {
    const wrapper = mountSlip({
      servings: 2,
      ingredients: [ing('Äpfel', { quantity: 2, unit: 'piece', note: '2–3, geschält' })],
    })
    expect(spoken(wrapper)).toEqual(['Äpfel, geschält, 2–3'])

    await press(wrapper, 'Eine Portion mehr')
    await press(wrapper, 'Eine Portion mehr')

    expect(amounts(wrapper)).toEqual(['4–6'])
    expect(wrapper.get('.note').text()).toBe('geschält')
  })

  it('has nothing to count without ingredients', () => {
    const wrapper = mountSlip({ servings: 2 })

    expect(wrapper.get('.servings').text()).toBe('für 2 Portionen')
    expect(wrapper.find('[role="group"]').exists()).toBe(false)
    expect(wrapper.get('.total').text()).toMatch(/^Summe\s+keine Zutaten$/)
  })

  it('speaks English', async () => {
    const wrapper = mountSlip(
      {
        servings: 2,
        steps: ['Mix.', 'Bake.'],
        ingredients: [ing('Milk', { quantity: 1.2, unit: 'l', step: 1 })],
      },
      'en',
    )
    await press(wrapper, 'One serving more')

    expect(wrapper.get('h2').text()).toBe('Ingredients')
    expect(wrapper.get('h3').text()).toBe('Step 1')
    expect(wrapper.get('.servings').text()).toBe('serves 3 instead of 2')
    expect(spoken(wrapper)).toEqual(['Milk, 1.8 l'])
    expect(wrapper.get('.total').text()).toMatch(/^Total\s+1 ingredient$/)
  })
})
