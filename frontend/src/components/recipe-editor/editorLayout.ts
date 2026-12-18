/** What the editor's root asks of the layout it shows (EditorScreens). */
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
