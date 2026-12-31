import { describe, expect, it } from 'vitest'

import {
  areaCounts,
  collectionAreas,
  fold,
  hitRange,
  otherAreasWithHits,
  searchEntries,
  sortEntries,
  sortFor,
  sortOptions,
  type CollectionEntry,
  type CollectionSources,
  type RecipeSort,
} from '../recipeCollection'
import { emptyRecipeContent, type RecipeDraft } from '../recipeContent'
import { asCopy, type SavedCopy } from '../savedRecipes'
import { draftChanges as editorDraftChanges } from '@/composables/useRecipeDraft'
import type { MineEntry } from '@/stores/recipes'
import { createFakeStores } from '@/test/stores'
import { makeRecipe, makeRecipeImage } from '@/test/fixtures'
import type { Recipe, RecipeIngredient, RecipeSummary } from '@/types/api'

const ME = { id: 'u1', displayName: 'Lena', avatarUrl: null }
const SOPHIE = { id: 'u2', displayName: 'Sophie', avatarUrl: null }

function ingredient(name: string): RecipeIngredient {
  return {
    name,
    quantity: null,
    unit: null,
    note: null,
    optional: false,
    section: null,
    step: null,
  }
}

function recipe(overrides: Partial<Recipe> = {}): Recipe {
  return makeRecipe({ author: ME, ...overrides })
}

// The only factory for summaries: `saved`, `savedAt` and the relation
// "saved" come together from `bookmarkedAt`, as the server sends them.
function summary(
  overrides: Omit<Partial<RecipeSummary>, 'saved' | 'savedAt'> = {},
  bookmarkedAt: string | null = null,
): RecipeSummary {
  const relations = overrides.relations ?? ['household']
  return {
    id: 's1',
    serverSeq: 1,
    author: SOPHIE,
    visibility: 'households',
    title: 'Shakshuka',
    servings: 2,
    durationMinutes: 30,
    course: null,
    diets: [],
    difficulty: null,
    seasons: [],
    cuisine: null,
    ingredientNames: [],
    createdAt: '2026-01-01T10:00:00Z',
    updatedAt: '2026-01-01T10:00:00Z',
    image: null,
    imageSeq: 0,
    ...overrides,
    relations: bookmarkedAt && !relations.includes('saved') ? [...relations, 'saved'] : relations,
    saved: bookmarkedAt !== null,
    savedAt: bookmarkedAt,
  }
}

const BOOKMARKED = '2026-04-01T10:00:00Z'

function draft(overrides: Partial<RecipeDraft> = {}): RecipeDraft {
  return {
    id: 'd1',
    baseSeq: null,
    content: { ...emptyRecipeContent(), title: 'Entwurf' },
    editor: null,
    createdAt: '2026-02-01T10:00:00Z',
    updatedAt: '2026-02-01T10:00:00Z',
    ...overrides,
  }
}

function own(r: Recipe | null, d: RecipeDraft | null = null): MineEntry {
  return { id: (r?.id ?? d?.id)!, recipe: r, draft: d }
}

// A draft counts as a change unless its title is the recipe's: enough to
// tell both cases apart without the editor's rules.
const draftChanges: CollectionSources['draftChanges'] = (d, r) => !r || d.content.title !== r.title

function areas(
  mine: MineEntry[] = [],
  collection: RecipeSummary[] = [],
  savedCopies: SavedCopy[] | null = null,
) {
  return collectionAreas({ mine, collection, savedCopies, draftChanges })
}

function entry(overrides: Partial<CollectionEntry> = {}): CollectionEntry {
  const title = overrides.title ?? 'Rezept'
  const ingredientNames = overrides.ingredientNames ?? []
  return {
    id: 'e1',
    mine: true,
    draft: false,
    opensEditor: false,
    title,
    servings: 4,
    durationMinutes: null,
    visibility: 'private',
    image: null,
    author: ME,
    copiedFrom: null,
    saved: false,
    bookmarkedAt: null,
    createdAt: '2026-01-01T10:00:00Z',
    course: null,
    diets: [],
    difficulty: null,
    seasons: [],
    cuisine: null,
    ingredientNames,
    folded: { title: fold(title), ingredients: ingredientNames.map(fold) },
    ...overrides,
  }
}

