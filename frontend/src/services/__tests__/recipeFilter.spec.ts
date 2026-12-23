import { describe, expect, it } from 'vitest'

import { fold, type CollectionEntry } from '../recipeCollection'
import {
  activeChips,
  addIngredientTerm,
  emptyFilter,
  FILTER_QUERY_KEYS,
  filterFromQuery,
  filterKey,
  filterSuggestions,
  filterToQuery,
  hasIngredientTerm,
  INGREDIENT_TERM_MAX_LENGTH,
  INGREDIENT_TERMS_MAX,
  matcherFor,
  toggleFilterTime,
  toggleFilterValue,
  withoutChip,
  type FilterChip,
  type RecipeFilter,
} from '../recipeFilter'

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
    author: null,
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

// One entry through the matcher of `f`; views build the matcher once per filter.
function matches(e: CollectionEntry, f: RecipeFilter): boolean {
  return matcherFor(f)(e)
}

function filter(overrides: Partial<RecipeFilter> = {}): RecipeFilter {
  return { ...emptyFilter(), ...overrides }
}

describe('emptyFilter', () => {
  it('lets every recipe through and has no chips', () => {
    expect(matches(entry(), emptyFilter())).toBe(true)
    expect(activeChips(emptyFilter())).toEqual([])
  })
})

