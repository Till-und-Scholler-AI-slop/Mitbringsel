import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import type { RecipeIngredientInput } from '@/types/api'

import IngredientRow from '../IngredientRow.vue'

function mountRow(more: Partial<RecipeIngredientInput>) {
  const ingredient: RecipeIngredientInput = {
    name: 'Gemüsebrühe',
    quantity: 400,
    unit: 'ml',
    note: null,
    optional: false,
    section: null,
    step: 1,
    ...more,
  }
  return mount(IngredientRow, {
    props: { ingredient, correcting: false },
    global: { plugins: [createAppI18n(['de'], null)] },
  })
}

// The text of the name as it shows, with runs of white space as one space.
const nameText = (w: ReturnType<typeof mountRow>) => w.get('.name').text().replace(/\s+/g, ' ')

describe('IngredientRow', () => {
  it.each([
    { more: {}, want: 'Gemüsebrühe' },
    { more: { note: 'heiß' }, want: 'Gemüsebrühe heiß' },
    { more: { optional: true }, want: 'Gemüsebrühe optional' },
    // As on the reading page: "heiß, optional", not "heißoptional" (#400).
    { more: { note: 'heiß', optional: true }, want: 'Gemüsebrühe heiß, optional' },
  ])('shows the name with $more', ({ more, want }) => {
    const wrapper = mountRow(more)

    expect(wrapper.get('.quantity').text()).toBe('400 ml')
    expect(nameText(wrapper)).toBe(want)
  })

  it.each([
    [0.333, 'tsp', '⅓ TL'],
    [1.333, 'can', '1⅓ Dosen'],
    [0.125, 'l', '⅛ l'],
  ] as const)('shows %d %s as "%s", also to a screen reader', (quantity, unit, want) => {
    const wrapper = mountRow({ quantity, unit })

    expect(wrapper.get('.quantity').text()).toBe(want)
    expect(wrapper.get('.edit').attributes('aria-label')).toContain(`${want} Gemüsebrühe`)
  })
})
