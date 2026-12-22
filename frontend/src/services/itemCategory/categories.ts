import type { IconName } from '@/components/base/icons'

/**
 * The fixed categories of shopping items in the order of a walk through the
 * shop (ADR 0020). "other" is a category like any other: someone can choose
 * it, which is not the same as "the word list does not know this name".
 */
export const ITEM_CATEGORIES = [
  'produce',
  'bakery',
  'meat',
  'chilled',
  'pantry',
  'snacks',
  'drinks',
  'drugstore',
  'household',
  'frozen',
  'other',
] as const

export type ItemCategory = (typeof ITEM_CATEGORIES)[number]

/** The icon beside each category name; the names are in the locales (`itemCategories`). */
export const ITEM_CATEGORY_ICONS: Record<ItemCategory, IconName> = {
  produce: 'apple',
  bakery: 'croissant',
  meat: 'drumstick',
  chilled: 'milk',
  pantry: 'cookingPot',
  snacks: 'cookie',
  drinks: 'cupSoda',
  drugstore: 'soapDispenser',
  household: 'sprayCan',
  frozen: 'snowflake',
  other: 'basket',
}