describe('matcherFor', () => {
  it.each([
    // Diets: every chosen one must be there.
    {
      name: 'diet chosen, recipe has it',
      e: { diets: ['vegetarian'] },
      f: { diets: ['vegetarian'] },
      want: true,
    },
    {
      name: 'two diets, recipe has both',
      e: { diets: ['vegetarian', 'vegan', 'glutenFree'] },
      f: { diets: ['vegan', 'glutenFree'] },
      want: true,
    },
    {
      name: 'two diets, recipe has one',
      e: { diets: ['vegetarian', 'vegan'] },
      f: { diets: ['vegan', 'glutenFree'] },
      want: false,
    },
    {
      name: 'diet chosen, recipe has none',
      e: { diets: [] },
      f: { diets: ['vegan'] },
      want: false,
    },
    // Course, difficulty, cuisine: one of the chosen is enough.
    {
      name: 'course one of two',
      e: { course: 'soup' },
      f: { course: ['main', 'soup'] },
      want: true,
    },
    {
      name: 'course other',
      e: { course: 'dessert' },
      f: { course: ['main', 'soup'] },
      want: false,
    },
    { name: 'course none', e: { course: null }, f: { course: ['main'] }, want: false },
    {
      name: 'difficulty one of two',
      e: { difficulty: 'easy' },
      f: { difficulty: ['easy', 'medium'] },
      want: true,
    },
    { name: 'difficulty none', e: { difficulty: null }, f: { difficulty: ['easy'] }, want: false },
    {
      name: 'cuisine one of two',
      e: { cuisine: 'indian' },
      f: { cuisine: ['indian', 'asian'] },
      want: true,
    },
    { name: 'cuisine other', e: { cuisine: 'german' }, f: { cuisine: ['indian'] }, want: false },
    { name: 'cuisine none', e: { cuisine: null }, f: { cuisine: ['indian'] }, want: false },
    // Seasons: one of the chosen, and a recipe without a season always fits.
    {
      name: 'season one of two',
      e: { seasons: ['winter'] },
      f: { seasons: ['autumn', 'winter'] },
      want: true,
    },
    { name: 'season other', e: { seasons: ['summer'] }, f: { seasons: ['winter'] }, want: false },
    { name: 'no season is all year', e: { seasons: [] }, f: { seasons: ['winter'] }, want: true },
    // Time: up to the step, without a duration out.
    { name: 'time below', e: { durationMinutes: 15 }, f: { time: 20 }, want: true },
    { name: 'time equal', e: { durationMinutes: 45 }, f: { time: 45 }, want: true },
    { name: 'time above', e: { durationMinutes: 46 }, f: { time: 45 }, want: false },
    { name: 'time without duration', e: { durationMinutes: null }, f: { time: 60 }, want: false },
    // Groups combine with "and".
    {
      name: 'two groups, both fit',
      e: { course: 'main', durationMinutes: 30 },
      f: { course: ['main'], time: 30 },
      want: true,
    },
    {
      name: 'two groups, one fits',
      e: { course: 'main', durationMinutes: 40 },
      f: { course: ['main'], time: 30 },
      want: false,
    },
    // An unfiltered group does not ask for a value.
    {
      name: 'filter on course only',
      e: { course: 'main', diets: [], seasons: ['summer'] },
      f: { course: ['main'] },
      want: true,
    },
  ] as { name: string; e: Partial<CollectionEntry>; f: Partial<RecipeFilter>; want: boolean }[])(
    '$name: $want',
    ({ e, f, want }) => {
      expect(matches(entry(e), filter(f))).toBe(want)
    },
  )

  describe('ingredients', () => {
    const names = ['Eier', 'Reis', 'Weiße Bohnen', 'Rote Linsen', 'Crème fraîche', 'Hühnerbrühe']
    const e = entry({ ingredientNames: names })

    it.each([
      // A term matches at the start of a word in a name.
      { term: 'Ei', want: true },
      { term: 'eier', want: true },
      { term: 'linsen', want: true },
      { term: 'rote lin', want: true },
      { term: 'bohnen', want: true },
      { term: 'creme', want: true },
      { term: 'FRAICHE', want: true },
      { term: 'weiss', want: true },
      { term: 'weiß', want: true },
      { term: 'huhner', want: true },
      // Not inside a word.
      { term: 'eis', want: false },
      { term: 'ohnen', want: false },
      { term: 'brühe', want: false },
      { term: 'tofu', want: false },
    ])('"must be in" $term: $want', ({ term, want }) => {
      expect(matches(e, filter({ include: [term] }))).toBe(want)
      expect(matches(e, filter({ exclude: [term] }))).toBe(!want)
    })

    it('"Ei" finds "Eier" and "Eigelb", not "Reis"', () => {
      const f = filter({ include: ['Ei'] })
      expect(matches(entry({ ingredientNames: ['Eier'] }), f)).toBe(true)
      expect(matches(entry({ ingredientNames: ['Eigelb'] }), f)).toBe(true)
      expect(matches(entry({ ingredientNames: ['Reis'] }), f)).toBe(false)
    })

    it('counts a word after a hyphen or a bracket as a word start', () => {
      const f = filter({ include: ['ei'] })
      expect(matches(entry({ ingredientNames: ['Bio-Eier'] }), f)).toBe(true)
      expect(matches(entry({ ingredientNames: ['Mehl (Eiweiß)'] }), f)).toBe(true)
    })

    it('needs every term that must be in, and none that must not', () => {
      expect(matches(e, filter({ include: ['reis', 'linsen'] }))).toBe(true)
      expect(matches(e, filter({ include: ['reis', 'tofu'] }))).toBe(false)
      expect(matches(e, filter({ exclude: ['tofu', 'nuss'] }))).toBe(true)
      expect(matches(e, filter({ exclude: ['tofu', 'reis'] }))).toBe(false)
      expect(matches(e, filter({ include: ['reis'], exclude: ['tofu'] }))).toBe(true)
    })

    it('lets a recipe without ingredients pass "must not" and fail "must be in"', () => {
      expect(matches(entry(), filter({ exclude: ['ei'] }))).toBe(true)
      expect(matches(entry(), filter({ include: ['ei'] }))).toBe(false)
    })
  })

  describe('a changed filter', () => {
    const reis = entry({ ingredientNames: ['Reis'] })

    it('gives a new result with a new matcher', () => {
      const f = emptyFilter()
      expect(matcherFor(f)(reis)).toBe(true)
      expect(matcherFor(addIngredientTerm(f, 'include', 'Tofu'))(reis)).toBe(false)
    })

    it('cannot be changed in place, and a filter changed anyway is not answered from before', () => {
      const f = emptyFilter()
      expect(matcherFor(f)(reis)).toBe(true)
      // @ts-expect-error RecipeFilter is read-only: a changed filter is a new value.
      f.include.push('Tofu')
      expect(matcherFor(f)(reis)).toBe(false)
    })

    it('keeps the filter a matcher was built from', () => {
      const f = { ...emptyFilter(), include: ['Reis'] }
      const m = matcherFor(f)
      f.include = ['Tofu']
      expect(m(reis)).toBe(true)
    })
  })
})