const ids = (list: { id: string }[]) => list.map((e) => e.id)

describe('collectionAreas', () => {
  it('builds the areas from the real recipes store, never "mine" from its collection', async () => {
    const { stores, services } = createFakeStores({ userId: ME.id })
    const kept = recipe({ id: 'm1', title: 'Behalten' })
    const deleted = recipe({ id: 'm2', title: 'Gelöscht' })
    services.recipes.collection.mockResolvedValueOnce([
      summary({ id: 'm1', relations: ['mine'], author: ME, title: 'Behalten' }),
      summary({ id: 'm2', relations: ['mine'], author: ME, title: 'Gelöscht' }),
      summary({ id: 'h1', relations: ['household'] }),
      summary({ id: 's1', relations: [] }, BOOKMARKED),
    ])
    services.recipes.getMany.mockResolvedValueOnce([kept, deleted])
    await stores.recipes.sync()
    // Deleted here after the sync: the collection still names it.
    await stores.recipes.remove('m2')
    expect(stores.recipes.collection.map((e) => e.id)).toContain('m2')

    const a = collectionAreas({
      mine: stores.recipes.mine,
      collection: stores.recipes.collection,
      draftChanges: editorDraftChanges,
    })

    expect(ids(a.mine)).toEqual(['m1'])
    expect(ids(a.households)).toEqual(['h1'])
    expect(ids(a.saved)).toEqual(['s1'])
    expect(areaCounts(a)).toEqual({ mine: 1, households: 1, saved: 1 })
    expect(otherAreasWithHits(a, 'saved', 'gelöscht')).toEqual([])
  })

  it('puts own recipes in "mine", household ones in "households" and saved ones in "saved"', () => {
    const a = areas(
      [own(recipe({ id: 'm1' }))],
      [
        summary({ id: 'm1', relations: ['mine'], author: ME }),
        summary({ id: 'h1', relations: ['household'] }),
        summary({ id: 's1', relations: [] }, BOOKMARKED),
        summary({ id: 'hs', relations: ['household'] }, BOOKMARKED),
      ],
    )
    expect(ids(a.mine)).toEqual(['m1'])
    expect(ids(a.households)).toEqual(['h1', 'hs'])
    expect(ids(a.saved)).toEqual(['s1', 'hs'])
  })

  it.each([
    { relations: ['mine'] as const, households: false },
    { relations: ['mine', 'household'] as const, households: false },
    { relations: ['household'] as const, households: true },
  ])('a summary with $relations is in "households": $households', ({ relations, households }) => {
    const a = areas([], [summary({ id: 'x', relations: [...relations] })])
    expect(a.households.length > 0).toBe(households)
  })

  it('takes "mine" from the store, not from the summaries', () => {
    // The summary is older than the stored recipe, or not there yet.
    const a = areas(
      [own(recipe({ id: 'm1', title: 'Neu' }))],
      [summary({ id: 'm1', relations: ['mine'], title: 'Alt' })],
    )
    expect(a.mine.map((e) => e.title)).toEqual(['Neu'])
  })

  it('never builds "mine" from summaries with the relation "mine"', () => {
    const a = areas(
      [own(recipe({ id: 'm1' })), own(null, draft({ id: 'd1' }))],
      [
        // Named by the last sync: m1 is stored here too, gone was deleted
        // here since, d1 was saved meanwhile in another tab.
        summary({ id: 'm1', relations: ['mine'], author: ME }),
        summary({ id: 'gone', relations: ['mine'], author: ME }),
        summary({ id: 'd1', relations: ['mine'], author: ME }),
        summary({ id: 'mh', relations: ['mine', 'household'], author: ME }),
      ],
    )
    expect(ids(a.mine)).toEqual(['m1', 'd1'])
    expect(a.households).toEqual([])
    expect(a.saved).toEqual([])
    expect(areaCounts(a)).toEqual({ mine: 2, households: 0, saved: 0 })
    expect(otherAreasWithHits(a, 'saved', 'a')).toEqual([{ area: 'mine', count: 1 }])
  })

  it('reads when a summary was bookmarked', () => {
    const a = areas([], [summary({ id: 's1', relations: [] }, BOOKMARKED)])
    expect(a.saved[0]).toMatchObject({ saved: true, bookmarkedAt: BOOKMARKED })
  })

  it('reads a saved recipe in full', () => {
    const [e] = areas([
      own(
        recipe({
          id: 'm1',
          title: 'Linsencurry',
          servings: 3,
          durationMinutes: 35,
          visibility: 'households',
          course: 'main',
          diets: ['vegetarian', 'vegan'],
          difficulty: 'easy',
          seasons: ['winter'],
          cuisine: 'indian',
          ingredients: [ingredient('Rote Linsen'), ingredient('Kokosmilch')],
          copiedFrom: { recipeId: 'o1', authorName: 'Sophie' },
          createdAt: '2026-03-01T10:00:00Z',
          image: makeRecipeImage({ id: 'img1' }),
          imageSeq: 9,
        }),
      ),
    ]).mine
    expect(e).toEqual({
      id: 'm1',
      mine: true,
      draft: false,
      opensEditor: false,
      title: 'Linsencurry',
      servings: 3,
      durationMinutes: 35,
      visibility: 'households',
      image: makeRecipeImage({ id: 'img1' }),
      author: ME,
      copiedFrom: 'Sophie',
      saved: false,
      bookmarkedAt: null,
      createdAt: '2026-03-01T10:00:00Z',
      course: 'main',
      diets: ['vegetarian', 'vegan'],
      difficulty: 'easy',
      seasons: ['winter'],
      cuisine: 'indian',
      ingredientNames: ['Rote Linsen', 'Kokosmilch'],
      folded: { title: 'linsencurry', ingredients: ['rote linsen', 'kokosmilch'] },
    })
  })

  it('shows the image of a summary, and of the saved recipe below a draft', () => {
    const image = makeRecipeImage({ id: 'img1' })
    const changed = { ...emptyRecipeContent(), title: 'Neu' }
    const a = areas(
      [
        own(recipe({ id: 'm1', image, imageSeq: 9 }), draft({ id: 'm1', content: changed })),
        own(null, draft({ id: 'd1', content: changed })),
      ],
      [{ ...summary({ id: 'h1' }), image, imageSeq: 9 }],
    )
    expect(a.mine.map((e) => [e.id, e.draft, e.image])).toEqual([
      ['m1', true, image],
      ['d1', true, null],
    ])
    expect(a.households[0]?.image).toEqual(image)
  })

  it('reads a summary of someone else', () => {
    const [e] = areas(
      [],
      [
        summary({
          id: 'h1',
          title: 'Käsespätzle',
          ingredientNames: ['Bergkäse'],
          durationMinutes: null,
          cuisine: 'german',
        }),
      ],
    ).households
    expect(e).toMatchObject({
      id: 'h1',
      mine: false,
      draft: false,
      opensEditor: false,
      author: SOPHIE,
      copiedFrom: null,
      durationMinutes: null,
      cuisine: 'german',
      folded: { title: 'kasespatzle', ingredients: ['bergkase'] },
    })
  })

  describe('with the copies on this device', () => {
    // The same recipe as the server names it and as the device keeps it.
    const full = recipe({
      id: 's1',
      author: SOPHIE,
      visibility: 'households',
      title: 'Käsespätzle',
      servings: 3,
      durationMinutes: 40,
      course: 'main',
      diets: ['vegetarian'],
      difficulty: 'easy',
      seasons: ['winter'],
      cuisine: 'german',
      image: makeRecipeImage(),
      imageSeq: 2,
      ingredients: [ingredient('Bergkäse'), ingredient('Mehl')],
      createdAt: '2026-01-02T10:00:00Z',
    })
    const copy: SavedCopy = { id: 's1', savedAt: BOOKMARKED, recipe: asCopy(full) }

    it('shows a copy exactly as the collection shows the recipe', () => {
      const { ingredients, title, servings, durationMinutes, createdAt } = full
      const { course, diets, difficulty, seasons, cuisine, image, imageSeq } = full
      const named = summary(
        {
          ...{ title, servings, durationMinutes, createdAt, image, imageSeq },
          ...{ course, diets, difficulty, seasons, cuisine },
          relations: [],
          ingredientNames: ingredients.map((i) => i.name),
        },
        BOOKMARKED,
      )

      const fromDevice = areas([], [], [copy]).saved

      expect(fromDevice).toEqual(areas([], [named]).saved)
      expect(fromDevice).toHaveLength(1)
      expect(fromDevice[0]).toMatchObject({ mine: false, saved: true, bookmarkedAt: BOOKMARKED })
    })

    it('takes "saved" only from the copies, the other areas as before', () => {
      const mine = own(recipe({ id: 'm1' }))
      const collection = [
        summary({ id: 'h1', relations: ['household'] }, BOOKMARKED),
        summary({ id: 's2', relations: [] }, BOOKMARKED),
      ]

      const a = areas([mine], collection, [copy])

      expect(ids(a.mine)).toEqual(['m1'])
      expect(ids(a.households)).toEqual(['h1'])
      expect(ids(a.saved)).toEqual(['s1'])
      // Given but empty: nothing is on the device, whatever the server named.
      expect(areas([mine], collection, []).saved).toEqual([])
    })

    it('searches, sorts and counts the copies', () => {
      const second: SavedCopy = {
        id: 's2',
        savedAt: '2026-05-01T10:00:00Z',
        recipe: asCopy(recipe({ id: 's2', title: 'Apfelkuchen', author: SOPHIE })),
      }
      const a = areas([], [], [copy, second])

      expect(ids(sortEntries(a.saved, 'lastSaved', 'de'))).toEqual(['s2', 's1'])
      expect(searchEntries(a.saved, 'bergkase').map((r) => r.entry.id)).toEqual(['s1'])
      expect(otherAreasWithHits(a, 'mine', 'spatzle')).toEqual([{ area: 'saved', count: 1 }])
      expect(areaCounts(a)).toEqual({ mine: 0, households: 0, saved: 2 })
    })
  })

  describe('drafts', () => {
    it('shows a draft never saved with its own data, opening the editor', () => {
      const d = draft({
        id: 'd1',
        content: {
          ...emptyRecipeContent(),
          title: '  Ofengemüse ',
          servings: 2,
          durationMinutes: 50,
          diets: ['vegan'],
          ingredients: [{ name: 'Kürbis' }],
        },
        createdAt: '2026-02-01T10:00:00Z',
      })
      const [e] = areas([own(null, d)]).mine
      expect(e).toMatchObject({
        id: 'd1',
        mine: true,
        draft: true,
        opensEditor: true,
        title: 'Ofengemüse',
        servings: 2,
        durationMinutes: 50,
        visibility: 'households',
        author: null,
        copiedFrom: null,
        createdAt: '2026-02-01T10:00:00Z',
        diets: ['vegan'],
        course: null,
        seasons: [],
        ingredientNames: ['Kürbis'],
      })
    })

    it('shows the changes of a draft of a saved recipe, which opens its read page', () => {
      const r = recipe({
        id: 'm1',
        title: 'Alt',
        createdAt: '2026-01-05T10:00:00Z',
        copiedFrom: { recipeId: 'o1', authorName: 'Sophie' },
      })
      const d = draft({ id: 'm1', baseSeq: 1, content: { ...emptyRecipeContent(), title: 'Neu' } })
      const [e] = areas([own(r, d)]).mine
      expect(e).toMatchObject({
        draft: true,
        opensEditor: false,
        title: 'Neu',
        author: ME,
        copiedFrom: 'Sophie',
        createdAt: '2026-01-05T10:00:00Z',
      })
    })

    it('shows a draft that changes nothing as the saved recipe', () => {
      const r = recipe({ id: 'm1', title: 'Gleich', servings: 4 })
      const d = draft({
        id: 'm1',
        content: { ...emptyRecipeContent(), title: 'Gleich', servings: 9 },
      })
      const [e] = areas([own(r, d)]).mine
      expect(e).toMatchObject({ draft: false, servings: 4 })
    })

    it('falls back to the saved title, or none, for a blank draft title', () => {
      const r = recipe({ id: 'm1', title: 'Gespeichert' })
      const blank = { ...emptyRecipeContent(), title: '  ' }
      const a = areas([
        own(r, draft({ id: 'm1', content: blank })),
        own(null, draft({ content: blank })),
      ])
      expect(a.mine.map((e) => e.title)).toEqual(['Gespeichert', ''])
    })

    it('counts drafts in "mine"', () => {
      const a = areas(
        [own(recipe({ id: 'm1' })), own(null, draft({ id: 'd1' }))],
        [summary({ id: 'h1' })],
      )
      expect(areaCounts(a)).toEqual({ mine: 2, households: 1, saved: 0 })
    })
  })
})

