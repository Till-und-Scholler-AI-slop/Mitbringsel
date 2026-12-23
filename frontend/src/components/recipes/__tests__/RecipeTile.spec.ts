import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mount, type VueWrapper } from '@vue/test-utils'

import { createAppI18n, type Locale } from '@/i18n'
import { fold, searchEntries, type CollectionEntry } from '@/services/recipeCollection'
import type { ImageMark, ImageStatus, ShownImage } from '@/stores/recipeImages'
import { makeNewImage, makeRecipeImage } from '@/test/fixtures'
import { createTestRouter } from '@/test/helpers'
import { createFakeStores, type FakeStoresContext } from '@/test/stores'

import RecipeTile from '../RecipeTile.vue'

function entry(overrides: Partial<CollectionEntry> = {}): CollectionEntry {
  const title = overrides.title ?? 'Linsencurry'
  return {
    id: 'r1',
    mine: true,
    draft: false,
    opensEditor: false,
    title,
    servings: 4,
    durationMinutes: 35,
    visibility: 'households',
    image: null,
    author: { id: 'u1', displayName: 'Lena', avatarUrl: null },
    copiedFrom: null,
    saved: false,
    bookmarkedAt: null,
    createdAt: '2026-01-01T10:00:00Z',
    course: null,
    diets: [],
    difficulty: null,
    seasons: [],
    cuisine: null,
    ingredientNames: [],
    folded: { title: fold(title), ingredients: [] },
    ...overrides,
  }
}

let wrapper: VueWrapper | undefined
let fake: FakeStoresContext
// What the store says about the image of the own recipe `r1`.
let shown: ShownImage
let ofDraft: ShownImage
let status: ImageStatus | null

beforeEach(() => {
  shown = { key: '', image: null, files: null }
  ofDraft = shown
  status = null
  fake = createFakeStores({
    overrides: {
      recipes: {
        shownImage: () => shown,
        draftImage: () => ({ ...ofDraft, onlyInThisTab: false }),
        imageStatus: () => status,
      },
    },
  })
})

afterEach(() => {
  wrapper?.unmount()
  wrapper = undefined
})

async function mountTile(e: CollectionEntry, locale: Locale = 'en', query = '') {
  const router = createTestRouter()
  await router.push('/recipes')
  // The hit as the area finds it for `query`.
  const hit = query ? (searchEntries([e], query)[0]?.hit ?? null) : null
  wrapper = mount(RecipeTile, {
    props: { entry: e, hit, query },
    global: { plugins: [createAppI18n([locale], null), router, fake.pinia] },
    attachTo: document.body,
  })
  return wrapper
}

const marks = (w: VueWrapper) => w.findAll('.mark').map((m) => m.text())

