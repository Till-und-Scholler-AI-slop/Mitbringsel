import { describe, expect, it } from 'vitest'

import { makeRecipe } from '@/test/fixtures'

import {
  asCopy,
  missingFrom,
  reconciled,
  renewed,
  type SavedPlace,
  type WantedCopy,
} from '../savedRecipes'

const BEN = { id: 'u2', displayName: 'Ben', avatarUrl: null }

function place(id: string, serverSeq: number | null): SavedPlace {
  const savedAt = '2026-01-05T10:00:00Z'
  if (serverSeq === null) return { id, savedAt, recipe: null }
  return { id, savedAt, recipe: asCopy(makeRecipe({ id, author: BEN, serverSeq })) }
}

function wanted(id: string, serverSeq: number, savedAt = '2026-01-05T10:00:00Z'): WantedCopy {
  return { id, serverSeq, savedAt, author: BEN, image: null, imageSeq: 0 }
}

describe('asCopy', () => {
  it('leaves out the recipe it was copied from, which names a third person', () => {
    const copiedFrom = { recipeId: 'r9', authorName: 'Carla' }
    const recipe = makeRecipe({ id: 'r1', copiedFrom, saved: false })

    expect(asCopy(recipe)).toEqual({ ...recipe, copiedFrom: null, saved: true })
  })
})

describe('reconciled', () => {
  it('keeps what is wanted, drops the rest and makes empty places', () => {
    const places = reconciled([place('a', 1), place('b', 1)], [wanted('b', 2), wanted('c', 1)])

    expect(places).toEqual([place('b', 1), place('c', null)])
  })
})

describe('missingFrom', () => {
  it.each([
    ['not there', [], true],
    ['not loaded yet', [place('a', null)], true],
    ['older', [place('a', 4)], true],
    ['newer than the server, e.g. after a restore of its database', [place('a', 6)], true],
    ['the same', [place('a', 5)], false],
  ])('a recipe that is %s', (_, places, missing) => {
    expect(missingFrom(places, [wanted('a', 5)])).toEqual(missing ? ['a'] : [])
  })

  it('names the last saved first', () => {
    const list = [
      wanted('old', 1, '2026-01-01T10:00:00.5Z'),
      wanted('new', 1, '2026-01-03T10:00:00Z'),
      wanted('older', 1, '2026-01-01T10:00:00.25Z'),
    ]

    expect(missingFrom([], list)).toEqual(['new', 'old', 'older'])
  })
})

describe('renewed', () => {
  it('takes only recipes that have a place, with its time', () => {
    const loaded = makeRecipe({ id: 'a', author: BEN, serverSeq: 7 })

    expect(renewed([place('a', null)], [loaded, makeRecipe({ id: 'b' })])).toEqual([place('a', 7)])
  })
})
