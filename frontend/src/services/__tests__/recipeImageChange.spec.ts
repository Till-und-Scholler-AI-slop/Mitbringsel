import { describe, expect, it } from 'vitest'

import { makeNewImage, makeRecipeImage } from '@/test/fixtures'
import type { RecipeImage, RecipeImageState } from '@/types/api'

import {
  changedElsewhere,
  judge,
  pruned,
  rebased,
  sameImage,
  type ImageChange,
  type ImageChangeKind,
} from '../recipeImageChange'

const OLD = makeRecipeImage({ id: 'old' })
const CROPPED_THERE = { ...OLD, zoom: 3 }
const NEW_THERE = makeRecipeImage({ id: 'there' })
const base: RecipeImageState = { image: OLD, imageSeq: 5 }

const MINE: Record<ImageChangeKind, ImageChange> = {
  new: makeNewImage({ base }),
  crop: { key: 'c', changedAt: '', base, kind: 'crop', image: { ...OLD, zoom: 2 } },
  removed: { key: 'r', changedAt: '', base, kind: 'removed', image: null },
}
const THEIRS: Record<ImageChangeKind, RecipeImage | null> = {
  new: NEW_THERE,
  crop: CROPPED_THERE,
  removed: null,
}
const now = (image: RecipeImage | null, imageSeq = 9) => ({ image, imageSeq })

describe('judge', () => {
  // The table "Wann gefragt wird" of the design.
  it.each<[ImageChangeKind, ImageChangeKind, ReturnType<typeof judge>]>([
    ['new', 'new', 'ask'],
    ['new', 'removed', 'ask'],
    ['new', 'crop', 'ask'],
    ['removed', 'new', 'ask'],
    ['removed', 'removed', 'done'],
    ['removed', 'crop', 'ask'],
    ['crop', 'new', 'pointless'],
    ['crop', 'removed', 'pointless'],
    ['crop', 'crop', 'ask'],
  ])('here %s, elsewhere %s: %s', (mine, theirs, verdict) => {
    expect(judge(MINE[mine], now(THEIRS[theirs]), [])).toBe(verdict)
    expect(changedElsewhere(MINE[mine], now(THEIRS[theirs]), [])).toBe(theirs)
  })

  it('is done when the server has the same crop already', () => {
    expect(judge(MINE.crop, now(MINE.crop.image), [])).toBe('done')
  })

  it.each(['new', 'crop', 'removed'] as const)(
    'goes on when only the number changed (%s), e.g. after a restore',
    (mine) => {
      expect(judge(MINE[mine], now(OLD, 2), [])).toBe('goOn')
    },
  )

  it('goes on when nobody had an image and still nobody has', () => {
    const first = makeNewImage()
    expect(judge(first, now(null), [])).toBe('goOn')
  })

  it('goes on when the server has an own try whose answer was lost', () => {
    const lost = makeRecipeImage({ id: 'lost' })
    expect(judge(MINE.new, now(lost), [lost])).toBe('goOn')
    expect(judge(MINE.removed, now(lost), [lost])).toBe('goOn')
    expect(judge(MINE.new, now(null), [null])).toBe('goOn')
    // Cropped by someone since: that is not mine any more.
    const cropped = { ...lost, zoom: 2 }
    expect(judge(MINE.new, now(cropped), [lost])).toBe('ask')
    expect(changedElsewhere(MINE.new, now(cropped), [lost])).toBe('crop')
  })

  describe('an upload that arrived before', () => {
    const sent = makeNewImage({ base }).image
    const cropped = { ...sent, zoom: 2 }
    const theirs = { ...sent, zoom: 4 }

    it('sends the crop chosen since', () => {
      expect(judge(makeNewImage({ base, image: cropped }), now(sent), [sent])).toBe('goOn')
    })
    it('keeps the crop someone chose after it', () => {
      expect(judge(makeNewImage({ base }), now(theirs), [sent])).toBe('done')
    })
    it('asks if both chose another crop, also when mine was tried before', () => {
      const change = makeNewImage({ base, image: cropped })
      expect(judge(change, now(theirs), [sent])).toBe('ask')
      expect(judge(change, now(theirs), [sent, cropped])).toBe('ask')
    })
  })
})

describe('rebased', () => {
  const state = now(NEW_THERE)

  it('moves the changes that started from there, and settles their conflict', () => {
    const waiting = { ...MINE.removed, conflict: state }
    const draft = makeNewImage({ base })
    const entry = rebased({ id: 'r1', waiting, draft, attempts: [OLD] }, 5, state)

    expect(entry.waiting).toEqual({ ...MINE.removed, base: state })
    expect(entry.draft).toEqual({ ...draft, base: state })
    expect(entry.attempts).toEqual([OLD])
  })

  it('leaves a change that started elsewhere', () => {
    const draft = makeNewImage({ base })
    expect(rebased({ id: 'r1', draft, attempts: [] }, 4, state).draft).toBe(draft)
  })

  it('turns an upload that arrived into its crop, without the files', () => {
    const image = { ...makeNewImage().image, zoom: 2 }
    const waiting = makeNewImage({ base, image, savedAt: '2026-12-23T10:00:00.000Z' })
    const arrived = now(makeNewImage().image)

    expect(rebased({ id: 'r1', waiting, attempts: [] }, 5, arrived).waiting).toEqual({
      key: waiting.key,
      changedAt: waiting.changedAt,
      savedAt: waiting.savedAt,
      kind: 'crop',
      image,
      base: arrived,
    })
  })
})

it('sameImage compares image and crop', () => {
  expect(sameImage(OLD, { ...OLD })).toBe(true)
  expect(sameImage(OLD, CROPPED_THERE)).toBe(false)
  expect(sameImage(OLD, NEW_THERE)).toBe(false)
  expect(sameImage(OLD, null)).toBe(false)
  expect(sameImage(null, null)).toBe(true)
})

it('pruned drops an entry that says nothing', () => {
  expect(pruned({ id: 'r1', attempts: [] })).toBeUndefined()
  for (const entry of [
    { id: 'r1', attempts: [null] },
    { id: 'r1', waiting: MINE.crop, attempts: [] },
    { id: 'r1', draft: MINE.crop, attempts: [] },
  ]) {
    expect(pruned(entry)).toBe(entry)
  }
})
