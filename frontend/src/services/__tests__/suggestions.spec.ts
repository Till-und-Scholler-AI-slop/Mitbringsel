import { describe, expect, it } from 'vitest'

import { makeSuggestion } from '@/test/fixtures'
import type { ItemSuggestion } from '@/types/api'

import {
  deriveQuickAddQuery,
  matchSuggestions,
  normalizeForSearch,
  resolveQuickAddSelection,
  suggestionHistoryKey,
  suggestionScore,
} from '../suggestions'

const NOW = Date.parse('2026-06-01T12:00:00Z')

function daysAgo(days: number): string {
  return new Date(NOW - days * 86_400_000).toISOString()
}

function sug(id: string, name: string, overrides: Partial<ItemSuggestion> = {}): ItemSuggestion {
  return makeSuggestion({
    id,
    name,
    quantity: null,
    unit: null,
    useCount: 1,
    lastUsedAt: daysAgo(0),
    ...overrides,
  })
}

describe('normalizeForSearch', () => {
  it.each([
    ['Äpfel', 'de', 'apfel'],
    ['Öl', 'de', 'ol'],
    ['Müsli', 'de', 'musli'],
    ['Crème fraîche', 'de', 'creme fraiche'],
    ['Süßkartoffel', 'de', 'susskartoffel'],
    ['GROẞES BROT', 'de', 'grosses brot'],
    ['  Bio   Milch  ', 'de', 'bio milch'],
  ])('normalizes %s (%s) to %s', (input, locale, expected) => {
    expect(normalizeForSearch(input, locale)).toBe(expected)
  })
})

describe('suggestionHistoryKey', () => {
  it.each([
    ['  Hafer   Milch  ', 'hafer milch'],
    ['Äpfel', 'äpfel'],
    ['A\u0308pfel', 'äpfel'], // NFD -> NFC
    ['Süßkartoffel', 'süßkartoffel'],
  ])('normalizes %s to %s', (input, expected) => {
    expect(suggestionHistoryKey(input)).toBe(expected)
  })
})

describe('suggestionScore', () => {
  it('decays frequency by recency with a 60-day half-life', () => {
    expect(suggestionScore({ useCount: 10, lastUsedAt: daysAgo(0) }, NOW)).toBeCloseTo(10)
    expect(suggestionScore({ useCount: 10, lastUsedAt: daysAgo(60) }, NOW)).toBeCloseTo(5)
    expect(suggestionScore({ useCount: 10, lastUsedAt: daysAgo(180) }, NOW)).toBeCloseTo(2.5)
  })

  it('clamps future timestamps to 0 days', () => {
    const future = new Date(NOW + 86_400_000).toISOString()
    expect(suggestionScore({ useCount: 4, lastUsedAt: future }, NOW)).toBeCloseTo(4)
  })
})

describe('matchSuggestions', () => {
  it('returns empty for empty or whitespace-only queries', () => {
    const list = [sug('1', 'Milch'), sug('2', 'Mehl')]
    expect(matchSuggestions(list, '', { now: NOW })).toEqual([])
    expect(matchSuggestions(list, '   ', { now: NOW })).toEqual([])
  })

  it('matches starting at 1 character', () => {
    const list = [sug('1', 'Milch'), sug('2', 'Brot')]
    const results = matchSuggestions(list, 'm', { now: NOW })
    expect(results.map((r) => r.suggestion.name)).toEqual(['Milch'])
  })

  it('ranks prefix before word start before substring regardless of score', () => {
    const list = [
      sug('sub', 'Hafermilch', { useCount: 100, lastUsedAt: daysAgo(0) }),
      sug('word-space', 'Frische Milch', { useCount: 50, lastUsedAt: daysAgo(0) }),
      sug('word-hyphen', 'Bio-Milch', { useCount: 40, lastUsedAt: daysAgo(0) }),
      sug('prefix', 'Milch', { useCount: 1, lastUsedAt: daysAgo(300) }),
    ]

    const results = matchSuggestions(list, 'milch', { now: NOW })

    expect(results.map((r) => r.suggestion.id)).toEqual([
      'prefix',
      'word-space',
      'word-hyphen',
      'sub',
    ])
  })

  it('matches umlauts, accents and ß/ss fault-tolerantly', () => {
    const list = [
      sug('1', 'Äpfel'),
      sug('2', 'Süßkartoffel'),
      sug('3', 'Crème fraîche'),
      sug('4', 'Weißbrot'),
      sug('5', 'Müsli'),
    ]

    expect(matchSuggestions(list, 'apf', { now: NOW }).map((r) => r.suggestion.name)).toEqual([
      'Äpfel',
    ])
    expect(matchSuggestions(list, 'suss', { now: NOW }).map((r) => r.suggestion.name)).toEqual([
      'Süßkartoffel',
    ])
    expect(matchSuggestions(list, 'weiß', { now: NOW }).map((r) => r.suggestion.name)).toEqual([
      'Weißbrot',
    ])
    expect(matchSuggestions(list, 'weiss', { now: NOW }).map((r) => r.suggestion.name)).toEqual([
      'Weißbrot',
    ])
    expect(matchSuggestions(list, 'creme', { now: NOW }).map((r) => r.suggestion.name)).toEqual([
      'Crème fraîche',
    ])
    expect(matchSuggestions(list, 'mus', { now: NOW }).map((r) => r.suggestion.name)).toEqual([
      'Müsli',
    ])
  })

  it('ranks within a tier by score, then lastUsedAt DESC, then localeCompare', () => {
    const list = [
      // score = 4 / (1 + 60/60) = 2.0, older
      sug('tie-old', 'Mehl A', { useCount: 4, lastUsedAt: daysAgo(60) }),
      // score = 2 / (1 + 0/60) = 2.0, newer -> wins tie over tie-old
      sug('tie-new-b', 'Mehl B', { useCount: 2, lastUsedAt: daysAgo(0) }),
      // exact same score and lastUsedAt -> alphabetical tie-breaker ('Mehl A2' < 'Mehl B')
      sug('tie-new-a', 'Mehl A2', { useCount: 2, lastUsedAt: daysAgo(0) }),
      // highest score = 5
      sug('top', 'Mehl Typ 405', { useCount: 5, lastUsedAt: daysAgo(0) }),
    ]

    const results = matchSuggestions(list, 'mehl', { now: NOW, locale: 'de' })

    expect(results.map((r) => r.suggestion.id)).toEqual([
      'top',
      'tie-new-a',
      'tie-new-b',
      'tie-old',
    ])
  })

  it('marks open items already on the list and sorts them to the back', () => {
    const list = [
      sug('1', 'Milch', { useCount: 50 }),
      sug('2', 'Mineralwasser', { useCount: 5 }),
      sug('3', 'Hafermilch', { useCount: 10 }),
    ]

    const results = matchSuggestions(list, 'mi', {
      now: NOW,
      openItemNames: ['  milch  '],
    })

    expect(results).toEqual([
      { suggestion: list[1], onList: false },
      { suggestion: list[2], onList: false },
      { suggestion: list[0], onList: true },
    ])
  })

  it('limits results to 5 by default and respects a custom limit', () => {
    const list = Array.from({ length: 8 }, (_, i) =>
      sug(`s${i}`, `Apfel ${i}`, { useCount: 10 - i }),
    )

    expect(matchSuggestions(list, 'apfel', { now: NOW })).toHaveLength(5)
    expect(matchSuggestions(list, 'apfel', { now: NOW, limit: 3 })).toHaveLength(3)
    expect(matchSuggestions(list, 'apfel', { now: NOW, limit: 0 })).toEqual([])
  })
})

