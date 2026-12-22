import { describe, expect, it } from 'vitest'

import { ITEM_CATEGORIES, type ItemCategory } from '../categories'
import { categoryFromName, splitEntries } from '../match'
import { ENGLISH_WORDS, GERMAN_WORDS } from '../words'
import { NOTES_FOR_CHECKING, NOTES_FOR_LEARNING } from './shoppingNotes'

type Case = [name: string, category: ItemCategory | null]

describe('categoryFromName', () => {
  it.each<Case>([
    ['Milch', 'chilled'],
    ['Bananen', 'produce'],
    ['Klopapier', 'household'],
    ['Hackfleisch 500 g', 'meat'],
    ['Tomaten', 'produce'],
    ['Vollkornbrot', 'bakery'],
    ['Fischstäbchen', 'frozen'],
    ['Joghurt', 'chilled'],
    ['Knoblauch', 'produce'],
    ['Passierte Tomaten', 'pantry'],
    ['Spüli', 'household'],
    ['Chips', 'snacks'],
    ['Muffinförmchen', null],
  ])('sorts the list of the concept: %s → %s', (name, category) => {
    expect(categoryFromName(name)).toBe(category)
  })

  it.each<Case>([
    ['Hafermilch', 'chilled'],
    ['Kokosmilch', 'pantry'],
    ['Tomatensaft', 'drinks'],
    ['Himbeereis', 'frozen'],
    ['Milchreis', 'pantry'],
    ['Räuchertofu', 'chilled'],
  ])('takes the longest entry at the end of a word: %s → %s', (name, category) => {
    expect(categoryFromName(name)).toBe(category)
  })

  it.each<Case>([
    ['MILCH', 'chilled'],
    ['PILZE', 'produce'],
    ['  Eier  ', 'chilled'],
    ['Äpfel', 'produce'],
    ['A\u0308pfel', 'produce'],
    ['Aepfel', 'produce'],
    ['Nüsse', 'snacks'],
    ['Kaese', 'chilled'],
    ['Broetchen', 'bakery'],
    ['Süßkartoffeln', 'produce'],
    ['Süsskartoffeln', 'produce'],
    ['Suesskartoffeln', 'produce'],
    ['Creme fraiche', 'chilled'],
    ['Öl', 'pantry'],
    ['Oel', 'pantry'],
    ['potatoes', 'produce'],
    ['Eggs', 'chilled'],
  ])('does not mind case, umlauts and simple endings: %s → %s', (name, category) => {
    expect(categoryFromName(name)).toBe(category)
  })

  it.each<Case>([
    ['2x Butter 250g', 'chilled'],
    ['Milch (3,5 %)', 'chilled'],
    ['Milch (für den Kuchen', 'chilled'],
    ['Kerzen für Torte', 'household'],
    ['Brot vom Bäcker', 'bakery'],
    ['Joghurt mit Honig', 'chilled'],
    ['bread for toast', 'bakery'],
    ['Vom Bäcker: Brot', 'bakery'],
    ['ein Brot', 'bakery'],
    ['2 Rollen Küchenpapier', 'household'],
  ])('leaves out amounts, brackets and what it is for: %s → %s', (name, category) => {
    expect(categoryFromName(name)).toBe(category)
  })

  it.each<Case>([
    ['Saure Sahne', 'chilled'],
    ['saure Gurken', 'pantry'],
    ['Kräuter der Provence', 'pantry'],
    ['Club-Mate', 'drinks'],
    ['kitchen roll', 'household'],
    ['Kitchen rolls', 'household'],
    ['peanut butter', 'pantry'],
    ['frozen ice cream', 'frozen'],
  ])('knows phrases: %s → %s', (name, category) => {
    expect(categoryFromName(name)).toBe(category)
  })

  it.each<Case>([
    ['Bio-Milch', 'chilled'],
    ['Himbeer-Eis', 'frozen'],
    ['Kokos-Milch', 'pantry'],
    ['Bio-Eier', 'chilled'],
    ['WC-Steine', 'household'],
  ])('reads hyphens as one word, else part by part: %s → %s', (name, category) => {
    expect(categoryFromName(name)).toBe(category)
  })

  it.each<Case>([
    ['TK Erbsen', 'frozen'],
    ['TK-Erbsen', 'frozen'],
    ['Erbsen (TK)', 'frozen'],
    ['Tiefkühlgemüse', 'frozen'],
    ['gefrorene Himbeeren', 'frozen'],
    ['frozen peas', 'frozen'],
    ['Gefrierbeutel', 'household'],
  ])('lets "TK" and its kind win: %s → %s', (name, category) => {
    expect(categoryFromName(name)).toBe(category)
  })

  it.each<Case>([
    ['2 Dosen Mais', 'pantry'],
    ['Tomaten (Dose)', 'pantry'],
    ['Dosentomaten', 'pantry'],
    ['getrocknete Tomaten', 'pantry'],
    ['Kirschen im Glas', 'pantry'],
    ['tinned pineapple', 'pantry'],
    ['Cola Dose', 'drinks'],
    ['Thunfisch Dose', 'pantry'],
  ])('puts preserved fruit and vegetables into the pantry: %s → %s', (name, category) => {
    expect(categoryFromName(name)).toBe(category)
  })

  it.each<Case>([
    ['Pizza Salami', null],
    ['Milch, Eier, Brot', null],
    ['Äpfel und Birnen', 'produce'],
    ['Salz & Pfeffer', 'pantry'],
    ['Joghurt Erdbeere', 'chilled'],
    ['Chips Paprika', 'snacks'],
  ])('gives up if two words disagree, unless one is a flavour: %s → %s', (name, category) => {
    expect(categoryFromName(name)).toBe(category)
  })

  it.each<Case>([
    ['Alkohol', null],
    ['Aerosol', null],
    ['Eis', 'frozen'],
    ['ein', null],
    ['eine Rolle', null],
    ['Preis', 'other'],
    ['Preise', 'other'],
    ['Frottee', 'other'],
    ['Krawatte', 'other'],
    ['Toaster', 'other'],
    ['Motoröl', 'other'],
    ['Reiskocher', null],
    ['Schrauben M6', null],
    ['Speisen', null],
    ['gesalzene Butter', 'chilled'],
  ])('does not fall for words that only look like food: %s → %s', (name, category) => {
    expect(categoryFromName(name)).toBe(category)
  })

  it.each(['', '   ', '500', '500 g', '()', '-', '🍎', 'für Oma', 'Молоко'])(
    'does not know "%s"',
    (name) => {
      expect(categoryFromName(name)).toBeNull()
    },
  )

  it('copes with the longest name the server allows', () => {
    expect(categoryFromName('a'.repeat(195) + 'milch')).toBe('chilled')
    expect(categoryFromName('milch '.repeat(33))).toBe('chilled')
  })
})

