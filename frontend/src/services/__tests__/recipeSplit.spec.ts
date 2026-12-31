import { describe, expect, it } from 'vitest'

import type { RecipeContent, RecipeIngredientInput } from '@/types/api'

import {
  assignByText,
  setStepText,
  splitStep,
  splitText,
  stepRoom,
  STEPS_MAX,
} from '../recipeEditor'
import { emptyRecipeContent } from '../recipeContent'

// Splitting a pasted text into steps with their ingredients (#650).

describe('splitText', () => {
  it.each<[string, string, string[]]>([
    // Blank lines.
    ['blank lines', 'Linsen waschen\n\nTomaten zugeben', ['Linsen waschen', 'Tomaten zugeben']],
    ['several of them, with spaces', '\n\na\n \t \n\nb\n\n', ['a', 'b']],
    ['a paragraph of several lines', 'a\nb\n\nc', ['a\nb', 'c']],
    ['line breaks of Windows', 'a\r\nb\r\n\r\nc', ['a\nb', 'c']],
    ['numbers in front of the paragraphs', '1. a\n\n2. b\n\n3. c', ['a', 'b', 'c']],
    ['numbers on a line of their own', '1\n\na\n\n2\n\nb', ['a', 'b']],
    ['"Schritt 1" above each', 'Schritt 1\na\n\nSchritt 2\nb', ['a', 'b']],
    ['a paragraph without a number', '1. a\n\n2. b\n\nGuten Appetit', ['a', 'b', 'Guten Appetit']],
    // Numbers.
    ['1.', '1. a\n2. b', ['a', 'b']],
    ['1)', '1) a\n2) b', ['a', 'b']],
    ['1.)', '1.) a\n2.) b', ['a', 'b']],
    ['1:', '1: a\n2: b', ['a', 'b']],
    ['1 -', '1 - a\n2 – b', ['a', 'b']],
    [
      'Schritt 1 and a capital',
      'Schritt 1 Ofen heizen\nSchritt 2 Backen',
      ['Ofen heizen', 'Backen'],
    ],
    ['no space after it', '1.Zwiebeln\n2.Linsen', ['Zwiebeln', 'Linsen']],
    ['Schritt 1:', 'Schritt 1: a\nSchritt 2: b', ['a', 'b']],
    ['Step 1', 'Step 1\na\nStep 2\nb', ['a', 'b']],
    ['only the number on a line', '1\na\n2\nb', ['a', 'b']],
    ['more lines below a number', '1. a\nmehr\n2. b', ['a\nmehr', 'b']],
    // Numbers from 1 win over blank lines: both split.
    ['a blank line after the numbers', '1. a\n2. b\n\nc', ['a', 'b', 'c']],
    ['a blank line before the numbers', 'Vorher\n\n1. a\n2. b', ['Vorher', 'a', 'b']],
    ['a blank line among the numbers', '1. a\n2. b\n\n3. c\n4. d', ['a', 'b', 'c', 'd']],
    ['a line before the numbers', 'Vorher\n1. a\n2. b\n\nNachher', ['Vorher', 'a', 'b', 'Nachher']],
    ['a paragraph below a number', '1. a.\nmehr\n\nTipp\n\n2. b.', ['a.\nmehr', 'Tipp', 'b.']],
    [
      '1. Tag and a blank line',
      '1. Tag: a\n2. Tag: b\n\nGuten Appetit',
      ['1. Tag: a', '2. Tag: b', 'Guten Appetit'],
    ],
    // A heading behind every number keeps its text.
    [
      'numbered headings',
      '1. Teig\n\nMehl mischen.\n\n2. Soße:\n\nTomaten kochen.',
      ['Teig\n\nMehl mischen.', 'Soße:\n\nTomaten kochen.'],
    ],
    [
      'numbered headings with more than one paragraph',
      'Vorher\n\n1. Teig\n\na\n\nb\n\n2. Soße\n\nc\nd\n\nGuten Appetit',
      ['Vorher', 'Teig\n\na', 'b', 'Soße\n\nc\nd', 'Guten Appetit'],
    ],
    [
      'headings with a number that belongs to them',
      '1. Tag\n\nAnsetzen\n\n2. Tag\n\nBacken',
      ['1. Tag\n\nAnsetzen', '2. Tag\n\nBacken'],
    ],
    [
      'numbered sentences with a paragraph each',
      '1. Teig kneten.\n\nMit Mehl.\n\n2. Backen.\n\nBei 180 Grad.',
      ['Teig kneten.', 'Mit Mehl.', 'Backen.', 'Bei 180 Grad.'],
    ],
    // A line with ":" above the first number goes with it (#674).
    ['a heading above the numbers', 'Zubereitung:\n1. a\n2. b', ['Zubereitung:\na', 'b']],
    ['one with a blank line below', 'Zubereitung: \n \n1. a\n2. b', ['Zubereitung:\n\na', 'b']],
    [
      'only the last of the lines above',
      'Für 4:\n\nGut.\nZubereitung:\n1. a\n2. b',
      ['Für 4:', 'Gut.', 'Zubereitung:\na', 'b'],
    ],
    [
      'a heading above numbers on a line of their own',
      'Zubereitung:\n\n1\n\na\n\n2\n\nb',
      ['Zubereitung:\n\na', 'b'],
    ],
    [
      'a heading above numbered headings',
      'Zubereitung:\n\n1. Teig\n\na\n\n2. Soße\n\nb',
      ['Zubereitung:\n\nTeig\n\na', 'Soße\n\nb'],
    ],
    [
      'a heading above a number that stays',
      'Zubereitung:\n1. Tag: a\n2. Tag: b',
      ['Zubereitung:\n1. Tag: a', '2. Tag: b'],
    ],
    ['a heading above a number without a text', 'Oje:\n1.\n2. a\n3. b', ['Oje:', 'a', 'b']],
    // Above a later number only as a paragraph: else it may belong to the step before.
    [
      'a heading among the numbers',
      '1. a\n2. b\n\nFür die Soße:\n\n3. c\n4. d',
      ['a', 'b', 'Für die Soße:\n\nc', 'd'],
    ],
    ['a last line with ":"', '1. a\nSo geht es:\n2. b', ['a\nSo geht es:', 'b']],
    ['a step that ends with ":"', '1. a:\n\n2. b', ['a:', 'b']],
    [
      'a paragraph with ":" below a numbered heading',
      '1. Teig\n\nMischen:\n\n2. Soße\n\nKochen.',
      ['Teig\n\nMischen:', 'Soße\n\nKochen.'],
    ],
    ['a heading that is not above a number', '1. a\n2. b\n\nTipp:\n\nc', ['a', 'b', 'Tipp:', 'c']],
    // Without numbers a heading goes with the paragraph below it.
    ['a heading above paragraphs', 'Zubereitung:\n\na\n\nb', ['Zubereitung:\n\na', 'b']],
    [
      'headings above each other',
      'Zubereitung:\n\nTeig:\n\na\n\nSoße:\n\nb',
      ['Zubereitung:\n\nTeig:\n\na', 'Soße:\n\nb'],
    ],
    ['a paragraph that ends with ":"', 'a\nb:\n\nc\n\nd', ['a\nb:', 'c', 'd']],
    ['a heading at the end', 'a\n\nb\n\nTipp:', ['a', 'b', 'Tipp:']],
    ['a line above numbers from 2', 'a\nb:\n2. c\n\n3. d', ['a\nb:\n2. c', '3. d']],
    ['numbers from 2 with ":"', '2. a:\n\n3. b', ['2. a:', '3. b']],
    // Not every number has a text below, so none is a heading.
    ['steps with a last word', '1. a\n\n2. b\n\n3. c\n\nEnde', ['a', 'b', 'c', 'Ende']],
    [
      'steps of two lines with a last word',
      '1. a\nmehr\n2. b\nmehr\n3. c\n\nEnde',
      ['a\nmehr', 'b\nmehr', 'c', 'Ende'],
    ],
    // Every line is a sentence.
    ['sentences', 'Linsen waschen.\nFertig!\nOder?', ['Linsen waschen.', 'Fertig!', 'Oder?']],
    ['a quote or bracket at the end', 'Sag „ja.“\n(Oder nicht.)', ['Sag „ja.“', '(Oder nicht.)']],
    // Numbers that do not count from 1 stay.
    ['a gap', '1. a.\n3. b.', ['1. a.', '3. b.']],
    ['from 2', '2. a\n\n3. b', ['2. a', '3. b']],
    ['a gap and a blank line', '1. a\n3. b\n\nc', ['1. a\n3. b', 'c']],
    ['numbers that start again', '1. a\n2. b\n\n1. c\n2. d', ['1. a\n2. b', '1. c\n2. d']],
    [
      '180 Grad',
      '180 Grad vorheizen.\n20 Minuten backen.',
      ['180 Grad vorheizen.', '20 Minuten backen.'],
    ],
    ['1. Tag', '1. Tag: Ansetzen\n2. Tag: Backen', ['1. Tag: Ansetzen', '2. Tag: Backen']],
    ['1. Mai', '1. Mai: ansetzen\n\n2. Mai: backen', ['1. Mai: ansetzen', '2. Mai: backen']],
    ['a word that only begins so', '1. Tagliatelle\n2. Maibowle', ['Tagliatelle', 'Maibowle']],
    [
      'Schritt 1-2 Stunden',
      'Schritt 1-2 Stunden vorher: Teig\n\nSchritt 2-3 Stunden: gehen',
      ['Schritt 1-2 Stunden vorher: Teig', 'Schritt 2-3 Stunden: gehen'],
    ],
  ])('splits at %s', (_, text, want) => {
    expect(splitText(text)).toEqual(want)
  })

  it.each([
    ['one paragraph', ' Linsen waschen. '],
    ['lines that are no sentences', 'Linsen\nwaschen.'],
    ['a line with a quantity', '1.5 l Wasser\n2.5 l Milch'],
    ['a range', '1 - 2 Eier\n2 - 3 EL Mehl'],
    ['a ratio', '1:2 Saft und Wasser\n2:1 Mehl und Zucker'],
    ['a sentence on the steps', 'Schritt 1 ist der Teig,\nSchritt 2 ist die Soße'],
    ['a single number', '1. Linsen waschen'],
    ['a heading and one number', 'Zubereitung:\n1. Linsen waschen'],
    ['a heading and one paragraph', 'Zubereitung:\n\nLinsen waschen'],
    ['only numbers', '1\n2'],
    ['nothing', ''],
  ])('leaves %s in one piece', (_, text) => {
    expect(splitText(text)).toEqual([text.trim()])
  })
})