describe('toggleFilterValue', () => {
  it('adds a value in the order of its group and takes it back', () => {
    let f = toggleFilterValue(emptyFilter(), 'diets', 'glutenFree')
    f = toggleFilterValue(f, 'diets', 'vegetarian')
    expect(f.diets).toEqual(['vegetarian', 'glutenFree'])
    f = toggleFilterValue(f, 'diets', 'glutenFree')
    expect(f.diets).toEqual(['vegetarian'])
  })

  it('allows several values in a group of one value in the recipe', () => {
    let f = toggleFilterValue(emptyFilter(), 'course', 'soup')
    f = toggleFilterValue(f, 'course', 'main')
    expect(f.course).toEqual(['soup', 'main'])
  })

  it('does not choose "vegetarian" with "vegan"', () => {
    expect(toggleFilterValue(emptyFilter(), 'diets', 'vegan').diets).toEqual(['vegan'])
  })

  it('leaves its input unchanged', () => {
    const f = emptyFilter()
    toggleFilterValue(f, 'cuisine', 'indian')
    expect(f).toEqual(emptyFilter())
  })
})

describe('addIngredientTerm', () => {
  it('adds a trimmed term to its list', () => {
    const f = addIngredientTerm(emptyFilter(), 'include', '  Linsen ')
    expect(f.include).toEqual(['Linsen'])
    expect(addIngredientTerm(f, 'exclude', 'Eier').exclude).toEqual(['Eier'])
  })

  it('moves a term to the other list, folded', () => {
    let f = addIngredientTerm(emptyFilter(), 'include', 'Käse')
    f = addIngredientTerm(f, 'exclude', 'kase')
    expect(f.include).toEqual([])
    expect(f.exclude).toEqual(['kase'])
    f = addIngredientTerm(f, 'include', 'KÄSE')
    expect(f).toEqual(filter({ include: ['KÄSE'] }))
  })

  it.each([
    { name: 'blank', term: '   ' },
    { name: 'only a combining mark', term: '́' },
    { name: 'too long', term: 'x'.repeat(INGREDIENT_TERM_MAX_LENGTH + 1) },
    { name: 'already in the list, folded', term: 'LINSEN' },
  ])('keeps the filter for a term that is $name', ({ term }) => {
    const f = filter({ include: ['Linsen'] })
    expect(addIngredientTerm(f, 'include', term)).toBe(f)
  })

  it('takes a term of exactly the length limit', () => {
    const term = 'x'.repeat(INGREDIENT_TERM_MAX_LENGTH)
    expect(addIngredientTerm(emptyFilter(), 'exclude', term).exclude).toEqual([term])
  })

  it('takes at most 10 terms in both lists, but still moves one', () => {
    let f = emptyFilter()
    for (let i = 0; i < INGREDIENT_TERMS_MAX; i++) {
      f = addIngredientTerm(f, i % 2 ? 'exclude' : 'include', `t${i}`)
    }
    expect(f.include.length + f.exclude.length).toBe(INGREDIENT_TERMS_MAX)
    expect(addIngredientTerm(f, 'include', 'neu')).toBe(f)
    const moved = addIngredientTerm(f, 'include', 't1')
    expect(moved.include).toEqual(['t0', 't2', 't4', 't6', 't8', 't1'])
    expect(moved.exclude).toEqual(['t3', 't5', 't7', 't9'])
  })
})

describe('hasIngredientTerm', () => {
  it('finds a term in its own list only, trimmed and folded', () => {
    const f = filter({ include: ['Käse'], exclude: ['Eier'] })
    expect(hasIngredientTerm(f, 'include', ' KASE ')).toBe(true)
    expect(hasIngredientTerm(f, 'exclude', 'käse')).toBe(false)
    expect(hasIngredientTerm(f, 'include', '   ')).toBe(false)
  })
})