describe('fold', () => {
  it.each([
    { text: 'Käse', want: 'kase' },
    { text: 'KÄSE', want: 'kase' },
    { text: 'Crème brûlée', want: 'creme brulee' },
    { text: 'Straße', want: 'strasse' },
    { text: 'STRAẞE', want: 'strasse' },
    { text: 'Jalapeño', want: 'jalapeno' },
    // Decomposed input (NFD) folds the same as composed.
    { text: 'Käse', want: 'kase' },
    { text: '  Rote   Linsen ', want: 'rote linsen' },
    { text: '', want: '' },
  ])('"$text" folds to "$want"', ({ text, want }) => {
    expect(fold(text)).toBe(want)
  })
})

describe('searchEntries', () => {
  const kaese = entry({ id: 'k', title: 'Käsespätzle', ingredientNames: ['Spätzle', 'Bergkäse'] })
  const strasse = entry({ id: 's', title: 'Straßenpizza', ingredientNames: ['Mehl'] })
  const curry = entry({
    id: 'c',
    title: 'Curry',
    ingredientNames: ['Reis', 'Weiße Bohnen', 'Kreuzkümmel'],
  })
  const all = [kaese, strasse, curry]

  it('returns every entry without a hit for a blank query', () => {
    expect(searchEntries(all, '')).toEqual(all.map((e) => ({ entry: e, hit: null })))
    expect(searchEntries(all, '   ')).toEqual(all.map((e) => ({ entry: e, hit: null })))
  })

  it.each([
    { query: 'kase', want: ['k'] },
    { query: 'KÄSE', want: ['k'] },
    { query: ' spätz ', want: ['k'] },
    { query: 'strasse', want: ['s'] },
    { query: 'straße', want: ['s'] },
    { query: 'weisse', want: ['c'] },
    { query: 'e', want: ['k', 's', 'c'] },
    { query: 'kummel', want: ['c'] },
    { query: 'tofu', want: [] },
    // Only combining marks: nothing left to look for.
    { query: '́', want: [] },
  ])('"$query" finds $want', ({ query, want }) => {
    expect(ids(searchEntries(all, query).map((r) => r.entry))).toEqual(want)
  })

  it('keeps the order of the entries', () => {
    expect(ids(searchEntries([curry, kaese], 'e').map((r) => r.entry))).toEqual(['c', 'k'])
  })

  it.each([
    // Where the folded query starts in the folded text, not in the original.
    { e: kaese, query: 'SPÄTZ', hit: { field: 'title', at: 4 } },
    { e: strasse, query: 'senp', hit: { field: 'title', at: 5 } },
    // The title wins over an ingredient.
    { e: kaese, query: 'spätzle', hit: { field: 'title', at: 4 } },
    // Else the first matching ingredient.
    { e: kaese, query: 'berg', hit: { field: 'ingredient', index: 1, at: 0 } },
    { e: curry, query: 'ei', hit: { field: 'ingredient', index: 0, at: 1 } },
  ])('"$query" in "$e.title" hits $hit', ({ e, query, hit }) => {
    expect(searchEntries([e], query)[0]!.hit).toEqual(hit)
  })
})

