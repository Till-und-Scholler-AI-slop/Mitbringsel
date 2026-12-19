/**
 * One entry of RecipeSortMenu. The caller translates the texts, e.g. from
 * `recipes.sort.options.newest` (label, short, description), and decides
 * which options a view offers.
 */
export interface SortMenuOption<T extends string = string> {
  value: T
  /** Title in the menu, the button on the desktop and the button's name: "Neueste zuerst". */
  label: string
  /** The button on phones: "Neueste". */
  short: string
  /** The line under the title in the menu: "Zuletzt angelegt oben". */
  description: string
}
