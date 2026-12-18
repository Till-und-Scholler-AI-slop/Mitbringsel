/**
 * From this width on the editor stands in two columns (designs
 * "rezepte-weg3b-d6", "d7"): the steps left, the slip and what is optional
 * right. Below, one view at a time as on the phone ("Schritte", "Zum
 * Schluss"), also next to the sidebar: two columns do not fit there.
 */
export const EDITOR_COLUMNS_QUERY = '(min-width: 80rem)'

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
}

/** Where the user was in a draft opened again after a while (ResumeNotice). */
export interface Resumed {
  when: string
  step: number
}
