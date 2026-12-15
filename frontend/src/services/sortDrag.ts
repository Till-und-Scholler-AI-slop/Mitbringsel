// How sorting the open items by hand moves them (issue #140): pure
// functions, so the rules can be tested without a DOM. The places they return
// are the toIndex of items.reorder() (keysForMove): counted among the other
// open items, without the moved one.

/**
 * The place an arrow key moves an item to among `count` open items, or null
 * at the edge (index 0 and ArrowUp, last index and ArrowDown). One step: the
 * item swaps with its neighbour.
 */
export function keyboardTarget(
  index: number,
  count: number,
  key: 'ArrowUp' | 'ArrowDown',
): number | null {
  const target = key === 'ArrowUp' ? index - 1 : index + 1
  return target < 0 || target >= count ? null : target
}
