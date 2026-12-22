// Finds the category of an item from its name alone, without a network
// (ADR 0020). The words are data in words.ts; the rules are here. When in
// doubt the answer is null: an item in the wrong group is worse than one in
// "Sonstiges".

import { ITEM_CATEGORIES, type ItemCategory } from './categories'
import { ENGLISH_WORDS, GERMAN_WORDS } from './words'

interface Entry {
  category: ItemCategory
  /** Matches only a whole word, not the end of a longer one. */
  whole: boolean
  /**
   * English, or as short as "Ei": loses only a plural "-s", and matches only
   * as a whole once the word is changed. Otherwise "ein" would be "Ei" and
   * "Rolle" the English "roll".
   */
  strict: boolean
}

/** Entries by their text; looking up every end of a word needs no search. */
type EntryTable = Map<string, Entry>

/** Everything after one of these says what the item is for: "Kerzen für Torte". */
const CUT_RE = /\s(?:für|fuer|fürs|vom|von|mit|ohne|zum|zur|for|with|without|from)\s/

/** Words, and beginnings of words, that put any item into "frozen". */
const FROZEN_WORDS = ['tk', 'frozen']
const FROZEN_STEMS = ['tiefkuhl', 'tiefgekuhl', 'tiefgefror', 'gefror']

/** Words, and beginnings of words, that turn fruit and vegetables into "pantry". */
const PRESERVED_WORDS = ['glas', 'jar', 'can', 'canned', 'tin', 'tinned', 'chopped', 'dried']
const PRESERVED_STEMS = ['dose', 'konserve', 'passiert', 'getrocknet', 'stuckig']

/** Simple endings, tried from the shortest to the longest. */
const ENDINGS = ['n', 'e', 's', 'en', 'er', 'es']
const PLURAL_S = ['s', 'es']

/** Entries up to this length ("eis", "öl", "tee") are strict. */
const SHORT_ENTRY_LENGTH = 3

// Entries as written, and the same ones folded.
const plainWords: EntryTable = new Map()
const foldedWords: EntryTable = new Map()
/** Folded phrases of several words. */
const phrases = new Map<string, ItemCategory>()
let maxPhraseLength = 1

