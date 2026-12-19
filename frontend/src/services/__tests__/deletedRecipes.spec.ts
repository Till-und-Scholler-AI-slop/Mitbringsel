import { afterEach, describe, expect, it, vi } from 'vitest'

import {
  DELETED_RECIPES_STORAGE_KEY,
  rememberDeletedRecipe,
  wasDeletedHere,
} from '../deletedRecipes'

afterEach(() => {
  vi.restoreAllMocks()
})

describe('deletedRecipes', () => {
  it('knows the recipes deleted in this tab and no others', () => {
    rememberDeletedRecipe('r1')
    rememberDeletedRecipe('r2')
    rememberDeletedRecipe('r1')

    expect(wasDeletedHere('r1')).toBe(true)
    expect(wasDeletedHere('r2')).toBe(true)
    expect(wasDeletedHere('r3')).toBe(false)
    expect(JSON.parse(sessionStorage.getItem(DELETED_RECIPES_STORAGE_KEY)!)).toEqual(['r1', 'r2'])
  })

  it('keeps them in the tab, not in this page load', () => {
    sessionStorage.setItem(DELETED_RECIPES_STORAGE_KEY, '["r1"]')

    expect(wasDeletedHere('r1')).toBe(true)
  })

  it('knows none from a broken entry', () => {
    sessionStorage.setItem(DELETED_RECIPES_STORAGE_KEY, '{nope')
    expect(wasDeletedHere('r1')).toBe(false)

    sessionStorage.setItem(DELETED_RECIPES_STORAGE_KEY, '{"r1":true}')
    expect(wasDeletedHere('r1')).toBe(false)

    rememberDeletedRecipe('r2')
    expect(wasDeletedHere('r2')).toBe(true)
  })

  it('works on without the storage', () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new Error('blocked')
    })
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('blocked')
    })

    expect(() => rememberDeletedRecipe('r1')).not.toThrow()
    expect(wasDeletedHere('r1')).toBe(false)
  })
})