describe('hitRange', () => {
  const kaese = entry({ id: 'k', title: 'Käsespätzle', ingredientNames: ['Spätzle', 'Bergkäse'] })
  const strasse = entry({ id: 's', title: 'Straßenpizza', ingredientNames: ['Mehl'] })
  const curry = entry({
    id: 'c',
    title: 'Curry',
    ingredientNames: ['Reis', 'Weiße Bohnen', 'Kreuzkümmel'],
  })

  // The field of the hit of `query` in `e`, and its range in the original text.
  function highlighted(e: CollectionEntry, query: string) {
    const hit = searchEntries([e], query)[0]!.hit!
    return {
      field: hit.field,
      ...(hit.field === 'ingredient' && { index: hit.index }),
      range: hitRange(e, hit, query),
    }
  }

  it.each([
    // In the title, mapped back per character.
    { e: kaese, query: 'spatz', hit: { field: 'title', range: { start: 4, end: 9 } } },
    { e: kaese, query: 'KÄSE', hit: { field: 'title', range: { start: 0, end: 4 } } },
    // "ß" folds to "ss": two folded characters are one in the title.
    { e: strasse, query: 'strasse', hit: { field: 'title', range: { start: 0, end: 6 } } },
    { e: strasse, query: 'ssen', hit: { field: 'title', range: { start: 4, end: 7 } } },
    // Half of "ss" still marks the whole "ß".
    { e: strasse, query: 'stras', hit: { field: 'title', range: { start: 0, end: 5 } } },
    { e: strasse, query: 'senp', hit: { field: 'title', range: { start: 4, end: 8 } } },
    // The title wins over an ingredient.
    { e: kaese, query: 'spätzle', hit: { field: 'title', range: { start: 4, end: 11 } } },
    // Else the first matching ingredient, with its range.
    {
      e: kaese,
      query: 'berg',
      hit: { field: 'ingredient', index: 1, range: { start: 0, end: 4 } },
    },
    {
      e: curry,
      query: 'eisse bo',
      // "ß" in the middle: the range in "Weiße" is shorter than the folded one.
      hit: { field: 'ingredient', index: 1, range: { start: 1, end: 8 } },
    },
    {
      e: curry,
      query: 'ei',
      hit: { field: 'ingredient', index: 0, range: { start: 1, end: 3 } },
    },
    // Not mapped back: the title folds "Σ" at the end of a word to "ς",
    // character by character it folds to "σ". No range, no highlight.
    { e: entry({ title: 'ΟΔΟΣ' }), query: 'οδο', hit: { field: 'title', range: undefined } },
  ])('"$query" in "$e.title" marks $hit', ({ e, query, hit }) => {
    expect(highlighted(e, query)).toStrictEqual(hit)
  })

  it('marks a decomposed letter with its combining mark', () => {
    const e = entry({ title: 'Käse' })
    expect(highlighted(e, 'ka')).toEqual({
      field: 'title',
      range: { start: 0, end: 3 },
    })
  })

  it('maps the range across runs of white space', () => {
    const e = entry({ title: 'Rote   Linsen' })
    expect(highlighted(e, 'rote l')).toEqual({
      field: 'title',
      range: { start: 0, end: 8 },
    })
  })

  it('marks an emoji title by code units', () => {
    const e = entry({ title: '🍲 Suppe' })
    expect(highlighted(e, 'sup')).toEqual({
      field: 'title',
      range: { start: 3, end: 6 },
    })
  })
})

