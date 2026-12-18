import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import { emptyRecipeContent } from '@/services/recipeContent'
import type { RecipeContent, RecipeIngredientInput } from '@/types/api'

import IngredientSlip from '../IngredientSlip.vue'

function ing(name: string, step: number | null, more: Partial<RecipeIngredientInput> = {}) {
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

function mountSlip(
  content: Partial<RecipeContent>,
  opts: { heading?: boolean; locale?: 'de' | 'en' } = {},
) {
  return mount(IngredientSlip, {
    props: { content: { ...emptyRecipeContent(), ...content }, heading: opts.heading },
    global: { plugins: [createAppI18n([opts.locale ?? 'de'], null)] },
  })
}

const rows = (w: ReturnType<typeof mountSlip>) =>
  w
    .findAll('.row')
    .map((r) => [r.get('.quantity').text(), r.get('.name').text().replace(/\s+/g, ' ')])

describe('IngredientSlip', () => {
  it('lists the ingredients under the first step that needs them and adds the same ones up', () => {
    const wrapper = mountSlip({
      servings: 2,
      steps: ['A', 'B', 'C'],
      ingredients: [
        ing('Zwiebel', 1, { quantity: 1 }),
        ing('Kokosmilch', 1, { quantity: 0.5, unit: 'can', note: 'gekühlt' }),
        ing('Linsen', 2, { quantity: 250, unit: 'g' }),
        ing('Zwiebel', 3, { quantity: 2 }),
        ing('Salz', 3, { optional: true }),
      ],
    })

    expect(wrapper.findAll('.step').map((s) => s.text())).toEqual([
      'Schritt 1',
      'Schritt 2',
      'Schritt 3',
    ])
    expect(rows(wrapper)).toEqual([
      ['3', 'Zwiebel · auch Schritt 3'],
      ['½ Dose', 'Kokosmilch gekühlt'],
      ['250 g', 'Linsen'],
      ['', 'Salz optional'],
    ])
    expect(wrapper.get('.tally').text()).toBe('4 · für 2')
    // Without `heading` the sheet names the slip.
    expect(wrapper.find('h3').exists()).toBe(false)
  })

  it('asks for a step by its index when "ändern" is tapped', async () => {
    const wrapper = mountSlip({ steps: ['A', 'B'], ingredients: [ing('Öl', 2)] })

    await wrapper.get('button[aria-label="Zutaten von Schritt 2 ändern"]').trigger('click')

    expect(wrapper.emitted('change')).toEqual([[1]])
  })

  it('names itself with `heading` and says when it is empty', () => {
    const wrapper = mountSlip({}, { heading: true })

    expect(wrapper.get('h3').text()).toBe('Dein Zutaten-Zettel')
    expect(wrapper.get('.empty').text()).toContain('Noch leer.')
    expect(wrapper.find('.row').exists()).toBe(false)
  })

  it('shows ingredients without a step without a step heading', () => {
    const wrapper = mountSlip({
      steps: [''],
      ingredients: [ing('Mehl', null, { quantity: 500, unit: 'g' })],
    })

    expect(wrapper.find('.step').exists()).toBe(false)
    expect(rows(wrapper)).toEqual([['500 g', 'Mehl']])
  })

  it('speaks English', () => {
    const wrapper = mountSlip(
      {
        steps: ['A', 'B'],
        ingredients: [
          ing('oil', 1, { quantity: 1.5, unit: 'tbsp' }),
          ing('oil', 2, { quantity: 1, unit: 'tbsp' }),
        ],
      },
      { locale: 'en' },
    )

    expect(rows(wrapper)).toEqual([['2½ tbsp', 'oil · also step 2']])
    expect(wrapper.get('.tally').text()).toBe('1 · serves 4')
  })
})