describe('deriveQuickAddQuery and resolveQuickAddSelection', () => {
  it.each([
    {
      name: 'empty input',
      input: '   ',
      sep: ',' as const,
      keptAsName: false,
      expected: { query: '' },
    },
    {
      name: 'plain name without quantity',
      input: 'mi',
      sep: ',' as const,
      keptAsName: false,
      expected: { query: 'mi' },
    },
    {
      name: 'quantity and unit before name fragment',
      input: '2 kg me',
      sep: ',' as const,
      keptAsName: false,
      expected: { query: 'me', typedQuantity: 2, typedUnit: 'kg' },
    },
    {
      name: 'decimal quantity with comma separator',
      input: '1,5 l hafer',
      sep: ',' as const,
      keptAsName: false,
      expected: { query: 'hafer', typedQuantity: 1.5, typedUnit: 'l' },
    },
    {
      name: 'decimal quantity with dot separator',
      input: '0.5 kg meh',
      sep: '.' as const,
      keptAsName: false,
      expected: { query: 'meh', typedQuantity: 0.5, typedUnit: 'kg' },
    },
    {
      name: 'quantity without unit',
      input: '3 äp',
      sep: ',' as const,
      keptAsName: false,
      expected: { query: 'äp', typedQuantity: 3 },
    },
    {
      name: 'unit without item name stays plain text',
      input: '500 g',
      sep: ',' as const,
      keptAsName: false,
      expected: { query: '500 g' },
    },
    {
      name: 'keptAsName ignores parsed quantity and unit',
      input: '2 kg me',
      sep: ',' as const,
      keptAsName: true,
      expected: { query: '2 kg me' },
    },
    {
      name: 'number attached to name stays plain name',
      input: '7Up',
      sep: ',' as const,
      keptAsName: false,
      expected: { query: '7Up' },
    },
  ])('derives query for $name', ({ input, sep, keptAsName, expected }) => {
    expect(deriveQuickAddQuery(input, sep, keptAsName)).toEqual(expected)
  })

  it('lets user-typed quantity and unit win over remembered values', () => {
    const suggestion = sug('1', 'Mehl', { quantity: 500, unit: 'g' })
    const query = deriveQuickAddQuery('2 kg me', ',')

    expect(resolveQuickAddSelection(suggestion, query)).toEqual({
      name: 'Mehl',
      quantity: 2,
      unit: 'kg',
    })
  })

  it('clears remembered unit when user types a quantity without unit', () => {
    const suggestion = sug('1', 'Äpfel', { quantity: 1, unit: 'kg' })
    const query = deriveQuickAddQuery('4 äp', ',')

    expect(resolveQuickAddSelection(suggestion, query)).toEqual({
      name: 'Äpfel',
      quantity: 4,
      unit: null,
    })
  })

  it('uses remembered quantity and unit when the user typed no quantity', () => {
    const suggestion = sug('1', 'Hafermilch', { quantity: 2, unit: 'l' })
    const query = deriveQuickAddQuery('hafer', ',')

    expect(resolveQuickAddSelection(suggestion, query)).toEqual({
      name: 'Hafermilch',
      quantity: 2,
      unit: 'l',
    })
  })

  it('never returns a unit without a quantity', () => {
    const suggestion = sug('1', 'Salz', { quantity: null, unit: 'g' })
    const query = deriveQuickAddQuery('sal', ',')

    expect(resolveQuickAddSelection(suggestion, query)).toEqual({
      name: 'Salz',
      quantity: null,
      unit: null,
    })
  })
})
