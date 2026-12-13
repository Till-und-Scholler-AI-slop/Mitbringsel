import { describe, expect, it } from 'vitest'
import { mount } from '@vue/test-utils'

import { createAppI18n } from '@/i18n'
import type { RankedSuggestion } from '@/services/suggestions'
import { makeSuggestion } from '@/test/fixtures'
import type { ItemSuggestion } from '@/types/api'

import ItemSuggestions from '../ItemSuggestions.vue'

function mountPopover(
  suggestions: RankedSuggestion[],
  extra: Partial<{
    activeIndex: number
    placement: 'above' | 'below'
    floating: boolean
    showQuantity: boolean
    canForget: (s: ItemSuggestion) => boolean
    forgettingIds: ReadonlySet<string>
  }> = {},
) {
  return mount(ItemSuggestions, {
    props: {
      suggestions,
      activeIndex: -1,
      listboxId: 'lb-1',
      optionId: (index: number) => `lb-1-option-${index}`,
      ...extra,
    },
    global: { plugins: [createAppI18n(['de'], null)] },
  })
}

describe('ItemSuggestions', () => {
  it('renders ARIA listbox, options, quantity pills and on-list badge', () => {
    const entries: RankedSuggestion[] = [
      {
        suggestion: makeSuggestion({ id: 's1', name: 'Mehl', quantity: 500, unit: 'g' }),
        onList: false,
      },
      {
        suggestion: makeSuggestion({ id: 's2', name: 'Milch', quantity: 1.5, unit: 'l' }),
        onList: true,
      },
    ]
    const wrapper = mountPopover(entries, { activeIndex: 0 })

    const listbox = wrapper.get('[role="listbox"]')
    expect(listbox.attributes('id')).toBe('lb-1')
    expect(listbox.attributes('aria-label')).toBe('Vorschläge aus früheren Einkäufen')

    const options = wrapper.findAll('[role="option"]')
    expect(options).toHaveLength(2)
    expect(options[0]!.attributes('id')).toBe('lb-1-option-0')
    expect(options[0]!.attributes('aria-selected')).toBe('true')
    expect(options[0]!.get('.name').text()).toBe('Mehl')
    expect(options[0]!.get('.qty').text()).toBe('500 g')
    expect(options[0]!.find('.on-list').exists()).toBe(false)

    expect(options[1]!.attributes('id')).toBe('lb-1-option-1')
    expect(options[1]!.attributes('aria-selected')).toBe('false')
    expect(options[1]!.get('.name').text()).toBe('Milch')
    expect(options[1]!.get('.qty').text()).toBe('1,5 l')
    expect(options[1]!.get('.on-list').text()).toBe('Auf der Liste')
  })

  it('hides quantity pills when showQuantity is false', () => {
    const entries: RankedSuggestion[] = [
      {
        suggestion: makeSuggestion({ id: 's1', name: 'Mehl', quantity: 500, unit: 'g' }),
        onList: false,
      },
    ]
    const wrapper = mountPopover(entries, { showQuantity: false })

    expect(wrapper.find('.qty').exists()).toBe(false)
  })

  it('places the forget button as a sibling next to role="option" and respects canForget', async () => {
    const serverEntry = makeSuggestion({ id: 's-server', name: 'Hafermilch' })
    const localEntry = makeSuggestion({ id: 's-local', name: 'Hefe' })
    const wrapper = mountPopover(
      [
        { suggestion: serverEntry, onList: false },
        { suggestion: localEntry, onList: false },
      ],
      { canForget: (s) => s.id === 's-server' },
    )

    const rows = wrapper.findAll('li[role="presentation"]')
    expect(rows).toHaveLength(2)

    const forgetButtons = wrapper.findAll('button.forget')
    expect(forgetButtons).toHaveLength(1)
    expect(forgetButtons[0]!.attributes('aria-hidden')).toBe('true')
    expect(forgetButtons[0]!.attributes('tabindex')).toBe('-1')
    expect(forgetButtons[0]!.attributes('aria-label')).toBe('Vorschlag „Hafermilch“ entfernen')
    // Must be a sibling of role="option", not nested inside it.
    expect(rows[0]!.get('[role="option"]').find('button.forget').exists()).toBe(false)

    await forgetButtons[0]!.trigger('click')
    expect(wrapper.emitted('forget')).toEqual([[serverEntry]])
    expect(wrapper.emitted('select')).toBeUndefined()
  })

  it('disables forget button while in flight and emits select on option click', async () => {
    const entry = makeSuggestion({ id: 's1', name: 'Butter' })
    const wrapper = mountPopover([{ suggestion: entry, onList: false }], {
      canForget: () => true,
      forgettingIds: new Set(['s1']),
    })

    expect(wrapper.get('button.forget').attributes('disabled')).toBeDefined()

    await wrapper.get('[role="option"]').trigger('click')
    expect(wrapper.emitted('select')).toEqual([[entry]])
  })

  it('applies placement classes when floating and omits them when parent positions it', () => {
    const entries: RankedSuggestion[] = [{ suggestion: makeSuggestion(), onList: false }]

    const above = mountPopover(entries, { placement: 'above' })
    expect(above.get('ul').classes()).toContain('suggestions--floating')
    expect(above.get('ul').classes()).toContain('suggestions--above')

    const nonFloating = mountPopover(entries, { floating: false })
    expect(nonFloating.get('ul').classes()).not.toContain('suggestions--floating')
  })
})
