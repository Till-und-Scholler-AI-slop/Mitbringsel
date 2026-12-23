import { describe, expect, it } from 'vitest'

import { pointAt, sameCrop, visiblePart, zoomTo } from '../imageCrop'
import { CENTERED } from '../recipeImageChange'

const TILE = 4 / 3

describe('visiblePart', () => {
  it.each([
    // [image, crop, left, top, width, height]
    ['all of an image in its own shape', TILE, {}, [0, 0, 1, 1]],
    ['the middle of a wide one', TILE * 2, {}, [0.25, 0, 0.5, 1]],
    ['the middle of a high one', TILE / 2, {}, [0, 0.25, 1, 0.5]],
    ['a quarter of the area at zoom 2', TILE, { zoom: 2 }, [0.25, 0.25, 0.5, 0.5]],
    ['around the point', TILE, { zoom: 2, focusX: 0.3, focusY: 0.6 }, [0.05, 0.35, 0.5, 0.5]],
    ['up to the left and upper edge', TILE, { zoom: 2, focusX: 0, focusY: 0.1 }, [0, 0, 0.5, 0.5]],
    ['up to the other edges', TILE, { zoom: 4, focusX: 1, focusY: 0.95 }, [0.75, 0.75, 0.25, 0.25]],
    ['nothing else for a point at zoom 1', TILE, { focusX: 0, focusY: 1 }, [0, 0, 1, 1]],
  ] as const)('shows %s', (_, ratio, crop, [left, top, width, height]) => {
    const part = visiblePart(ratio, TILE, { ...CENTERED, ...crop })

    expect(part.left).toBeCloseTo(left)
    expect(part.top).toBeCloseTo(top)
    expect(part.width).toBeCloseTo(width)
    expect(part.height).toBeCloseTo(height)
  })
})

describe('changing a crop', () => {
  it('puts the point inside the image and keeps the zoom', () => {
    const crop = { ...CENTERED, zoom: 2 }

    expect(pointAt(crop, 0.1 + 0.2, 0.7)).toEqual({ focusX: 0.3, focusY: 0.7, zoom: 2 })
    expect(pointAt(crop, -0.2, 1.4)).toEqual({ focusX: 0, focusY: 1, zoom: 2 })
  })

  it('zooms from 1 to 4 and keeps the point', () => {
    const crop = { focusX: 0.2, focusY: 0.3, zoom: 1.1 }

    expect(zoomTo(crop, 1.1 + 0.2)).toEqual({ ...crop, zoom: 1.3 })
    expect(zoomTo(crop, 0.9).zoom).toBe(1)
    expect(zoomTo(crop, 4.2).zoom).toBe(4)
  })

  it('knows the same crop by its three numbers', () => {
    expect(sameCrop(CENTERED, { ...CENTERED })).toBe(true)
    expect(sameCrop(CENTERED, { ...CENTERED, focusX: 0.4 })).toBe(false)
    expect(sameCrop(CENTERED, { ...CENTERED, focusY: 0.4 })).toBe(false)
    expect(sameCrop(CENTERED, { ...CENTERED, zoom: 2 })).toBe(false)
  })
})