describe('assignByText', () => {
  it('takes the best match, then the earlier text', () => {
    const texts = ['Die Butter und das Öl erhitzen.', 'Olivenöl und Butter zugeben.']

    expect(assignByText(['Butter', 'Olivenöl', 'Zimt'], texts)).toEqual([0, 1, null])
  })

  it('takes the noun before a verb that looks like it', () => {
    const texts = [
      'Die Zwiebel schälen und hacken.',
      'Das Hack in der Pfanne braten und salzen.',
      'Den Braten in den Ofen geben.',
    ]

    expect(assignByText(['Hack', 'Braten', 'Salz'], texts)).toEqual([1, 2, 1])
  })

  it('finds nothing without a text', () => {
    expect(assignByText(['Butter'], [''])).toEqual([null])
  })
})

function ing(name: string, step: number | null): RecipeIngredientInput {
  return { name, quantity: 1, unit: 'g', note: 'x', optional: false, section: null, step }
}

const content = (steps: string[], ingredients: RecipeIngredientInput[]): RecipeContent => ({
  ...emptyRecipeContent(),
  title: 'Lasagne',
  steps,
  ingredients,
})

describe('splitStep', () => {
  const before = content(
    ['Vorher', 'alles', 'Nachher'],
    [
      ing('Salz', null),
      ing('Mehl', 1),
      ing('Zimt', 2),
      ing('Tomaten', 2),
      ing('rote Linsen', 2),
      ing('Tomatenmark', 2),
      ing('Käse', 3),
    ],
  )

  it('puts the ingredients to the steps that name them and moves later steps down', () => {
    const { content: after, unnamed } = splitStep(before, 1, [
      'Linsen waschen',
      'Tomaten zugeben',
      'Mehl darüber',
    ])

    expect(after.steps).toEqual([
      'Vorher',
      'Linsen waschen',
      'Tomaten zugeben',
      'Mehl darüber',
      'Nachher',
    ])
    expect(after.ingredients.map((i) => `${i.name} ${i.step}`)).toEqual([
      'Salz null',
      'Mehl 1',
      'Zimt 2',
      'rote Linsen 2',
      'Tomatenmark 2',
      'Tomaten 3',
      'Käse 5',
    ])
    expect(unnamed).toBe(2)
    expect(before.steps).toHaveLength(3)
  })

  it('keeps what no step names with the text of the first one, not with its heading alone', () => {
    const parts = splitText('Zubereitung:\n\n1. Linsen waschen\n2. Tomaten zugeben')
    const { content: after } = splitStep(before, 1, parts)

    expect(after.steps?.slice(1, 3)).toEqual(['Zubereitung:\n\nLinsen waschen', 'Tomaten zugeben'])
    expect(after.ingredients.filter((i) => i.step === 2).map((i) => i.name)).toEqual([
      'Zimt',
      'rote Linsen',
      'Tomatenmark',
    ])
  })

  it('splits only as a whole', () => {
    const almostFull = content(Array<string>(STEPS_MAX - 1).fill('x'), [ing('Salz', 1)])

    expect(stepRoom(almostFull)).toBe(1)
    expect(splitStep(almostFull, 0, ['a', 'b']).content.steps).toHaveLength(STEPS_MAX)
    expect(splitStep(almostFull, 0, ['a', 'b', 'c'])).toEqual({ content: almostFull, unnamed: 0 })
    expect(splitStep(almostFull, 0, ['a']).content).toBe(almostFull)
  })
})

