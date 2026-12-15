import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

import {
  SORT_KEY_MAX_LENGTH,
  SortKeyError,
  isAcceptedClientKey,
  isValidSortKey,
  keyBetween,
  type SortKeyErrorKind,
} from '../sortKey'

interface Case {
  name: string
  in: string
}
interface SortKeyCases {
  valid: Case[]
  invalid: Case[]
  between: { name: string; a: string | null; b: string | null; out: string }[]
  betweenErrors: { name: string; a: string | null; b: string | null; error: SortKeyErrorKind }[]
  appendRun: { count: number; last: string }
}

// The cases shared with backend/internal/fracindex/fracindex_test.go, so both
// implementations make the same keys. Read at run time, not imported: the
// Docker build type-checks the tests with only frontend/ in its context.
const cases: SortKeyCases = JSON.parse(
  readFileSync(resolve(__dirname, '../../../../api/testdata/sortkey.json'), 'utf8'),
)

// The error keyBetween throws, or null if it returns.
function errorOf(a: string | null, b: string | null): SortKeyError | null {
  try {
    keyBetween(a, b)
    return null
  } catch (err) {
    if (err instanceof SortKeyError) return err
    throw err
  }
}

describe('isValidSortKey (shared cases)', () => {
  it.each(cases.valid)('accepts $name', ({ in: key }) => {
    expect(isValidSortKey(key)).toBe(true)
  })

  it.each(cases.invalid)('refuses $name', ({ in: key }) => {
    expect(isValidSortKey(key)).toBe(false)
  })
})

describe('keyBetween (shared cases)', () => {
  it.each(cases.between)('$name', ({ a, b, out }) => {
    expect(keyBetween(a, b)).toBe(out)
  })

  it.each(cases.betweenErrors)('fails: $name', ({ a, b, error }) => {
    expect(errorOf(a, b)?.kind).toBe(error)
  })

  // Appending only: the migration backfilled exactly this sequence
  // (a0..az, b00..bzz, c000..), and so does localData for old stored items.
  it('appends the same run as the backend', () => {
    const { count, last } = cases.appendRun
    const keys: string[] = []
    let previous: string | null = null
    for (let i = 0; i < count; i++) {
      previous = keyBetween(previous, null)
      keys.push(previous)
    }
    expect(keys[keys.length - 1]).toBe(last)
    expect(keys.every((key, i) => i === 0 || keys[i - 1]! < key)).toBe(true)
  })
})

describe('isAcceptedClientKey', () => {
  it.each(['W0000', 'Zz', 'a0', 'a0V', 'b00', 'dzzzz', 'dzzzzV'])('accepts %s', (key) => {
    expect(isAcceptedClientKey(key)).toBe(true)
  })

  it.each(['V00000', 'e00000', 'zzzzzzzzzzzzzzzzzzzzzzzzzzz', 'a00', ''])('refuses %s', (key) => {
    expect(isAcceptedClientKey(key)).toBe(false)
  })
})

// A small seeded generator (mulberry32), so a failure can be reproduced.
function seededRandom(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 2 ** 32
  }
}

describe('keyBetween (random inserts)', () => {
  // Inserts keys at random places, the way people drag items around, and
  // checks that every key is valid and lands where it was meant to.
  it('keeps 1000 random inserts valid and strictly ordered', () => {
    const random = seededRandom(140)
    const keys: string[] = []
    for (let n = 0; n < 1000; n++) {
      const i = Math.floor(random() * (keys.length + 1))
      const a = keys[i - 1] ?? null
      const b = keys[i] ?? null
      const key = keyBetween(a, b)
      expect(isValidSortKey(key)).toBe(true)
      expect(key.length).toBeLessThanOrEqual(SORT_KEY_MAX_LENGTH)
      expect(a === null || a < key).toBe(true)
      expect(b === null || key < b).toBe(true)
      keys.splice(i, 0, key)
    }
    expect(keys.every((key, i) => i === 0 || keys[i - 1]! < key)).toBe(true)
  })
})
