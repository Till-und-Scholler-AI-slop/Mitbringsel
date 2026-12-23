import { afterEach, describe, expect, it } from 'vitest'

import type { ApiErrorCode, IngredientUnit } from '@/types/api'

import de from '../locales/de.json'
import en from '../locales/en.json'
import {
  createAppI18n,
  detectLocale,
  LOCALE_STORAGE_KEY,
  readStoredLocale,
  storeLocale,
} from '../index'

// Turns { a: { b: 'x' } } into ['a.b'] so the key sets can be compared.
function flattenKeys(obj: Record<string, unknown>, prefix = ''): string[] {
  return Object.entries(obj).flatMap(([key, value]) => {
    const path = prefix ? `${prefix}.${key}` : key
    return typeof value === 'object' && value !== null
      ? flattenKeys(value as Record<string, unknown>, path)
      : [path]
  })
}

describe('locale files', () => {
  it('have exactly the same keys in de and en', () => {
    expect(flattenKeys(en).sort()).toEqual(flattenKeys(de).sort())
  })
})

// Listing the codes as object keys makes the type checker demand every code
// from api/openapi.yaml: a new code fails the build here until it is added
// (and translated below).
const API_ERROR_CODES: Record<ApiErrorCode, true> = {
  NOT_FOUND: true,
  METHOD_NOT_ALLOWED: true,
  DB_UNAVAILABLE: true,
  UNAUTHENTICATED: true,
  INTERNAL_ERROR: true,
  CROSS_ORIGIN_REQUEST: true,
  INVALID_REQUEST: true,
  INVALID_IDENTITY: true,
  GROUP_NOT_FOUND: true,
  FORBIDDEN: true,
  GROUP_NAME_INVALID: true,
  INVALID_ROLE: true,
  OWNER_IMMUTABLE: true,
  TOO_MANY_GROUPS: true,
  INVITE_NOT_FOUND: true,
  INVITE_EXPIRED: true,
  TOO_MANY_INVITES: true,
  RATE_LIMITED: true,
  LIST_NOT_FOUND: true,
  LIST_ARCHIVED: true,
  ACCOUNT_DELETION_OUTDATED: true,
  LIST_NAME_INVALID: true,
  LIST_ICON_INVALID: true,
  TOO_MANY_LISTS: true,
  ITEM_NOT_FOUND: true,
  ITEM_NAME_INVALID: true,
  ITEM_QUANTITY_INVALID: true,
  ITEM_UNIT_INVALID: true,
  ITEM_NOTE_INVALID: true,
  ITEM_ID_TAKEN: true,
  ITEM_SORT_KEY_INVALID: true,
  LIST_ORDER_FULL: true,
  DISPLAY_NAME_INVALID: true,
  RECIPE_NOT_FOUND: true,
  RECIPE_TITLE_INVALID: true,
  RECIPE_SERVINGS_INVALID: true,
  RECIPE_INGREDIENTS_INVALID: true,
  RECIPE_STEPS_INVALID: true,
  RECIPE_FIELD_INVALID: true,
  RECIPE_VISIBILITY_INVALID: true,
  RECIPE_PUBLIC_DISABLED: true,
  RECIPE_OUTDATED: true,
  RECIPE_ID_TAKEN: true,
  TOO_MANY_RECIPES: true,
  TOO_MANY_RECIPE_SAVES: true,
  RECIPE_IMAGE_INVALID: true,
  RECIPE_IMAGE_OUTDATED: true,
  RECIPE_IMAGE_NOT_FOUND: true,
  RECIPE_IMAGE_NO_SPACE: true,
  REQUEST_TIMEOUT: true,
  ITEM_CATEGORY_INVALID: true,
}

describe('error messages', () => {
  it.each(Object.keys(API_ERROR_CODES))('translate %s', (code) => {
    expect(Object.keys(de.errors)).toContain(code)
  })
})

// As above: a new unit in the contract fails the build until it is listed
// here and translated.
const INGREDIENT_UNITS: Record<IngredientUnit, true> = {
  piece: true,
  g: true,
  kg: true,
  ml: true,
  l: true,
  pack: true,
  tsp: true,
  tbsp: true,
  pinch: true,
  bunch: true,
  can: true,
  clove: true,
  slice: true,
}

describe('ingredient units', () => {
  it('translate every unit of the contract and nothing else', () => {
    expect(Object.keys(de.ingredientUnits).sort()).toEqual(Object.keys(INGREDIENT_UNITS).sort())
  })
})

describe('stored locale', () => {
  afterEach(() => {
    localStorage.clear()
  })

  it('round-trips a supported language', () => {
    storeLocale('en')
    expect(readStoredLocale()).toBe('en')
  })

  it('ignores values that are not a supported language', () => {
    localStorage.setItem(LOCALE_STORAGE_KEY, 'fr')
    expect(readStoredLocale()).toBeNull()
  })

  it('wins over the browser language', () => {
    const i18n = createAppI18n(['de'], 'en')
    expect(i18n.global.locale.value).toBe('en')
  })
})

describe('detectLocale', () => {
  it.each([
    { name: 'exact match', languages: ['en'], want: 'en' },
    { name: 'regional variant', languages: ['de-AT'], want: 'de' },
    { name: 'first supported wins', languages: ['fr-FR', 'en-US', 'de'], want: 'en' },
    { name: 'case insensitive', languages: ['EN-gb'], want: 'en' },
    { name: 'nothing supported falls back to german', languages: ['fr', 'es'], want: 'de' },
    { name: 'empty list falls back to german', languages: [], want: 'de' },
  ])('$name', ({ languages, want }) => {
    expect(detectLocale(languages)).toBe(want)
  })
})
