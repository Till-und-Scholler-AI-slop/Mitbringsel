/**
 * From this width on the editor stands in two columns (designs
 * "rezepte-weg3b-d6", "d7"): the steps left, the slip and what is optional
 * right. Below, one view at a time as on the phone ("Schritte", "Zum
 * Schluss"), also next to the sidebar: two columns do not fit there.
 */
export const EDITOR_COLUMNS_QUERY = '(min-width: 80rem)'

/**
 * Where the focus is in a layout, so the other layout can put it at the
 * same place after a change of the window's width: the name, the text of
 * the open step, its ingredient field, "Speichern", or else the top.
 */
export type FocusArea = 'title' | 'stepText' | 'line' | 'save' | 'top'

/** What the editor's root asks of the layout it shows (EditorScreens, EditorColumns). */
export interface EditorLayout {
  /** Shows the card of what is missing, with the focus in it. */
  showMissing(): Promise<void>
  /** Shows the name field, with the focus in it. */
  showTitle(): Promise<void>
  /**
   * Takes a line typed into the ingredient field over into its step; false
   * if it names no ingredient (the user stays at the field with a message).
   */
  commitLine(): boolean
  /**
   * After the editor replaced another one that had the focus: takes it, at
   * "Speichern" while the new one saves at once (`saving`), else at the top.
   */
  takeFocus(saving: boolean): void
  /** Where the focus is in the layout ('top' for what has no place of its own). */
  focusArea(): FocusArea
  /** Puts the focus at `area`, opening the view that shows it where it can. */
  restoreFocus(area: FocusArea): void | Promise<void>
}

/** Where the user was in a draft opened again after a while (ResumeNotice). */
export interface Resumed {
  when: string
  step: number
}
