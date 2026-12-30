/** The row of an open item (ItemRow). */
const ROW_SELECTOR = '[data-sort-id]'
/**
 * What a list shows below or instead of its open items: the head of "Erledigt"
 * (DoneSection) or the note that it is empty (ListItems).
 */
const REST_SELECTOR = '[data-list-rest]'

const openRows = () => Array.from(document.querySelectorAll<HTMLElement>(ROW_SELECTOR))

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
  const row = openRows().find((candidate) => candidate.dataset.sortId === oldRow.dataset.sortId)
  const index = Array.from(oldRow.querySelectorAll('button')).findIndex((b) => b === control)
  return row?.querySelectorAll('button')[index] ?? null
}

/** Where a button of a row stood in the list, for the time when the row is gone. */
export interface RowPlace {
  /** Which button of the row. */
  buttonIndex: number
  /** Its item, then the ones below it, then the ones above, the nearest first. */
  itemIds: (string | undefined)[]
}

/** The place of `control`, or null if it is not in the row of an open item. */
export function rowPlaceOf(control: HTMLElement): RowPlace | null {
  const row = control.closest<HTMLElement>(ROW_SELECTOR)
  const rows = openRows()
  const index = rows.findIndex((candidate) => candidate === row)
  if (!row || index === -1) return null
  return {
    buttonIndex: Array.from(row.querySelectorAll('button')).findIndex((b) => b === control),
    itemIds: [...rows.slice(index), ...rows.slice(0, index).reverse()].map((r) => r.dataset.sortId),
  }
}

/**
 * The button of an open item that opens its form, the last one of its row; null
 * if the page shows no such row.
 */
export function formButtonOf(itemId: string): HTMLElement | null {
  const row = openRows().find((candidate) => candidate.dataset.sortId === itemId)
  return Array.from(row?.querySelectorAll('button') ?? []).at(-1) ?? null
}

/**
 * The button that takes the focus for a place: the same one of the same item,
 * or of its neighbour if the item was checked off, deleted or moved to another
 * list. Without an open item it is what is left of the list.
 */
export function controlAt(place: RowPlace): HTMLElement | null {
  const [first] = openRows()
  if (!first) return listRest()
  return neighbourAt(place) ?? buttonOf(first, place)
}

/** The same, but null if the page shows none of these rows any more. */
export function neighbourAt(place: RowPlace): HTMLElement | null {
  const byId = new Map(openRows().map((row) => [row.dataset.sortId, row]))
  const row = byId.get(place.itemIds.find((id) => byId.has(id)))
  return row ? buttonOf(row, place) : null
}

const buttonOf = (row: HTMLElement, place: RowPlace) =>
  row.querySelectorAll('button')[place.buttonIndex] ?? null

/**
 * Takes the focus in the grouped view when "Zuordnen" is done or gone: the
 * button while some name is unknown, else the last heading. That is "other", or
 * the group before it once "other" is empty; without headings the sentence.
 */
export function groupHead(): HTMLElement | null {
  const heads = document.querySelectorAll<HTMLElement>('[data-group-head]')
  return (
    document.querySelector<HTMLElement>('[data-group-assign]') ?? heads[heads.length - 1] ?? null
  )
}

/** Takes the focus when no open item is left; null while the list loads. */
export function listRest(): HTMLElement | null {
  return document.querySelector<HTMLElement>(REST_SELECTOR)
}