describe('otherAreasWithHits', () => {
  const a = {
    mine: [entry({ id: 'm', title: 'Linsensuppe' })],
    households: [
      entry({ id: 'h1', title: 'Linsencurry', mine: false }),
      entry({ id: 'h2', title: 'Dal', ingredientNames: ['Linsen'], mine: false }),
    ],
    saved: [entry({ id: 's', title: 'Pizza', mine: false })],
  }

  it('counts the hits of the other areas, in the order of the areas', () => {
    expect(otherAreasWithHits(a, 'saved', 'linsen')).toEqual([
      { area: 'mine', count: 1 },
      { area: 'households', count: 2 },
    ])
  })

  it('leaves out the current area and areas without hits', () => {
    expect(otherAreasWithHits(a, 'mine', 'linsen')).toEqual([{ area: 'households', count: 2 }])
    expect(otherAreasWithHits(a, 'mine', 'tofu')).toEqual([])
  })

  it('applies the same filter', () => {
    expect(otherAreasWithHits(a, 'saved', 'linsen', (e) => e.id !== 'h1')).toEqual([
      { area: 'mine', count: 1 },
      { area: 'households', count: 1 },
    ])
  })
})

describe('sortOptions and sortFor', () => {
  it.each([
    { area: 'mine', want: ['newest', 'title', 'fastest'] },
    { area: 'households', want: ['newest', 'title', 'fastest'] },
    { area: 'saved', want: ['lastSaved', 'title', 'fastest'] },
  ] as const)('$area offers $want', ({ area, want }) => {
    expect(sortOptions(area)).toEqual(want)
  })

  it.each([
    { area: 'mine', stored: 'title', want: 'title' },
    { area: 'mine', stored: null, want: 'newest' },
    { area: 'mine', stored: 'lastSaved', want: 'newest' },
    { area: 'mine', stored: 'cheapest', want: 'newest' },
    { area: 'mine', stored: 3, want: 'newest' },
    { area: 'saved', stored: 'newest', want: 'lastSaved' },
    { area: 'saved', stored: 'fastest', want: 'fastest' },
    { area: 'saved', stored: undefined, want: 'lastSaved' },
  ] as const)('$area with $stored sorts by $want', ({ area, stored, want }) => {
    expect(sortFor(area, stored)).toBe(want)
  })
})

