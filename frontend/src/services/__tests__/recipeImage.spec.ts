import { describe, expect, it } from 'vitest'

import { makeRecipeImage } from '@/test/fixtures'
import type { RecipeImageState } from '@/types/api'

import { imageSizeFor, newerImage, withImageDefaults } from '../recipeImage'

describe('withImageDefaults', () => {
  it('reads a recipe from before the images as one that never had one', () => {
    const old: { title: string } & Partial<RecipeImageState> = { title: 'Soup' }
    expect(withImageDefaults(old)).toEqual({
      title: 'Soup',
      image: null,
      imageSeq: 0,
    })
  })

  it('keeps an image, and that one was removed', () => {
    const image = makeRecipeImage()
    expect(withImageDefaults({ image, imageSeq: 9 })).toEqual({ image, imageSeq: 9 })
    expect(withImageDefaults({ image: null, imageSeq: 12 })).toEqual({ image: null, imageSeq: 12 })
  })
})

describe('newerImage', () => {
  const older = { image: makeRecipeImage({ id: 'old' }), imageSeq: 5 }
  const newer = { image: makeRecipeImage({ id: 'new' }), imageSeq: 8 }
  const removed = { image: null, imageSeq: 9 }

  it('takes the higher imageSeq, whoever has it', () => {
    expect(newerImage(older, newer)).toEqual(newer)
    expect(newerImage(newer, older)).toEqual(newer)
  })

  it('counts a removed image as the newer state', () => {
    expect(newerImage(newer, removed)).toEqual(removed)
    expect(newerImage(removed, newer)).toEqual(removed)
  })

  it('takes the one of the server without one here and with the same number', () => {
    expect(newerImage(undefined, newer)).toEqual(newer)
    const same = { image: makeRecipeImage({ id: 'same' }), imageSeq: 5 }
    expect(newerImage(older, same)).toEqual(same)
  })

  it('returns only the image, not the rest of the recipe', () => {
    expect(newerImage({ ...newer, ...{ title: 'Soup' } }, older)).toEqual(newer)
  })
})

describe('imageSizeFor', () => {
  const landscape = makeRecipeImage({ width: 1600, height: 1067, zoom: 1 })
  const portrait = makeRecipeImage({ width: 1067, height: 1600, zoom: 1 })
  const phone = { width: 177, height: 133 }

  it.each([
    ['a tile on a sharp phone', landscape, phone, 3, 'preview'],
    ['a portrait picture in it', portrait, phone, 3, 'preview'],
    ['a tile on a sharp desktop', landscape, { width: 245, height: 184 }, 2, 'preview'],
    ['a little zoom', { ...landscape, zoom: 1.5 }, phone, 3, 'preview'],
    ['a portrait picture with a little zoom', { ...portrait, zoom: 1.5 }, phone, 3, 'large'],
    ['a strong zoom', { ...landscape, zoom: 2 }, phone, 3, 'large'],
    ['a strong zoom on a plain display', { ...landscape, zoom: 2 }, phone, 1, 'preview'],
    ['one tile per row (large font)', landscape, { width: 366, height: 274 }, 3, 'large'],
    ['a small phone with one tile per row', landscape, { width: 296, height: 222 }, 2, 'preview'],
  ] as const)('%s', (_, image, frame, pixelRatio, size) => {
    expect(imageSizeFor(image, frame, pixelRatio)).toBe(size)
  })
})