// A small generator with a fixed start, so a failure can be repeated.
function random(seed: number) {
  return (below: number) => {
    seed = (seed * 48271) % 2147483647
    return seed % below
  }
}

describe('splitting random texts', () => {
  const PIECES = [
    'Linsen waschen.',
    'Die Tomaten',
    '\n\n1. ',
    '\n2. ',
    '180 Grad vorheizen',
    '1.',
    '2) ',
    'Schritt 3: ',
    '1.5 l Brühe',
    '\n',
    '\n\n',
    '\r\n',
    '\n \t\n',
    ' ',
    '„Fertig!“',
    '🍅',
    'Zwiebeln?',
    '\u00a0',
    '\nZubereitung:\n',
    'Für die Soße: \n\n',
  ]
  const NAMES = ['Linsen', 'Tomaten', 'Gemüsebrühe', 'Zwiebel', 'Zimt', '???']
  const written = (text: string) => text.replace(/\s/g, '')

  it('loses no text but the numbers, and no ingredient', () => {
    const next = random(650)
    let split = 0
    let headed = 0
    for (let run = 0; run < 3000; run++) {
      const text = Array.from({ length: 1 + next(14) }, () => PIECES[next(PIECES.length)]!).join('')
      const parts = splitText(text)
      const numbers = /^\s*(?:1\.|2[.)]|Schritt3:)/
      // Each part goes on where the one before ended; only numbers may be
      // between, also between a heading and its text.
      let rest = written(text)
      for (const part of parts.flatMap((part) => part.split(/(?<=:)\n+/))) {
        while (!rest.startsWith(written(part)) && numbers.test(rest)) {
          rest = rest.replace(numbers, '')
        }
        expect([text, rest.startsWith(written(part))]).toEqual([text, true])
        rest = rest.slice(written(part).length)
      }
      while (numbers.test(rest)) rest = rest.replace(numbers, '')
      expect([text, rest]).toEqual([text, ''])
      if (parts.length < 2) continue
      split++
      if (/^[^\n]*:\n+[^\n]/.test(parts[0]!)) headed++
      expect(parts.every((part) => part !== '' && part === part.trim())).toBe(true)

      const start = content(
        ['Vorher', text, 'Nachher'],
        Array.from({ length: next(8) }, (_, i) => ({
          ...ing(NAMES[next(NAMES.length)]!, 1 + next(3)),
          quantity: i,
        })),
      )
      const copy = structuredClone(start)
      const { content: after, unnamed } = splitStep(start, 1, parts)
      expect(start).toEqual(copy)
      expect(after.steps).toEqual(['Vorher', ...parts, 'Nachher'])
      const without = (c: RecipeContent) =>
        c.ingredients.map((i) => ({ ...i, step: 0 })).sort((a, b) => a.quantity! - b.quantity!)
      expect(without(after)).toEqual(without(start))
      expect(after.ingredients.every((i) => i.step! >= 1 && i.step! <= parts.length + 2)).toBe(true)
      expect(unnamed).toBeLessThanOrEqual(start.ingredients.filter((i) => i.step === 2).length)
      // The steps around it keep theirs.
      const at = (c: RecipeContent, step: number) =>
        c.ingredients.filter((i) => i.step === step).map((i) => i.quantity)
      expect(at(after, 1)).toEqual(at(start, 1))
      expect(at(after, parts.length + 2)).toEqual(at(start, 3))
      expect(setStepText(after, 0, 'Vorher').ingredients).toEqual(after.ingredients)
    }
    expect(split).toBeGreaterThan(500)
    expect(headed).toBeGreaterThan(100)
  })
})