describe('activeChips and withoutChip', () => {
  const full = filter({
    diets: ['vegetarian', 'glutenFree'],
    course: ['main'],
    difficulty: ['easy'],
    seasons: ['winter'],
    cuisine: ['indian', 'asian'],
    time: 30,
    include: ['Linsen', 'Reis'],
    exclude: ['Eier'],
  })
  const chips: FilterChip[] = [
    { kind: 'classification', key: 'diets', value: 'vegetarian' },
    { kind: 'classification', key: 'diets', value: 'glutenFree' },
    { kind: 'classification', key: 'course', value: 'main' },
    // The time after the course, as in the sheet.
    { kind: 'time', minutes: 30 },
    { kind: 'classification', key: 'difficulty', value: 'easy' },
    { kind: 'classification', key: 'seasons', value: 'winter' },
    { kind: 'classification', key: 'cuisine', value: 'indian' },
    { kind: 'classification', key: 'cuisine', value: 'asian' },
    { kind: 'include', term: 'Linsen' },
    { kind: 'include', term: 'Reis' },
    { kind: 'exclude', term: 'Eier' },
  ]

  it('lists the chips in the fixed order of the groups', () => {
    expect(activeChips(full)).toEqual(chips)
  })

  it('takes one chip away at a time, back to the empty filter', () => {
    let f = full
    for (const [i, chip] of chips.entries()) {
      f = withoutChip(f, chip)
      expect(activeChips(f)).toEqual(chips.slice(i + 1))
    }
    expect(f).toEqual(emptyFilter())
  })
})

describe('filterSuggestions', () => {
  const entries = [
    entry({ id: 'a', diets: ['vegetarian'], durationMinutes: 50, course: 'main' }),
    entry({ id: 'b', diets: ['vegetarian'], durationMinutes: 60, course: 'soup' }),
    entry({ id: 'c', diets: [], durationMinutes: 15, course: 'main' }),
  ]

  it('names at most two filters to drop, most hits first', () => {
    // Nothing is vegan, quick and a main course at once.
    const f = filter({ diets: ['vegan'], course: ['main'], time: 20 })
    expect(entries.filter((e) => matches(e, f))).toEqual([])
    expect(filterSuggestions(entries, f)).toEqual([
      // Without "vegan": c. Without "up to 20": none. Without "main": none.
      { chip: { kind: 'classification', key: 'diets', value: 'vegan' }, count: 1 },
    ])
  })

  it('orders by hits, a tie in the order of the chips', () => {
    const f = filter({ diets: ['vegetarian'], time: 20, include: ['tofu'] })
    expect(filterSuggestions(entries, f)).toEqual([])
    const g = filter({ diets: ['vegetarian'], time: 20 })
    expect(filterSuggestions(entries, g)).toEqual([
      { chip: { kind: 'time', minutes: 20 }, count: 2 },
      { chip: { kind: 'classification', key: 'diets', value: 'vegetarian' }, count: 1 },
    ])
    const h = filter({ course: ['soup'], time: 20 })
    expect(filterSuggestions(entries, h)).toEqual([
      { chip: { kind: 'classification', key: 'course', value: 'soup' }, count: 1 },
      { chip: { kind: 'time', minutes: 20 }, count: 1 },
    ])
  })

  it('names at most two', () => {
    const f = filter({ diets: ['vegan'], cuisine: ['german'], difficulty: ['easy'] })
    const many = [
      entry({ id: '1', diets: ['vegan'], cuisine: 'german' }),
      entry({ id: '2', diets: ['vegan'], difficulty: 'easy' }),
      entry({ id: '3', cuisine: 'german', difficulty: 'easy' }),
    ]
    expect(filterSuggestions(many, f)).toHaveLength(2)
  })

  it('names none without a filter', () => {
    expect(filterSuggestions(entries, emptyFilter())).toEqual([])
  })
})

