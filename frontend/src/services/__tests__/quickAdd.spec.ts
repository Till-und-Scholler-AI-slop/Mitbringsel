import { describe, expect, it } from 'vitest'

import { ITEM_QUANTITY_MAX } from '@/services/itemForm'

import { decimalSeparatorFor, parseQuickAdd, type DecimalSeparator } from '../quickAdd'

describe('decimalSeparatorFor', () => {
  it.each([
    ['de', ','],
    ['de-AT', ','],
    ['en', '.'],
    ['en-US', '.'],
  ] as const)('%s uses %j', (locale, want) => {
    expect(decimalSeparatorFor(locale)).toBe(want)
  })
})

describe('parseQuickAdd', () => {
  it.each([
    // Plain names without leading quantity
    ['', ',', { name: '' }],
    ['   ', ',', { name: '' }],
    ['Hafermilch', ',', { name: 'Hafermilch' }],
    ['  Tomaten  ', ',', { name: 'Tomaten' }],

    // Space after number is required
    ['7Up', ',', { name: '7Up' }],
    ['500g Mehl', ',', { name: '500g Mehl' }],
    ['4711', ',', { name: '4711' }],
    ['1.5l Milk', '.', { name: '1.5l Milk' }],
    ['2x Äpfel', ',', { name: '2x Äpfel' }],

    // Prototype properties must not match unit aliases
    ['2 constructor Mehl', ',', { name: 'constructor Mehl', quantity: 2 }],
    ['2 constructor', ',', { name: 'constructor', quantity: 2 }],

    // Quantity without unit
    ['7 Äpfel', ',', { name: 'Äpfel', quantity: 7 }],
    ['  7   große Äpfel  ', ',', { name: 'große Äpfel', quantity: 7 }],
    ['7 Up', ',', { name: 'Up', quantity: 7 }],

    // Multiplier x / ×
    ['2 x Äpfel', ',', { name: 'Äpfel', quantity: 2 }],
    ['2 X Äpfel', ',', { name: 'Äpfel', quantity: 2 }],
    ['3 × Brötchen', ',', { name: 'Brötchen', quantity: 3 }],
    ['2 x', ',', { name: '2 x' }],
    ['2 ×', ',', { name: '2 ×' }],
    ['2 x 500 g Mehl', ',', { name: '500 g Mehl', quantity: 2 }],

    // German decimal separator (strict)
    ['1,5 l Milch', ',', { name: 'Milch', quantity: 1.5, unit: 'l' }],
    [',5 kg Tomaten', ',', { name: 'Tomaten', quantity: 0.5, unit: 'kg' }],
    ['1.5 l Milch', ',', { name: '1.5 l Milch' }],
    ['1. Hilfe', ',', { name: '1. Hilfe' }],
    ['2, Äpfel', ',', { name: '2, Äpfel' }],

    // English decimal separator (strict)
    ['1.5 l Milk', '.', { name: 'Milk', quantity: 1.5, unit: 'l' }],
    ['.5 kg Flour', '.', { name: 'Flour', quantity: 0.5, unit: 'kg' }],
    ['1,5 l Milk', '.', { name: '1,5 l Milk' }],
    ['2. Apples', '.', { name: '2. Apples' }],

    // All recognized units and spellings (including NBSP and NFD Unicode)
    ['500 g Mehl', ',', { name: 'Mehl', quantity: 500, unit: 'g' }],
    ['250 G Zucker', ',', { name: 'Zucker', quantity: 250, unit: 'g' }],
    ['200 Gramm Butter', ',', { name: 'Butter', quantity: 200, unit: 'g' }],
    ['100 grams Cocoa', '.', { name: 'Cocoa', quantity: 100, unit: 'g' }],
    ['2 kg Kartoffeln', ',', { name: 'Kartoffeln', quantity: 2, unit: 'kg' }],
    ['1,5 Kilo Äpfel', ',', { name: 'Äpfel', quantity: 1.5, unit: 'kg' }],
    ['250 ml Sahne', ',', { name: 'Sahne', quantity: 250, unit: 'ml' }],
    ['500 milliliters Water', '.', { name: 'Water', quantity: 500, unit: 'ml' }],
    ['2 l Apfelsaft', ',', { name: 'Apfelsaft', quantity: 2, unit: 'l' }],
    ['1 Liter Milch', ',', { name: 'Milch', quantity: 1, unit: 'l' }],
    ['6 Stück Eier', ',', { name: 'Eier', quantity: 6, unit: 'piece' }],
    ['6\u00a0Stück Eier', ',', { name: 'Eier', quantity: 6, unit: 'piece' }],
    ['6 Stu\u0308ck Eier', ',', { name: 'Eier', quantity: 6, unit: 'piece' }],
    ['4 Stk. Brötchen', ',', { name: 'Brötchen', quantity: 4, unit: 'piece' }],
    ['4 St. Brötchen', ',', { name: 'Brötchen', quantity: 4, unit: 'piece' }],
    ['12 pcs. Eggs', '.', { name: 'Eggs', quantity: 12, unit: 'piece' }],
    ['2 Packungen Nudeln', ',', { name: 'Nudeln', quantity: 2, unit: 'pack' }],
    ['1 Packung Haferflocken', ',', { name: 'Haferflocken', quantity: 1, unit: 'pack' }],
    ['3 Pck. Taschentücher', ',', { name: 'Taschentücher', quantity: 3, unit: 'pack' }],
    ['2 packs Pasta', '.', { name: 'Pasta', quantity: 2, unit: 'pack' }],

    // Validation limits and incomplete inputs
    ['0 Äpfel', ',', { name: '0 Äpfel' }],
    ['0,0 Äpfel', ',', { name: '0,0 Äpfel' }],
    ['-2 Äpfel', ',', { name: '-2 Äpfel' }],
    ['+2 Äpfel', ',', { name: '+2 Äpfel' }],
    ['0,001 kg Safran', ',', { name: 'Safran', quantity: 0.001, unit: 'kg' }],
    [`${ITEM_QUANTITY_MAX} g Mehl`, ',', { name: 'Mehl', quantity: ITEM_QUANTITY_MAX, unit: 'g' }],
    [`${ITEM_QUANTITY_MAX},001 g Mehl`, ',', { name: `${ITEM_QUANTITY_MAX},001 g Mehl` }],
    [`${ITEM_QUANTITY_MAX + 1} g Mehl`, ',', { name: `${ITEM_QUANTITY_MAX + 1} g Mehl` }],
    ['0,333 kg Käse', ',', { name: 'Käse', quantity: 0.333, unit: 'kg' }],
    ['0,1234 kg Käse', ',', { name: '0,1234 kg Käse' }],
    ['500 g', ',', { name: '500 g' }],
    ['500 g   ', ',', { name: '500 g' }],
  ] as [string, DecimalSeparator, ReturnType<typeof parseQuickAdd>][])(
    '%j (%s) -> %j',
    (input, sep, want) => {
      expect(parseQuickAdd(input, sep)).toEqual(want)
    },
  )
})
