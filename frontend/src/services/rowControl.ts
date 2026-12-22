/** The row of an open item (ItemRow). */
const ROW_SELECTOR = '[data-sort-id]'

/**
 * The control of a row (its checkbox, its edit button …) as it stands in the
 * document now. In the grouped view a row that changes its group is a new
 * element, so the old one is no longer there to take the focus: this finds
 * the same button of the same item. null if the item has no such row any more
 * or `control` never was in one.
 */
export function rowControlNow(control: HTMLElement): HTMLElement | null {
  if (control.isConnected) return control
  // An element taken out of the document still has its own row around it.
  const oldRow = control.closest<HTMLElement>(ROW_SELECTOR)
  if (!oldRow) return null
  const row = Array.from(document.querySelectorAll<HTMLElement>(ROW_SELECTOR)).find(
    (candidate) => candidate.dataset.sortId === oldRow.dataset.sortId,
  )
  const index = Array.from(oldRow.querySelectorAll('button')).findIndex((b) => b === control)
  return row?.querySelectorAll('button')[index] ?? null
}