describe('the word list', () => {
  const entries = [GERMAN_WORDS, ENGLISH_WORDS].flatMap((words) =>
    ITEM_CATEGORIES.flatMap((category) =>
      splitEntries(words[category]).map((entry) => ({ entry: entry.replace(/^=/, ''), category })),
    ),
  )

  it('finds the own category of every entry', () => {
    const lost = entries.filter(({ entry, category }) => categoryFromName(entry) !== category)

    expect(lost).toEqual([])
  })

  it('has no entry twice, not even with other umlauts', () => {
    const plain = (entry: string) =>
      entry
        .replace(/ß/g, 'ss')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .replace(/([aou])e/g, '$1')
    const seen = new Set<string>()
    const twice = entries.filter(({ entry }) => {
      const key = plain(entry)
      if (seen.has(key)) return true
      seen.add(key)
      return false
    })

    expect(twice).toEqual([])
  })

  it('writes entries in lower case, "=" only before single German words', () => {
    const all = [...Object.values(GERMAN_WORDS), ...Object.values(ENGLISH_WORDS)]
      .flatMap(splitEntries)
      .filter((entry) => !/^=?\p{Ll}+$/u.test(entry) && !/^\p{Ll}+( \p{Ll}+)+$/u.test(entry))

    expect(all).toEqual([])
    expect(Object.values(ENGLISH_WORDS).join()).not.toContain('=')
  })
})

describe('the shopping notes', () => {
  const items = [NOTES_FOR_LEARNING, NOTES_FOR_CHECKING].flatMap((notes) =>
    notes
      .trim()
      .split('\n')
      .map((line) => {
        const [name, categories] = line.split(' | ') as [string, string]
        return { name, categories: categories.split(',') }
      }),
  )

  // What the list does not know counts as "other", which is right for a screwdriver.
  it('stay in their categories', () => {
    const missed = items
      .map(({ name, categories }) => ({ name, categories, found: categoryFromName(name) }))
      .filter(({ categories, found }) => !categories.includes(found ?? 'other'))

    // Two words disagree; the concept accepts that.
    expect(missed).toEqual([{ name: 'Pizza Salami', categories: ['frozen'], found: null }])
    expect(items).toHaveLength(405)
  })
})
