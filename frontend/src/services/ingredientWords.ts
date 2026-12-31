// Whether a text names an ingredient, and how clearly (#650): "rote Linsen" in
// "Die Linsen waschen", "Gemüsebrühe" in "mit der Brühe ablöschen". For German
// and English; the text says which of the two it is. It only looks at words
// and their endings, so it can be wrong ("Butter" named in two steps): whoever
// uses it offers a way back.

/** One word of a text or of a name. */
interface Word {
  /** Lower case, "ß" as "ss", without the hyphens inside. */
  plain: string
  /** The same without accents and umlauts: "Äpfel" is "apfel". */
  folded: string
  capital: boolean
}

/** A text prepared for namedIn(). */
export interface TextWords {
  words: Word[]
  english: boolean
  /** Whether nouns have capitals; not in English, nor in a text typed in small letters. */
  nounsAreCapital: boolean
}

/**
 * How clearly a text names an ingredient, from not at all to with its whole
 * name. A verb that looks like the noun counts one less.
 */
export const NOT_NAMED = 0
export const NAMED_BY_COMPOUND = 1
export const NAMED_BY_NOUN = 2
export const NAMED_IN_FULL = 3

const WORD = /[\p{L}\p{M}]+(?:-[\p{L}\p{M}]+)*/gu
// Also one that never closes: the rest of the line became the note.
const IN_BRACKETS = /\([^()]*(?:\)|$)/g

const GERMAN = new Set('und der die das den dem mit in im bis zu ein eine auf'.split(' '))
const ENGLISH = new Set('and the with to into until a an of in on for'.split(' '))

// Several ingredients in one name: "Salz und Pfeffer".
const ALTERNATIVES = /\s+(?:und|oder|and|or)\s+|[,;/&+]/i
// What follows says what it is for or how it comes: "Butter für die Form",
// "Eier Größe M".
const DETAILS = new Set(
  (
    'für zum zur aus in im mit ohne von vom nach am type typ größe gr ' +
    'for to from with without at size plus'
  )
    .split(' ')
    .map((word) => wordOf(word).plain),
)
// Parts and packs that stand after or before what they are of: "garlic cloves",
// "Basilikum Blätter". A text says "the garlic".
const PARTS = new Set(
  (
    'dose dosen glas packung stück zehe zehen blatt blätter stange stangen bund zweig zweige ' +
    'scheibe scheiben würfel ' +
    'clove cloves leaf leaves breast breasts thigh thighs fillet fillets floret florets ' +
    'stalk stalks stick sticks sprig sprigs piece pieces slice slices can cans'
  )
    .split(' ')
    .map((word) => wordOf(word).plain),
)

// The kind after the name: "Parmesan cheese", "beef mince". A text says either.
const KINDS_EN = new Set(['cheese', 'mince'])

const ENDINGS = ['ern', 'en', 'er', 'es', 'em', 'e', 'n', 's']
/** Shortest word an ending is taken from. Only "Ei" is shorter: "Eier". */
const STEM_MIN = 3
const SHORT_STEM_ENDINGS = new Set(['er', 'ern'])

// The end of a compound: "Öl" is the only one of two letters, "Ei" would be in
// "Brei". What stands before it has at least three: "Reis" is no "Eis".
const TAIL_MIN = 3
const TAIL_MIN_ENGLISH = 4
const SHORT_TAILS = new Set(['öl'])
const COMPOUND_HEAD_MIN = 3
/** Up to this length umlauts count: "Alkohol" does not end in "Öl". */
const TAIL_STRICT_MAX = 3
// With a capital at the start of a sentence they would be the end of "Koriander".
const NO_TAILS = new Set('der den ein eine einen einer alle alles andere anderen'.split(' '))

function wordOf(raw: string): Word {
  const plain = raw.normalize('NFC').toLowerCase().replaceAll('ß', 'ss').replaceAll('-', '')
  return {
    plain,
    folded: plain.normalize('NFD').replace(/\p{M}/gu, ''),
    capital: /^\p{Lu}/u.test(raw),
  }
}

function wordsIn(text: string): Word[] {
  return Array.from(text.normalize('NFC').matchAll(WORD), ([raw]) => wordOf(raw))
}

function withoutBrackets(name: string): string {
  const rest = name.replace(IN_BRACKETS, ' ')
  // Once more for brackets inside of brackets.
  return rest === name ? name : withoutBrackets(rest)
}

/** Prepares a text once for many names. */
export function textWords(text: string): TextWords {
  const words = wordsIn(text)
  const count = (known: Set<string>) => words.filter((w) => known.has(w.plain)).length
  const english = count(ENGLISH) > count(GERMAN)
  // A capital in the middle of a sentence.
  const nounsAreCapital = !english && /[\p{L}\d,] +\p{Lu}\p{Ll}/u.test(text)
  return { words, english, nounsAreCapital }
}

