/** The name of a recipe, all this device keeps of a recipe of someone else. */
export interface RecipeTitle {
  id: string
  title: string
}

/** The recipe an item of a list comes from ("Aus Rezept", issue #527). */
export interface RecipeOrigin {
  recipeId: string
  /** null: not among the recipes the user can read, as far as this device knows. */
  title: string | null
  /** The name may still come (just after a start): do not say that it is unknown. */
  pending?: true
}
