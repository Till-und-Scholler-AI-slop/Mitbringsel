import { useI18n } from 'vue-i18n'

/** More recipes than this are counted instead of named. */
const MAX_NAMED_RECIPES = 3

/**
 * The sentence that names the recipes whose ingredients are not sent yet
 * ("Darunter sind die Zutaten aus „Lasagne“."), or null without any. It
 * follows the number of unsent changes, where a whole recipe counts as one.
 *
 * recipes: one title per recipe, see UnsentData. Two recipes with the same
 * title are named once, but counted as two.
 */
export function useUnsentRecipesText() {
  const { t, locale } = useI18n()

  return (recipes: readonly string[]): string | null => {
    if (recipes.length === 0) return null
    if (recipes.length > MAX_NAMED_RECIPES) {
      return t('unsentRecipes.many', { count: recipes.length })
    }
    const names = [...new Set(recipes)].map((name) => t('unsentRecipes.name', { name }))
    const joined = new Intl.ListFormat(locale.value, { type: 'conjunction' }).format(names)
    return t('unsentRecipes.named', { names: joined })
  }
}
