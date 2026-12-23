import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'
import { nextTick } from 'vue'

import { createAppI18n } from '@/i18n'
import { makeRecipeImage } from '@/test/fixtures'
import type { RecipeImage } from '@/types/api'

import RecipePicture from '../RecipePicture.vue'

// jsdom loads no pictures and has no layout: the tests send `load` and
// `error` themselves. Where the crop ends up is CSS and only seen in a
// browser.

interface Props {
  recipeId: string
  title: string
  image: RecipeImage | null
  files?: { large: ArrayBuffer; preview: ArrayBuffer } | null
  source?: { recipeId: string; imageId: string }
  size?: 'tile' | 'head'
}

let wrapper: VueWrapper | undefined

beforeEach(() => {
  vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
  vi.restoreAllMocks()
})

async function mountPicture(props: Partial<Props> = {}) {
  const w = mount(RecipePicture, {
    props: { recipeId: 'r1', title: 'Linsencurry', image: makeRecipeImage({ id: 'i1' }), ...props },
    global: { plugins: [createAppI18n(['de'], null)] },
    attachTo: document.body,
  })
  wrapper = w
  // A tile is measured first.
  await nextTick()
  return w
}

const shown = (w: VueWrapper) => w.get('img').classes('photo--shown')

describe('RecipePicture', () => {
  it('is only the cover without an image', async () => {
    const w = await mountPicture({ image: null })

    expect(w.get('.cover').text()).toBe('Li')
    expect(w.element.children).toHaveLength(1)
  })

  it('shows the picture over the cover once it is loaded', async () => {
    const w = await mountPicture()

    expect(w.find('.cover').exists()).toBe(true)
    expect(shown(w)).toBe(false)

    await w.get('img').trigger('load')

    expect(shown(w)).toBe(true)
    expect(w.find('.cover').exists()).toBe(true)
  })

  it('shows a picture the browser has already at once', async () => {
    vi.spyOn(HTMLImageElement.prototype, 'complete', 'get').mockReturnValue(true)
    vi.spyOn(HTMLImageElement.prototype, 'naturalWidth', 'get').mockReturnValue(1600)

    expect(shown(await mountPicture())).toBe(true)
  })

  it.each([
    ['tile', 'preview', 'lazy'],
    ['head', 'large', undefined],
    [undefined, 'large', undefined],
  ] as const)('as %s it loads the %s file, loading %s', async (size, file, loading) => {
    const img = (await mountPicture({ size })).get('img')

    expect(img.attributes('src')).toBe(`/api/v1/recipes/r1/images/i1/${file}`)
    expect(img.attributes('loading')).toBe(loading)
  })

  it('sets loading before src, or the browser loads every tile at once', async () => {
    const names = (await mountPicture({ size: 'tile' })).get('img').element.getAttributeNames()

    expect(names).toContain('loading')
    expect(names.indexOf('loading')).toBeLessThan(names.indexOf('src'))
  })

  it('loads the large file in a tile that would enlarge the small one', async () => {
    vi.spyOn(HTMLElement.prototype, 'offsetWidth', 'get').mockReturnValue(366)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(274)
    vi.stubGlobal('devicePixelRatio', 3)

    const w = await mountPicture({ size: 'tile' })
    vi.unstubAllGlobals()

    expect(w.get('img').attributes('src')).toBe('/api/v1/recipes/r1/images/i1/large')
  })

  it('loads the picture of a copy not saved yet from the original', async () => {
    const wrapper = await mountPicture({
      image: makeRecipeImage({ id: 'own' }),
      source: { recipeId: 'r9', imageId: 'theirs' },
    })
    expect(wrapper.get('img').attributes('src')).toBe('/api/v1/recipes/r9/images/theirs/large')

    // Saved: the server has it at the copy itself.
    await wrapper.setProps({ source: undefined })
    expect(wrapper.get('img').attributes('src')).toMatch(/images\/own\/large$/)
  })

  it('hands the crop to the styles and moves the same picture for another one', async () => {
    const image = makeRecipeImage({ width: 1600, height: 800, focusX: 0.25, focusY: 0.75, zoom: 2 })
    const w = await mountPicture({ image })
    const img = w.get('img')
    await img.trigger('load')
    const style = (img.element as HTMLElement).style

    expect(style.getPropertyValue('--ratio')).toBe('2')
    expect(style.getPropertyValue('--focus-x')).toBe('0.25')
    expect(style.getPropertyValue('--focus-y')).toBe('0.75')
    expect(style.getPropertyValue('--zoom')).toBe('2')

    await w.setProps({ image: { ...image, focusX: 0.5 } })

    expect(w.get('img').element).toBe(img.element)
    expect(style.getPropertyValue('--focus-x')).toBe('0.5')
    expect(shown(w)).toBe(true)
  })

  it.each([
    ['another image', { image: makeRecipeImage({ id: 'i2' }) }],
    ['the same image ID in another recipe', { recipeId: 'r2' }],
  ])('starts with the cover again for %s', async (_, next) => {
    const w = await mountPicture()
    const old = w.get('img').element
    await w.get('img').trigger('load')

    await w.setProps(next)

    expect(w.get('img').element).not.toBe(old)
    expect(shown(w)).toBe(false)
  })

  it.each(['error', 'load'])('ignores a late %s of the picture before', async (type) => {
    const w = await mountPicture()
    const old = w.get('img').element
    await w.setProps({ image: makeRecipeImage({ id: 'i2' }) })

    old.dispatchEvent(new Event(type))
    await nextTick()

    // Still loading: neither hidden nor taken for loaded.
    expect(w.find('img').exists()).toBe(true)
    expect(shown(w)).toBe(false)

    await w.get('img').trigger('load')
    expect(shown(w)).toBe(true)
  })

  it('is the cover again once the image is removed', async () => {
    const w = await mountPicture()
    await w.get('img').trigger('load')

    await w.setProps({ image: null })

    expect(w.find('img').exists()).toBe(false)
    expect(w.find('.cover').exists()).toBe(true)
  })

  it('stays the cover when it cannot be loaded, and tries a new image', async () => {
    const w = await mountPicture()
    await w.get('img').trigger('error')

    expect(w.find('img').exists()).toBe(false)
    expect(w.get('.cover').text()).toBe('Li')

    await w.setProps({ image: makeRecipeImage({ id: 'i2' }) })
    expect(w.find('img').exists()).toBe(true)
  })

  it('tries again with the connection, and keeps a picture that is there without it', async () => {
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    const setOnline = async (value: boolean) => {
      online.mockReturnValue(value)
      window.dispatchEvent(new Event(value ? 'online' : 'offline'))
      await nextTick()
    }
    const w = await mountPicture()
    await w.get('img').trigger('load')
    await setOnline(false)
    expect(shown(w)).toBe(true)
    // It does not load a second time, so it must not wait for that.
    await setOnline(true)
    expect(shown(w)).toBe(true)
    await setOnline(false)

    await w.setProps({ image: makeRecipeImage({ id: 'i2' }) })
    await w.get('img').trigger('error')
    expect(w.find('img').exists()).toBe(false)

    await setOnline(true)
    expect(w.find('img').exists()).toBe(true)
  })

  it.each([
    ['tile', 'Linsencurry', ''],
    ['head', 'Linsencurry', 'Bild zu Linsencurry'],
    [undefined, ' Linsencurry ', 'Bild zu Linsencurry'],
    [undefined, ' ', 'Bild zum Rezept'],
  ] as const)('as %s of "%s" a screen reader hears "%s"', async (size, title, alt) => {
    const w = await mountPicture({ size, title })

    expect(w.get('img').attributes('alt')).toBe(alt)
  })

  describe('with the files of this device', () => {
    const files = () => ({
      large: new Uint8Array([1, 2, 3]).buffer,
      preview: new Uint8Array([4]).buffer,
    })
    const created: Blob[] = []
    const revoked: string[] = []

    // jsdom has no object URLs.
    beforeEach(() => {
      created.length = revoked.length = 0
      Object.assign(URL, {
        createObjectURL: (blob: Blob) => `blob:${created.push(blob)}`,
        revokeObjectURL: (url: string) => void revoked.push(url),
      })
    })

    afterEach(() => {
      wrapper?.unmount()
      wrapper = undefined
      Reflect.deleteProperty(URL, 'createObjectURL')
      Reflect.deleteProperty(URL, 'revokeObjectURL')
    })

    it.each([
      [undefined, 3],
      ['head', 3],
      ['tile', 1],
    ] as const)('as %s it shows the file with %i bytes', async (size, bytes) => {
      const w = await mountPicture({ size, files: files() })

      expect(w.get('img').attributes('src')).toBe('blob:1')
      expect(created.map((blob) => [blob.size, blob.type])).toEqual([[bytes, 'image/jpeg']])
    })

    it('keeps the picture when the same files are read again or cropped', async () => {
      const w = await mountPicture({ files: files() })
      const img = w.get('img').element
      await w.get('img').trigger('load')

      await w.setProps({ files: files(), image: makeRecipeImage({ id: 'i1', zoom: 2 }) })

      expect(w.get('img').element).toBe(img)
      expect(shown(w)).toBe(true)
      expect(created).toHaveLength(1)
      expect(revoked).toEqual([])
    })

    it('releases the file for another image and at the end', async () => {
      const w = await mountPicture({ files: files() })

      await w.setProps({ files: files(), image: makeRecipeImage({ id: 'i2' }) })
      expect(w.get('img').attributes('src')).toBe('blob:2')
      expect(revoked).toEqual(['blob:1'])

      await w.setProps({ files: null, image: makeRecipeImage({ id: 'i3' }) })
      expect(w.findAll('img').map((img) => img.attributes('src'))).toEqual([
        '/api/v1/recipes/r1/images/i3/large',
      ])
      expect(revoked).toEqual(['blob:1', 'blob:2'])

      await w.setProps({ files: files() })
      w.unmount()
      wrapper = undefined
      expect(revoked).toEqual(['blob:1', 'blob:2', 'blob:3'])
    })

    // Otherwise the cover would show after every upload, until the same
    // picture is loaded from the server.
    it('keeps showing the file once it is uploaded, below the one of the server', async () => {
      const w = await mountPicture({ files: files() })
      const local = w.get('img').element
      await w.get('img').trigger('load')

      await w.setProps({ files: null })

      const [below, above] = w.findAll('img')
      expect(below!.element).toBe(local)
      expect(below!.classes()).toContain('photo--shown')
      expect(revoked).toEqual([])
      expect(above!.attributes('src')).toBe('/api/v1/recipes/r1/images/i1/large')
      // One picture for a screen reader, not two.
      expect(w.findAll('img').map((img) => img.attributes('alt'))).toEqual([
        'Bild zu Linsencurry',
        '',
      ])

      await above!.trigger('error')
      expect(w.findAll('img').map((img) => img.element)).toEqual([local])
    })
  })
})
