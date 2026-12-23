import { afterEach, describe, expect, it, vi } from 'vitest'

import { makeRecipe } from '@/test/fixtures'
import { stubXhr, stubFetch, withSignal } from '@/test/helpers'
import type { RecipeContent, RecipeSummary } from '@/types/api'

import { recipeImageUrl, recipesService } from '../recipes'

const ID = '0190a8c4-0000-7000-8000-0000000000e1'
const OTHER = '0190a8c4-0000-7000-8000-0000000000e2'

const content: RecipeContent = {
  title: 'Pfannkuchen',
  servings: 4,
  visibility: 'households',
  ingredients: [{ name: 'Mehl', quantity: 200, unit: 'g' }],
  steps: ['Rühren.'],
}

const JSON_HEADERS = { 'Content-Type': 'application/json' }

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('recipesService', () => {
  it('creates a recipe with the ID chosen by the client', async () => {
    stubFetch(() => Response.json(makeRecipe({ id: ID }), { status: 201 }))

    await expect(recipesService.create({ id: ID, recipe: content })).resolves.toEqual(
      makeRecipe({ id: ID }),
    )
    expect(fetch).toHaveBeenCalledWith(
      '/api/v1/recipes',
      withSignal({
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify({ id: ID, recipe: content }),
      }),
    )
  })

  it('reads the answer of a repeated create (200) the same way', async () => {
    stubFetch(() => Response.json(makeRecipe({ id: ID, serverSeq: 7 }), { status: 200 }))

    await expect(recipesService.create({ id: ID, recipe: content })).resolves.toEqual(
      makeRecipe({ id: ID, serverSeq: 7 }),
    )
  })

  it('gets one recipe', async () => {
    stubFetch(() => Response.json(makeRecipe({ id: ID })))

    await expect(recipesService.get(ID)).resolves.toEqual(makeRecipe({ id: ID }))
    expect(fetch).toHaveBeenCalledWith(`/api/v1/recipes/${ID}`, withSignal())
  })

  it('gets several recipes with the IDs as one comma-separated parameter', async () => {
    stubFetch(() => Response.json({ recipes: [makeRecipe({ id: OTHER })] }))

    await expect(recipesService.getMany([ID, OTHER])).resolves.toEqual([makeRecipe({ id: OTHER })])
    expect(fetch).toHaveBeenCalledWith(`/api/v1/recipes?ids=${ID},${OTHER}`, withSignal())
  })

  it('answers no IDs with an empty list, without a request', async () => {
    stubFetch(() => Response.json({ recipes: [] }))

    await expect(recipesService.getMany([])).resolves.toEqual([])
    expect(fetch).not.toHaveBeenCalled()
  })

  it('lists the collection', async () => {
    const summary: RecipeSummary = {
      id: ID,
      serverSeq: 3,
      relations: ['mine'],
      author: { id: 'u1', displayName: 'Lena', avatarUrl: null },
      visibility: 'private',
      title: 'Pfannkuchen',
      servings: 4,
      durationMinutes: null,
      course: null,
      diets: [],
      difficulty: null,
      seasons: [],
      cuisine: null,
      ingredientNames: ['Mehl'],
      saved: false,
      savedAt: null,
      createdAt: '2026-01-01T10:00:00Z',
      updatedAt: '2026-01-01T10:00:00Z',
      image: null,
      imageSeq: 0,
    }
    stubFetch(() => Response.json({ recipes: [summary] }))

    await expect(recipesService.collection()).resolves.toEqual([summary])
    expect(fetch).toHaveBeenCalledWith('/api/v1/me/recipes', withSignal())
  })

  it('fills in the image fields a server from before the images leaves out', async () => {
    const { image, imageSeq, ...old } = makeRecipe({ id: ID })
    const filled = { ...old, image: null, imageSeq: 0 }
    expect(filled).toEqual({ ...old, image, imageSeq })

    stubFetch(() => Response.json(old))
    await expect(recipesService.get(ID)).resolves.toEqual(filled)
    await expect(recipesService.create({ id: ID, recipe: content })).resolves.toEqual(filled)
    await expect(recipesService.replace(ID, 4, content)).resolves.toEqual(filled)

    stubFetch(() => Response.json({ recipes: [old] }))
    await expect(recipesService.getMany([ID])).resolves.toEqual([filled])
    await expect(recipesService.collection()).resolves.toEqual([filled])
  })

  it('builds the address of an image', () => {
    expect(recipeImageUrl(ID, 'i1', 'preview')).toBe(`/api/v1/recipes/${ID}/images/i1/preview`)
  })

  it('replaces a recipe with the serverSeq the edit started from', async () => {
    stubFetch(() => Response.json(makeRecipe({ id: ID, serverSeq: 5 })))

    await expect(recipesService.replace(ID, 4, content)).resolves.toEqual(
      makeRecipe({ id: ID, serverSeq: 5 }),
    )
    expect(fetch).toHaveBeenCalledWith(
      `/api/v1/recipes/${ID}`,
      withSignal({
        method: 'PUT',
        headers: JSON_HEADERS,
        body: JSON.stringify({ baseSeq: 4, recipe: content }),
      }),
    )
  })

  it('passes RECIPE_OUTDATED on with its status', async () => {
    stubFetch(() => Response.json({ error: { code: 'RECIPE_OUTDATED' } }, { status: 409 }))

    await expect(recipesService.replace(ID, 4, content)).rejects.toMatchObject({
      code: 'RECIPE_OUTDATED',
      status: 409,
    })
  })

  it('deletes a recipe', async () => {
    stubFetch(() => new Response(null, { status: 204 }))

    await expect(recipesService.remove(ID)).resolves.toBeUndefined()
    expect(fetch).toHaveBeenCalledWith(`/api/v1/recipes/${ID}`, withSignal({ method: 'DELETE' }))
  })

  it('bookmarks a recipe and takes the bookmark away, without a body', async () => {
    stubFetch(() => new Response(null, { status: 204 }))

    await expect(recipesService.save(ID)).resolves.toBeUndefined()
    await expect(recipesService.unsave(ID)).resolves.toBeUndefined()

    const path = `/api/v1/recipes/${ID}/save`
    expect(vi.mocked(fetch).mock.calls).toEqual([
      [path, withSignal({ method: 'PUT' })],
      [path, withSignal({ method: 'DELETE' })],
    ])
  })

  it('passes the limit of bookmarks on with its status', async () => {
    stubFetch(() => Response.json({ error: { code: 'TOO_MANY_RECIPE_SAVES' } }, { status: 409 }))

    await expect(recipesService.save(ID)).rejects.toMatchObject({
      code: 'TOO_MANY_RECIPE_SAVES',
      status: 409,
    })
  })

  it('uploads an image: meta, large, preview, in this order and without a file name', async () => {
    const requests = stubXhr()
    const meta = { id: 'img1', baseSeq: 3, focusX: 0.25, focusY: 0.5, zoom: 2 }
    const large = new Uint8Array([1, 2, 3]).buffer
    const preview = new Uint8Array([4]).buffer

    const answer = recipesService.putImage(ID, { meta, large, preview })
    const [xhr] = requests
    xhr!.answer(200, { image: null, imageSeq: 4 })

    await expect(answer).resolves.toEqual({ image: null, imageSeq: 4 })
    expect(xhr!.url).toBe(`/api/v1/recipes/${ID}/image`)
    const parts = [...xhr!.body!.entries()] as [string, File][]
    expect(parts.map(([name, file]) => [name, file.type, file.name, file.size])).toEqual([
      ['meta', 'application/json', 'blob', JSON.stringify(meta).length],
      ['large', 'image/jpeg', 'blob', 3],
      ['preview', 'image/jpeg', 'blob', 1],
    ])
    expect(JSON.parse(await parts[0]![1].text())).toEqual(meta)
  })

  it('changes the crop and removes the image', async () => {
    stubFetch(() => Response.json({ image: null, imageSeq: 5 }))
    const crop = { imageId: 'img1', baseSeq: 3, focusX: 0.25, focusY: 0.5, zoom: 2 }

    await expect(recipesService.setImageCrop(ID, crop)).resolves.toEqual({
      image: null,
      imageSeq: 5,
    })
    await expect(recipesService.removeImage(ID, 4)).resolves.toMatchObject({ imageSeq: 5 })

    expect(vi.mocked(fetch).mock.calls.map(([url, init]) => [url, init?.method])).toEqual([
      [`/api/v1/recipes/${ID}/image/crop`, 'PUT'],
      [`/api/v1/recipes/${ID}/image?baseSeq=4`, 'DELETE'],
    ])
    expect(JSON.parse(vi.mocked(fetch).mock.calls[0]![1]!.body as string)).toEqual(crop)
  })
})