describe('sortEntries', () => {
  const sorted = (entries: CollectionEntry[], sort: RecipeSort, locale = 'de') =>
    ids(sortEntries(entries, sort, locale))

  it('does not change its input', () => {
    const list = [entry({ id: 'b', title: 'B' }), entry({ id: 'a', title: 'A' })]
    sortEntries(list, 'title', 'de')
    expect(ids(list)).toEqual(['b', 'a'])
  })

  describe('newest', () => {
    it('puts the newest first, ties by title, then by ID', () => {
      const t1 = '2026-01-01T10:00:00Z'
      const t2 = '2026-02-01T10:00:00Z'
      const list = [
        entry({ id: 'old', title: 'A', createdAt: t1 }),
        entry({ id: 'n-b2', title: 'B', createdAt: t2 }),
        entry({ id: 'n-b1', title: 'B', createdAt: t2 }),
        entry({ id: 'n-a', title: 'a', createdAt: t2 }),
      ]
      expect(sorted(list, 'newest')).toEqual(['n-a', 'n-b1', 'n-b2', 'old'])
    })

    it('puts drafts never saved on top, even an older one', () => {
      const list = [
        entry({ id: 'saved', createdAt: '2026-05-01T10:00:00Z' }),
        entry({ id: 'd-old', opensEditor: true, draft: true, createdAt: '2026-01-01T10:00:00Z' }),
        entry({ id: 'd-new', opensEditor: true, draft: true, createdAt: '2026-02-01T10:00:00Z' }),
      ]
      expect(sorted(list, 'newest')).toEqual(['d-new', 'd-old', 'saved'])
    })

    it('compares points in time, not their text', () => {
      const list = [
        entry({ id: 'utc', createdAt: '2026-01-01T10:00:00Z' }),
        entry({ id: 'later', createdAt: '2026-01-01T10:00:00.500Z' }),
      ]
      expect(sorted(list, 'newest')).toEqual(['later', 'utc'])
    })
  })

  describe('title', () => {
    it.each([
      {
        locale: 'de',
        titles: ['Zucchini', 'Äpfel', 'apfel', 'Birne'],
        want: ['apfel', 'Äpfel', 'Birne', 'Zucchini'],
      },
      // Numbers in titles count as numbers.
      {
        locale: 'de',
        titles: ['Brot 10', 'Brot 2', 'Brot 1'],
        want: ['Brot 1', 'Brot 2', 'Brot 10'],
      },
      { locale: 'en', titles: ['pie', 'Apple', 'éclair'], want: ['Apple', 'éclair', 'pie'] },
    ])('$locale: $titles', ({ locale, titles, want }) => {
      const list = titles.map((title, i) => entry({ id: `e${i}`, title }))
      const result = sortEntries(list, 'title', locale).map((e) => e.title)
      expect(result).toEqual(want)
    })

    it('breaks a tie by ID', () => {
      const list = [entry({ id: 'b', title: 'Suppe' }), entry({ id: 'a', title: 'Suppe' })]
      expect(sorted(list, 'title')).toEqual(['a', 'b'])
    })

    it('puts entries without a title last, ties by ID', () => {
      const list = [
        entry({ id: 'untitled-b', title: '' }),
        entry({ id: 'zucchini', title: 'Zucchini' }),
        entry({ id: 'untitled-a', title: '' }),
        entry({ id: 'apfel', title: 'Apfel' }),
      ]
      expect(sorted(list, 'title')).toEqual(['apfel', 'zucchini', 'untitled-a', 'untitled-b'])
    })
  })

  describe('fastest', () => {
    it('puts the shortest first and recipes without a duration last, ties by title and ID', () => {
      const list = [
        entry({ id: 'none-b', title: 'B', durationMinutes: null }),
        entry({ id: 'none-a', title: 'A', durationMinutes: null }),
        entry({ id: 'slow', title: 'A', durationMinutes: 90 }),
        entry({ id: 'fast-z', title: 'Z', durationMinutes: 15 }),
        entry({ id: 'fast-a2', title: 'A', durationMinutes: 15 }),
        entry({ id: 'fast-a1', title: 'A', durationMinutes: 15 }),
      ]
      expect(sorted(list, 'fastest')).toEqual([
        'fast-a1',
        'fast-a2',
        'fast-z',
        'slow',
        'none-a',
        'none-b',
      ])
    })
  })

  describe('lastSaved', () => {
    it('puts the last saved first and those without a time last, ties by title and ID', () => {
      const list = [
        entry({ id: 'none', title: 'A', bookmarkedAt: null }),
        entry({ id: 'old', title: 'A', bookmarkedAt: '2026-01-01T10:00:00Z' }),
        entry({ id: 'new-b', title: 'B', bookmarkedAt: '2026-03-01T10:00:00Z' }),
        entry({ id: 'new-a', title: 'A', bookmarkedAt: '2026-03-01T10:00:00Z' }),
      ]
      expect(sorted(list, 'lastSaved')).toEqual(['new-a', 'new-b', 'old', 'none'])
    })
  })
})