function stems(word: string): string[] {
  return ENDINGS.filter((ending) => {
    const length = word.length - ending.length
    return word.endsWith(ending) && length >= (SHORT_STEM_ENDINGS.has(ending) ? 2 : STEM_MIN)
  }).map((ending) => word.slice(0, -ending.length))
}

function isPluralInEnglish(one: string, many: string): boolean {
  return (
    many === `${one}s` ||
    many === `${one}es` ||
    (one.endsWith('y') && many === `${one.slice(0, -1)}ies`) ||
    (one.endsWith('f') && many === `${one.slice(0, -1)}ves`)
  )
}

// Whether two words are the same but for their endings: "Eier" and "Ei",
// "Äpfel" and "Apfel", "roten" and "rote", "salzen" and "Salz". Umlauts only
// fold between words of the same kind: "bei starker Hitze" is no "Stärke".
function isSameWord(a: Word, b: Word, english: boolean, strict = false): boolean {
  const fold = !strict && a.capital === b.capital
  const x = fold ? a.folded : a.plain
  const y = fold ? b.folded : b.plain
  if (x === y) return true
  if (english) return isPluralInEnglish(x, y) || isPluralInEnglish(y, x)
  const ofX = stems(x)
  const ofY = stems(y)
  if (ofX.includes(y) || ofY.includes(x)) return true
  // Two adjectives: "roter", "roten".
  return !a.capital && !b.capital && ofX.some((stem) => ofY.includes(stem))
}

// Whether `short` is the end of the compound `long`: "Brühe" of "Gemüsebrühe".
function isTailOf(short: Word, long: Word, english: boolean): boolean {
  const least = english ? TAIL_MIN_ENGLISH : TAIL_MIN
  const { plain } = short
  if (plain.length < least && !SHORT_TAILS.has(plain)) return false
  if (NO_TAILS.has(plain)) return false
  const strict = plain.length <= TAIL_STRICT_MAX
  // An ending has at most three letters, on either side.
  const from = Math.max(COMPOUND_HEAD_MIN, long.plain.length - plain.length - 3)
  for (let i = from; i <= long.plain.length - 2; i++) {
    const tail = { ...long, plain: long.plain.slice(i), folded: long.folded.slice(i) }
    if (isSameWord(tail, short, english, strict)) return true
  }
  return false
}

// The nouns a text would use for the ingredient: "Linsen" of "rote Linsen",
// "Salz" and "Pfeffer" of "Salz und Pfeffer", "garlic" of "garlic cloves".
function nounsOf(name: string, english: boolean): Word[] {
  return name.split(ALTERNATIVES).flatMap((part) => {
    const all = wordsIn(part)
    const of = all.findIndex((w) => w.plain === 'of')
    const named = of >= 0 && of < all.length - 1 ? all.slice(of + 1) : all
    const details = named.findIndex((w, i) => i > 0 && DETAILS.has(w.plain))
    const own = details > 0 ? named.slice(0, details) : named
    const things = own.filter((w) => !PARTS.has(w.plain))
    const words = things.length > 0 ? things : own
    // German: "Paprikapulver edelsüß"; English: "Dijon mustard".
    const noun = (english ? undefined : words.filter((w) => w.capital).at(-1)) ?? words.at(-1)
    if (!noun) return []
    const before = words[words.indexOf(noun) - 1]
    return english && before && KINDS_EN.has(noun.plain) ? [noun, before] : [noun]
  })
}

/** How clearly the text names the ingredient. */
export function namedIn(text: TextWords, ingredient: string): number {
  const { words, english, nounsAreCapital } = text
  const name = withoutBrackets(ingredient)
  const full = wordsIn(name)
  const same = (a: Word | undefined, b: Word) => a !== undefined && isSameWord(a, b, english)
  // "hacken" is hardly the "Hack", but "salzen" may well be the "Salz": a noun
  // in small letters counts one less.
  const isVerb = (word: Word, noun: Word) => nounsAreCapital && noun.capital && !word.capital
  if (full.length === 0) return NOT_NAMED
  const last = full.length - 1
  const ends = words.slice(last).filter((_, at) => full.every((w, i) => same(words[at + i], w)))
  if (ends.some((word) => !isVerb(word, full[last]!))) return NAMED_IN_FULL
  const nouns = nounsOf(name, english)
  const named = nouns.flatMap((noun) =>
    words.filter((word) => same(word, noun)).map((word) => isVerb(word, noun)),
  )
  if (ends.length > 0 || named.includes(false)) return NAMED_BY_NOUN
  if (named.length > 0) return NAMED_BY_COMPOUND
  const things = nounsAreCapital ? words.filter((word) => word.capital) : words
  const compound = nouns.some((noun) =>
    things.some((word) => isTailOf(word, noun, english) || isTailOf(noun, word, english)),
  )
  return compound ? NAMED_BY_COMPOUND : NOT_NAMED
}
