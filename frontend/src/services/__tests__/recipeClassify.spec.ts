import { describe, expect, it } from 'vitest'

import { emptyRecipeContent, normalizeRecipeContent } from '../recipeContent'
import { classificationsOf, isClassified, toggleClassification } from '../recipeClassify'

const empty = emptyRecipeContent()

describe('toggleClassification', () => {
  it('chooses vegetarian with vegan, as the server does', () => {
    const vegan = toggleClassification(empty, 'diets', 'vegan')

    expect(vegan.diets).toEqual(['vegetarian', 'vegan'])
    expect(normalizeRecipeContent(vegan).diets).toEqual(vegan.diets)
  })

  it('takes vegan back with vegetarian, but not the other way round', () => {
    const vegan = toggleClassification(empty, 'diets', 'vegan')

    expect(toggleClassification(vegan, 'diets', 'vegetarian').diets).toEqual([])
    expect(toggleClassification(vegan, 'diets', 'vegan').diets).toEqual(['vegetarian'])
  })

  it('keeps several diets and seasons in the order of their group', () => {
    let content = toggleClassification(empty, 'seasons', 'winter')
    content = toggleClassification(content, 'seasons', 'spring')
    content = toggleClassification(content, 'diets', 'lactoseFree')
    content = toggleClassification(content, 'diets', 'glutenFree')

    expect(content.seasons).toEqual(['spring', 'winter'])
    expect(content.diets).toEqual(['glutenFree', 'lactoseFree'])
  })

  it('replaces the one value of a single group and takes it back on a second tap', () => {
    const soup = toggleClassification(empty, 'course', 'soup')
    const main = toggleClassification(soup, 'course', 'main')

    expect(main.course).toBe('main')
    expect(toggleClassification(main, 'course', 'main').course).toBeNull()
    expect(soup.course).toBe('soup')
  })

  it('leaves its input unchanged', () => {
    const before = JSON.stringify(empty)

    toggleClassification(empty, 'diets', 'vegan')
    toggleClassification(empty, 'cuisine', 'indian')

    expect(JSON.stringify(empty)).toBe(before)
  })
})

describe('classificationsOf', () => {
  it('lists what is chosen in the order of the groups', () => {
    const content = {
      ...empty,
      cuisine: 'indian' as const,
      seasons: ['autumn' as const],
      difficulty: 'easy' as const,
      course: 'main' as const,
      diets: ['vegetarian' as const, 'vegan' as const],
    }

    expect(classificationsOf(content)).toEqual([
      { key: 'diets', value: 'vegetarian' },
      { key: 'diets', value: 'vegan' },
      { key: 'course', value: 'main' },
      { key: 'difficulty', value: 'easy' },
      { key: 'seasons', value: 'autumn' },
      { key: 'cuisine', value: 'indian' },
    ])
    expect(isClassified(content, 'course', 'main')).toBe(true)
    expect(isClassified(content, 'course', 'soup')).toBe(false)
  })

  it('is empty for a new recipe', () => {
    expect(classificationsOf(empty)).toEqual([])
  })
})