describe('filter and URL query', () => {
  it('writes the plan example', () => {
    const f = filter({
      diets: ['vegan', 'glutenFree'],
      course: ['main'],
      time: 45,
      include: ['Linsen'],
      exclude: ['Eier'],
    })
    expect(filterToQuery(f)).toEqual({
      diet: 'vegan,glutenFree',
      course: 'main',
      time: '45',
      incl: 'Linsen',
      excl: 'Eier',
    })
  })

  it('writes nothing for the empty filter, and several terms as repeated keys', () => {
    expect(filterToQuery(emptyFilter())).toEqual({})
    expect(filterToQuery(filter({ include: ['Salz, grob', 'Reis'] }))).toEqual({
      incl: ['Salz, grob', 'Reis'],
    })
  })

  it('names only its own keys', () => {
    expect(FILTER_QUERY_KEYS).toEqual([
      'diet',
      'course',
      'difficulty',
      'season',
      'cuisine',
      'time',
      'incl',
      'excl',
    ])
  })

  const filters: RecipeFilter[] = [
    emptyFilter(),
    filter({ diets: ['vegetarian', 'vegan', 'glutenFree', 'lactoseFree'] }),
    filter({
      course: ['breakfast', 'drink'],
      difficulty: ['easy', 'elaborate'],
      seasons: ['spring', 'winter'],
      cuisine: ['middleEastern'],
      time: 20,
    }),
    filter({ include: ['Salz, grob', 'Crème fraîche'], exclude: ['Ei'] }),
    filter({ time: 60, exclude: ['a&b=c', '100 %'] }),
  ]

  it.each(filters.map((f) => ({ f })))('reads back what it wrote: $f', ({ f }) => {
    expect(filterFromQuery(filterToQuery(f))).toEqual(f)
  })

  it.each([
    {
      name: 'the plan example',
      query: { diet: 'vegan,glutenFree', course: 'main', time: '45', incl: 'Linsen', excl: 'Eier' },
      want: filter({
        diets: ['vegan', 'glutenFree'],
        course: ['main'],
        time: 45,
        include: ['Linsen'],
        exclude: ['Eier'],
      }),
    },
    {
      name: 'unknown values and keys drop',
      query: { diet: 'vegan,paleo,,VEGAN', course: 'brunch', area: 'saved', q: 'curry', sort: 'x' },
      want: filter({ diets: ['vegan'] }),
    },
    {
      name: 'values in the order of the group, without doubles',
      query: { diet: 'lactoseFree,vegetarian,lactoseFree', season: ['winter', 'spring,winter'] },
      want: filter({ diets: ['vegetarian', 'lactoseFree'], seasons: ['spring', 'winter'] }),
    },
    {
      name: 'a time not on the steps drops',
      query: { time: '25' },
      want: emptyFilter(),
    },
    {
      name: 'a time that is no number drops',
      query: { time: ['45x'] },
      want: emptyFilter(),
    },
    {
      name: 'a time not written as the step drops',
      query: { time: [' 45', '45.0', ''] },
      want: emptyFilter(),
    },
    {
      name: 'the first valid time of several',
      query: { time: ['abc', '30', '60'] },
      want: filter({ time: 30 }),
    },
    {
      name: 'null values drop',
      query: { diet: null, incl: [null, 'Reis'] },
      want: filter({ include: ['Reis'] }),
    },
    {
      name: 'blank, too long and folded double terms drop',
      query: { incl: ['  ', 'x'.repeat(INGREDIENT_TERM_MAX_LENGTH + 1), 'Käse', 'KASE'] },
      want: filter({ include: ['Käse'] }),
    },
    {
      name: 'a term in both lists stays in "must not be in"',
      query: { incl: ['Ei', 'Reis'], excl: 'ei' },
      want: filter({ include: ['Reis'], exclude: ['ei'] }),
    },
    {
      name: 'at most 10 terms',
      query: {
        incl: Array.from({ length: 8 }, (_, i) => `i${i}`),
        excl: Array.from({ length: 4 }, (_, i) => `e${i}`),
      },
      want: filter({
        include: Array.from({ length: 8 }, (_, i) => `i${i}`),
        exclude: ['e0', 'e1'],
      }),
    },
  ])('reads $name', ({ query, want }) => {
    const f = filterFromQuery(query)
    expect(f).toEqual(want)
    // And the round trip from there is stable.
    expect(filterToQuery(filterFromQuery(filterToQuery(f)))).toEqual(filterToQuery(f))
  })
})

describe('toggleFilterTime', () => {
  it('chooses one step, another replaces it, the same takes it back', () => {
    const f = toggleFilterTime(emptyFilter(), 30)
    expect(f.time).toBe(30)
    expect(toggleFilterTime(f, 45).time).toBe(45)
    expect(toggleFilterTime(f, 30)).toEqual(emptyFilter())
  })
})

describe('filterKey', () => {
  it('is the same for equal filters and differs for others', () => {
    const a = filter({ diets: ['vegan'], include: ['Linsen', 'Reis'] })
    const b = toggleFilterValue(filter({ include: ['Linsen', 'Reis'] }), 'diets', 'vegan')
    expect(filterKey(a)).toBe(filterKey(b))
    expect(filterKey(a)).not.toBe(filterKey(filter({ diets: ['vegan'], include: ['Reis'] })))
    // A term with a comma is not two terms.
    expect(filterKey(filter({ include: ['a,b'] }))).not.toBe(
      filterKey(filter({ include: ['a', 'b'] })),
    )
    expect(filterKey(emptyFilter())).toBe('')
  })
})
