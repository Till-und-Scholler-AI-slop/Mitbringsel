import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import { completeSource, SOURCE_MAX, sourceLink, sourceProblem } from '../recipeSource'

interface SourceCase {
  name: string
  in: { sourceUrl?: string | null | { prefix: string; repeat: string; times: number } }
}

// The links in the cases shared with the server (see recipeContent.spec.ts).
const cases: { valid: SourceCase[]; invalid: SourceCase[] } = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../api/testdata/recipe_content.json'), 'utf8'),
)
const links = (list: SourceCase[]) =>
  list
    .filter((c) => c.in.sourceUrl != null)
    .map(({ name, in: { sourceUrl: s } }) => ({
      name,
      link: typeof s === 'object' ? s!.prefix + s!.repeat.repeat(s!.times) : s!,
    }))

describe('the links the server takes and refuses (shared cases)', () => {
  it.each(links(cases.valid))('$name: can be saved as it is', ({ link }) => {
    expect(sourceProblem(link)).toBeNull()
    expect(completeSource(link)).toBe(link.trim())
  })

  // What the field completes is no longer what the server would refuse.
  const refused = links(cases.invalid).filter((c) => c.name !== 'link without scheme')
  it.each(refused)('$name: cannot be saved', ({ link }) => {
    expect(sourceProblem(link)).not.toBeNull()
  })

  it('has cases of both kinds', () => {
    expect(links(cases.valid).length).toBeGreaterThan(5)
    expect(refused.length).toBeGreaterThan(5)
  })
})

describe('completeSource', () => {
  it.each([
    ['beispiel-rezepte.de', 'https://beispiel-rezepte.de'],
    ['  www.beispiel.de/linsen?a=1#zutaten\n', 'https://www.beispiel.de/linsen?a=1#zutaten'],
    ['beispiel.de:8080/x', 'https://beispiel.de:8080/x'],
    ['//beispiel.de/x', 'https://beispiel.de/x'],
    ['küche.example', 'https://küche.example'],
    ['http://beispiel.de', 'http://beispiel.de'],
    ['HTTPS://Beispiel.de', 'HTTPS://Beispiel.de'],
  ])('%j becomes %j', (typed, link) => {
    expect(completeSource(typed)).toBe(link)
    expect(sourceProblem(typed)).toBeNull()
  })

  it.each([
    'javascript:alert(1)',
    'javascript:1',
    'data:text/html,x',
    'mailto:oma@example.com',
    'oma@example.com',
    'ftp://example.com/x',
    'Oma',
    'Omas Kochbuch, S. 12',
    '1.5',
    'Seite 3.4',
    'https://',
    'https:beispiel.de',
    'https://beispiel.de/100%',
  ])('%j stays as it is and cannot be saved', (typed) => {
    expect(completeSource(typed)).toBe(typed)
    expect(sourceProblem(typed)).toBe('invalid')
  })

  it.each(['', '  ', null, undefined])('%j is no source and no problem', (typed) => {
    expect(completeSource(typed ?? '')).toBe('')
    expect(sourceProblem(typed)).toBeNull()
  })

  it('counts the added "https://" and characters, not UTF-16 units', () => {
    const site = 'beispiel.de/'
    const room = SOURCE_MAX - 'https://'.length - site.length

    expect(sourceProblem(site + '🍲'.repeat(room))).toBeNull()
    expect(sourceProblem(site + '🍲'.repeat(room + 1))).toBe('tooLong')
  })
})

describe('sourceLink', () => {
  it.each([
    ['https://beispiel.de/rezepte/linsen?a=1#b', 'beispiel.de'],
    [' HTTP://WWW.Beispiel.de ', 'www.beispiel.de'],
    ['https://beispiel.de:8443/x', 'beispiel.de:8443'],
    // The part before the @ is a user name, not the site.
    ['https://good.example@evil.example/x', 'evil.example'],
    ['https://good.example:443@evil.example', 'evil.example'],
    ['https://good.example%2F@evil.example', 'evil.example'],
    ['https://good.example.evil.example', 'good.example.evil.example'],
    // A Cyrillic а, and the same site in its coded form.
    ['https://\u0430pple.com', 'xn--pple-43d.com'],
    ['https://xn--pple-43d.com', 'xn--pple-43d.com'],
    // Another slash than the usual one: the browser goes to the first site.
    ['https://evil.example\\@good.example', 'evil.example'],
    ['https://evil.example\u3002good.example', 'evil.example.good.example'],
  ])('%j is a link to %s', (stored, site) => {
    const link = sourceLink(stored)

    expect(link?.site).toBe(site)
    // The browser goes where the text says.
    expect(new URL(link!.href).host).toBe(site)
  })

  it.each([
    'javascript:alert(1)',
    'JavaScript:alert(1)//https://beispiel.de',
    '\u0001javascript:alert(1)',
    'java\nscript:alert(1)',
    'data:text/html,<script>alert(1)</script>',
    'vbscript:x',
    'file:///etc/passwd',
    'ftp://beispiel.de',
    'beispiel.de',
    '//beispiel.de',
    'https:///beispiel.de',
    'https://good.example\u202emoc.live/',
    'https://',
    '',
    null,
    undefined,
  ])('%j is no link', (stored) => {
    expect(sourceLink(stored)).toBeNull()
  })
})