/** Not `toLocaleLowerCase`: with a Turkish locale "Pilze" would not become "pilze". */
function normalize(text: string): string {
  return text.normalize('NFC').toLowerCase().replace(/ß/g, 'ss').replace(/['’]/g, '').trim()
}

/** Umlauts, their spelling with "e" and accents all become the plain letter. */
function fold(word: string): string {
  return word
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/([aou])e/g, '$1')
}

function addEntry(text: string, category: ItemCategory, english: boolean) {
  const entry = normalize(text.replace(/^=/, ''))
  if (entry.includes(' ')) {
    phrases.set(fold(entry), category)
    maxPhraseLength = Math.max(maxPhraseLength, entry.split(' ').length)
    return
  }
  const whole = english || text.startsWith('=')
  const strict = english || entry.length <= SHORT_ENTRY_LENGTH
  plainWords.set(entry, { category, whole, strict })
  foldedWords.set(fold(entry), { category, whole, strict })
}

/** The entries of one category in words.ts. */
export function splitEntries(text: string): string[] {
  return text
    .split(',')
    .map((entry) => entry.trim())
    .filter((entry) => entry !== '')
}

let tablesBuilt = false

/**
 * Fills the tables on the first question, not when the app starts: that takes
 * a few milliseconds, and without a grouped list nobody asks.
 */
function buildTables() {
  if (tablesBuilt) return
  tablesBuilt = true
  for (const category of ITEM_CATEGORIES) {
    for (const entry of splitEntries(GERMAN_WORDS[category])) addEntry(entry, category, false)
    for (const entry of splitEntries(ENGLISH_WORDS[category])) addEntry(entry, category, true)
  }
}

/** How a word was changed before looking it up; strict entries allow less with each step. */
type Change = 'none' | 'spelling' | 'ending'

/** A text as it is and without each simple ending: "tomaten", "tomate", "tomat". */
function variantsOf(text: string): { text: string; change: Change }[] {
  const shorter = ENDINGS.filter((ending) => text.endsWith(ending)).map((ending) => ({
    text: text.slice(0, -ending.length),
    change: PLURAL_S.includes(ending) ? ('spelling' as const) : ('ending' as const),
  }))
  return [{ text, change: 'none' }, ...shorter]
}

/** The longest entry at the end of the word: "tomatensaft" finds "saft". */
function longestEnd(table: EntryTable, word: string, change: Change): ItemCategory | null {
  for (let start = 0; start < word.length; start++) {
    const entry = table.get(word.slice(start))
    if (!entry) continue
    const fits =
      start === 0
        ? !entry.strict || change !== 'ending'
        : !entry.whole && (!entry.strict || change === 'none')
    if (fits) return entry.category
  }
  return null
}

/**
 * The category of one word. The word as typed comes first, so "Eis" is not
 * "Ei" with an ending, and "Alkohol" does not end in "Öl".
 */
function categoryOfWord(word: string): ItemCategory | null {
  for (const { text, change } of variantsOf(word)) {
    const category = longestEnd(plainWords, text, change)
    if (category) return category
  }
  for (const { text, change } of variantsOf(fold(word))) {
    const category = longestEnd(foldedWords, text, change === 'none' ? 'spelling' : change)
    if (category) return category
  }
  return null
}

function categoryOfPhrase(words: string[]): ItemCategory | null {
  for (const { text } of variantsOf(fold(words.join(' ')))) {
    const category = phrases.get(text)
    if (category) return category
  }
  return null
}

/** The words of a text, each split at its hyphens: "Bio-Milch 1l" → [bio, milch], [l]. */
function wordsOf(text: string): string[][] {
  return (text.match(/[\p{L}-]+/gu) ?? [])
    .map((word) => word.split('-').filter((part) => part !== ''))
    .filter((parts) => parts.length > 0)
}

/** "Himbeer-Eis" counts as "Himbeereis"; only if that finds nothing, part by part. */
function categoriesOfParts(parts: string[]): (ItemCategory | null)[] {
  const joined = categoryOfWord(parts.join(''))
  return joined || parts.length === 1 ? [joined] : parts.map(categoryOfWord)
}

/** What the words of a name say; phrases first, a word counts only once. */
function categoriesOf(words: string[][]): Set<ItemCategory> {
  const parts = words.flat()
  const inPhrase = new Set<number>()
  const found = new Set<ItemCategory>()

  for (let length = Math.min(maxPhraseLength, parts.length); length > 1; length--) {
    for (let start = 0; start + length <= parts.length; start++) {
      const range = Array.from({ length }, (_, i) => start + i)
      if (range.some((i) => inPhrase.has(i))) continue
      const category = categoryOfPhrase(parts.slice(start, start + length))
      if (!category) continue
      found.add(category)
      for (const i of range) inPhrase.add(i)
    }
  }

  let index = 0
  for (const word of words) {
    const rest = word.filter(() => !inPhrase.has(index++))
    if (rest.length === 0) continue
    for (const category of categoriesOfParts(rest)) {
      if (category) found.add(category)
    }
  }
  return found
}

/** The rules without the memory; see categoryFromName. */
function findCategory(name: string): ItemCategory | null {
  buildTables()
  const text = normalize(name)
  const cut = text.search(CUT_RE)
  const what = cut === -1 ? text : text.slice(0, cut)

  // "Erbsen (TK)": what is in brackets does not name the item, but may say how it is sold.
  const allParts = wordsOf(what).flat().map(fold)
  const says = (words: string[], stems: string[]) =>
    allParts.some((part) => words.includes(part) || stems.some((stem) => part.startsWith(stem)))
  if (says(FROZEN_WORDS, FROZEN_STEMS)) return 'frozen'

  const found = categoriesOf(wordsOf(what.replace(/\([^)]*\)?/g, ' ')))
  // Fruit and vegetables give way as a flavour: "Joghurt Erdbeere".
  if (found.size > 1) found.delete('produce')
  if (found.size !== 1) return null

  const [category] = found
  const preserved = category === 'produce' && says(PRESERVED_WORDS, PRESERVED_STEMS)
  return preserved ? 'pantry' : category!
}

/**
 * How many answers are remembered: more than the names of the longest lists,
 * but not every half-typed name of a long session.
 */
const MAX_REMEMBERED = 5000
const remembered = new Map<string, ItemCategory | null>()

/**
 * The category the word list finds for an item name, German and English at
 * once. null: the list does not know the name, or two words disagree.
 * 'other' is a real answer: a word the list knows to fit no category.
 *
 * The answer to a name never changes, so it is remembered: a grouped list asks
 * for all its names again after every change.
 */
export function categoryFromName(name: string): ItemCategory | null {
  const known = remembered.get(name)
  if (known !== undefined) return known
  const category = findCategory(name)
  if (remembered.size >= MAX_REMEMBERED) remembered.clear()
  remembered.set(name, category)
  return category
}
