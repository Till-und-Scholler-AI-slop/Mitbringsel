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
    anchor: HTMLElement | null
    compact: boolean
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

  it('floats fixed next to an anchor and stays in flow without one', () => {
    const entries: RankedSuggestion[] = [{ suggestion: makeSuggestion(), onList: false }]
    const anchor = document.createElement('div')
    document.body.append(anchor)

    // jsdom has no Popover API: the fallback with position: fixed.
    const anchored = mountPopover(entries, { anchor })
    const root = anchored.get('.suggestions')
    expect(root.classes()).toEqual(
      expect.arrayContaining(['suggestions--anchored', 'suggestions--fixed', 'suggestions--below']),
    )
    expect(root.attributes('popover')).toBeUndefined()

    const inFlow = mountPopover(entries)
    expect(inFlow.get('.suggestions').classes()).not.toContain('suggestions--anchored')
    anchor.remove()
  })

  it('highlights the matched range as text in <b>', () => {
    const wrapper = mountPopover([
      {
        suggestion: makeSuggestion({ id: 's1', name: 'Parmesan' }),
        onList: false,
        match: { start: 3, end: 5 },
      },
    ])

    const name = wrapper.get('.name')
    expect(name.text()).toBe('Parmesan')
    expect(name.get('b').text()).toBe('me')
    expect(name.classes()).not.toContain('name--plain')
  })

  it('renders names literally, never as HTML', () => {
    const wrapper = mountPopover([
      {
        suggestion: makeSuggestion({ id: 's1', name: '<i>x</i> Brot' }),
        onList: false,
        match: { start: 9, end: 11 },
      },
    ])

    const name = wrapper.get('.name')
    expect(name.find('i').exists()).toBe(false)
    expect(name.text()).toBe('<i>x</i> Brot')
    expect(name.get('b').text()).toBe('Br')
  })

  it('renders names without a match plain and bold', () => {
    const wrapper = mountPopover([
      { suggestion: makeSuggestion({ id: 's1', name: 'Milch' }), onList: false },
    ])

    const name = wrapper.get('.name')
    expect(name.find('b').exists()).toBe(false)
    expect(name.classes()).toContain('name--plain')
  })

  it('marks the active row and the compact variant', () => {
    const entries: RankedSuggestion[] = [
      { suggestion: makeSuggestion({ id: 's1', name: 'Milch' }), onList: false },
      { suggestion: makeSuggestion({ id: 's2', name: 'Mehl' }), onList: false },
    ]
    const wrapper = mountPopover(entries, { activeIndex: 1, compact: true })

    const options = wrapper.findAll('[role="option"]')
    expect(options.map((option) => option.attributes('aria-selected'))).toEqual(['false', 'true'])
    expect(wrapper.get('.suggestions').classes()).toContain('suggestions--compact')
  })

  it('puts the divider class only on the first on-list row', () => {
    const entries: RankedSuggestion[] = [
      { suggestion: makeSuggestion({ id: 's1', name: 'Milch' }), onList: false },
      { suggestion: makeSuggestion({ id: 's2', name: 'Mehl' }), onList: true },
      { suggestion: makeSuggestion({ id: 's3', name: 'Mais' }), onList: true },
    ]
    const wrapper = mountPopover(entries)

    const rows = wrapper.findAll('li.row')
    expect(rows.map((row) => row.classes().includes('row--first-on-list'))).toEqual([
      false,
      true,
      false,
    ])
    // The divider is drawn by the row; the listbox holds only the rows.
    expect(wrapper.get('[role="listbox"]').findAll('li')).toHaveLength(3)
  })

  it('omits the forget button and keeps right padding when canForget is false', () => {
    const wrapper = mountPopover(
      [{ suggestion: makeSuggestion({ id: 's1', name: 'Milch' }), onList: false }],
      { canForget: () => false },
    )

    expect(wrapper.find('button.forget').exists()).toBe(false)
    expect(wrapper.get('li.row').classes()).toContain('row--no-forget')
  })

  it('shows the key-hint footer hidden from screen readers, but not when compact', () => {
    const entries: RankedSuggestion[] = [{ suggestion: makeSuggestion(), onList: false }]

    const regular = mountPopover(entries)
    const keys = regular.get('.keys')
    expect(keys.attributes('aria-hidden')).toBe('true')
    expect(keys.text()).toContain('auswählen')
    expect(keys.text()).toContain('Enter ↵')
    expect(keys.text()).toContain('übernehmen')
    expect(keys.text()).toContain('Esc')
    expect(keys.text()).toContain('schließen')
    // Outside the listbox, so it is not read as an option.
    expect(regular.get('[role="listbox"]').find('.keys').exists()).toBe(false)

    const compact = mountPopover(entries, { compact: true })
    expect(compact.find('.keys').exists()).toBe(false)
  })
})