describe('RecipeTile', () => {
  it('is one link, named by the title alone, to the read page', async () => {
    const w = await mountTile(entry())

    const links = w.findAll('a')
    expect(links).toHaveLength(1)
    expect(links[0]!.text()).toBe('Linsencurry')
    expect(links[0]!.attributes('href')).toBe('/recipes/r1')
    expect(w.get('h2').text()).toBe('Linsencurry')
  })

  it('opens a draft never saved in the editor', async () => {
    const w = await mountTile(entry({ id: 'd1', draft: true, opensEditor: true }))

    expect(w.get('a').attributes('href')).toBe('/recipes/d1/edit')
  })

  it('hides the cover from screen readers and shows two letters of the title', async () => {
    const w = await mountTile(entry())

    const cover = w.get('.cover')
    expect(cover.attributes('aria-hidden')).toBe('true')
    expect(cover.text()).toBe('Li')
  })

  describe('image not sent yet', () => {
    const waiting = (mark: ImageMark): ImageStatus => ({
      key: 'k',
      kind: 'new',
      mark,
      onlyInThisTab: false,
      progress: 40,
      code: null,
      conflict: null,
    })

    beforeEach(() => {
      Object.assign(URL, { createObjectURL: () => 'blob:mine', revokeObjectURL: vi.fn() })
      shown = { key: 'local/i2', image: makeRecipeImage({ id: 'i2' }), files: makeNewImage() }
    })

    afterEach(() => {
      wrapper?.unmount()
      wrapper = undefined
      Reflect.deleteProperty(URL, 'createObjectURL')
      Reflect.deleteProperty(URL, 'revokeObjectURL')
    })

    it.each<[ImageMark, string]>([
      ['imageWaits', 'Bild wartet'],
      ['changeWaits', 'Änderung wartet'],
      ['sending', 'Wird gesendet'],
      ['refused', 'Nicht gesendet'],
    ])('shows it in place of the old one, with the mark %s after the title', async (mark, text) => {
      status = waiting(mark)
      const w = await mountTile(entry({ image: makeRecipeImage({ id: 'i1' }) }), 'de')

      expect(w.findAll('img').map((img) => img.attributes('src'))).toEqual(['blob:mine'])
      const found = w.get('.image-mark')
      expect(found.text()).toBe(text)
      expect(found.find('button').exists()).toBe(false)
      const afterTitle =
        w.get('h2').element.compareDocumentPosition(found.element) &
        Node.DOCUMENT_POSITION_FOLLOWING
      expect(afterTitle).toBeTruthy()
    })

    // The tile has the title of the draft: with the old picture, or none,
    // a photo chosen for it would look lost.
    it('shows the image of the draft on the tile of a draft, and only there', async () => {
      ofDraft = shown
      shown = { key: 'i1', image: makeRecipeImage({ id: 'i1' }), files: null }

      const draft = await mountTile(entry({ draft: true }))
      expect(draft.findAll('img').map((img) => img.attributes('src'))).toEqual(['blob:mine'])
      draft.unmount()

      const saved = await mountTile(entry())
      expect(saved.get('img').attributes('src')).toContain('/images/i1/')
    })

    it("asks the store only about the user's own recipes", async () => {
      status = waiting('imageWaits')
      const image = makeRecipeImage({ id: 'i1' })
      const w = await mountTile(entry({ mine: false, image }))

      expect(w.get('img').attributes('src')).toContain('/images/i1/')
      expect(w.find('.image-mark').exists()).toBe(false)
    })
  })

  it('shows the image of the entry; its title stays all a screen reader hears', async () => {
    const w = await mountTile(entry({ mine: false, image: makeRecipeImage({ id: 'i1' }) }))

    const img = w.get('img')
    expect(img.attributes('src')).toBe('/api/v1/recipes/r1/images/i1/preview')
    expect(img.attributes('alt')).toBe('')
    expect(w.get('a').text()).toBe('Linsencurry')
  })

  it('keeps the whole long title in the DOM', async () => {
    const long = 'Linsencurry mit Spinat, Kokosmilch und viel zu vielen Zutaten '.repeat(3).trim()
    const w = await mountTile(entry({ title: long }))

    expect(w.get('a').text()).toBe(long)
  })

  it('names a draft without a title "Untitled", without letters on the cover', async () => {
    const w = await mountTile(entry({ title: '', draft: true, opensEditor: true }))

    expect(w.get('a').text()).toBe('Untitled')
    expect(w.get('.cover').text()).toBe('')
  })

  it.each<[Partial<CollectionEntry>, Locale, string]>([
    [{}, 'en', '35\u00a0min · 4 servings'],
    [{}, 'de', '35\u00a0Min. · 4 Portionen'],
    [{ durationMinutes: 75, servings: 1 }, 'en', '1\u00a0h 15\u00a0min · 1 serving'],
    [{ durationMinutes: 60, servings: 1 }, 'de', '1\u00a0Std. · 1 Portion'],
    [{ durationMinutes: null, servings: 10 }, 'de', '10 Portionen'],
  ])('says how long and for how many: %o in %s', async (overrides, locale, text) => {
    const w = await mountTile(entry(overrides), locale)

    expect(w.get('.details').text()).toBe(text)
  })

  it.each<[CollectionEntry['visibility'], Locale, string]>([
    ['private', 'en', 'Private'],
    ['households', 'en', 'Households'],
    ['public', 'en', 'Public'],
    ['private', 'de', 'Privat'],
    ['households', 'de', 'Haushalte'],
    ['public', 'de', 'Öffentlich'],
  ])('marks who sees an own %s recipe (%s)', async (visibility, locale, text) => {
    const w = await mountTile(entry({ visibility }), locale)

    expect(marks(w)).toEqual([text])
  })

  it('marks a draft as such instead of who sees it', async () => {
    const w = await mountTile(entry({ draft: true, visibility: 'private' }), 'de')

    expect(marks(w)).toEqual(['Entwurf'])
  })

  it('names the author of the original of an own copy', async () => {
    const w = await mountTile(entry({ visibility: 'private', copiedFrom: 'Sophie' }), 'de')

    expect(marks(w)).toEqual(['Privat'])
    expect(w.get('.copied').text()).toBe('nach Sophie')
  })

  it("names the author of someone else's recipe instead of who sees it", async () => {
    const w = await mountTile(
      entry({
        mine: false,
        visibility: 'households',
        author: { id: 'u2', displayName: 'Sophie', avatarUrl: null },
      }),
    )

    expect(marks(w)).toEqual([])
    const author = w.get('.author')
    expect(author.get('.author-name').text()).toBe('Sophie')
    // The avatar is decoration: the name stands next to it.
    expect(author.get('.avatar').attributes('aria-hidden')).toBe('true')
    // Still one link, named by the title alone.
    expect(w.findAll('a')).toHaveLength(1)
  })

  it('shows the picture of the author where there is one', async () => {
    const w = await mountTile(
      entry({
        mine: false,
        author: { id: 'u2', displayName: 'Sophie', avatarUrl: 'https://example.com/s.png' },
      }),
    )

    expect(w.get('.author img').attributes('src')).toBe('https://example.com/s.png')
    expect(w.get('.author-name').text()).toBe('Sophie')
  })

  it('names no author of an own recipe', async () => {
    const w = await mountTile(entry())

    expect(w.find('.author').exists()).toBe(false)
  })

  it.each<[Locale, string]>([
    ['en', 'saved'],
    ['de', 'gemerkt'],
  ])(
    'marks a saved recipe with a bookmark, named for screen readers (%s)',
    async (locale, text) => {
      const w = await mountTile(entry({ mine: false, saved: true }), locale)

      const bookmark = w.get('.bookmark')
      expect(bookmark.get('svg').attributes('aria-hidden')).toBe('true')
      expect(bookmark.get('.sr-only').text()).toBe(text)
      // After the title, so a screen reader hears the title first.
      const order = w.get('h2').element.compareDocumentPosition(bookmark.element)
      expect(order & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    },
  )

  it('shows no bookmark on a recipe not saved', async () => {
    const w = await mountTile(entry({ mine: false }))

    expect(w.find('.bookmark').exists()).toBe(false)
  })

  describe('search hit', () => {
    const withIngredients = (title: string, names: string[]) =>
      entry({
        title,
        ingredientNames: names,
        folded: { title: fold(title), ingredients: names.map(fold) },
      })

    it('highlights the hit in the title, the link keeps its name', async () => {
      const w = await mountTile(entry({ title: 'Straßenpizza' }), 'de', 'strasse')

      expect(w.get('h2 mark').text()).toBe('Straße')
      expect(w.get('a').text()).toBe('Straßenpizza')
      expect(w.find('.ingredient').exists()).toBe(false)
    })

    it('else names the first matching ingredient with the hit highlighted', async () => {
      const w = await mountTile(
        withIngredients('Kürbissuppe', ['Kürbis', 'Rote Linsen', 'Linsen']),
        'de',
        'lins',
      )

      expect(w.get('h2').find('mark').exists()).toBe(false)
      expect(w.get('.ingredient').text()).toBe('Zutat: Rote Linsen')
      expect(w.get('.ingredient mark').text()).toBe('Lins')
    })

    it('speaks English', async () => {
      const w = await mountTile(withIngredients('Soup', ['Red lentils']), 'en', 'lent')

      expect(w.get('.ingredient').text()).toBe('Ingredient: Red lentils')
    })

    it('shows the text without a highlight where the hit cannot be mapped back', async () => {
      // "Σ" at the end of a word folds to "ς" in the title, to "σ" alone.
      const w = await mountTile(withIngredients('Suppe', ['ΟΔΟΣ']), 'de', 'οδο')

      expect(w.get('.ingredient').text()).toBe('Zutat: ΟΔΟΣ')
      expect(w.find('mark').exists()).toBe(false)
    })

    it('shows no ingredient line without a search', async () => {
      const w = await mountTile(withIngredients('Kürbissuppe', ['Rote Linsen']))

      expect(w.find('.ingredient').exists()).toBe(false)
      expect(w.find('mark').exists()).toBe(false)
    })
  })
})
