import { nextTick, watch, type Ref } from 'vue'

/**
 * Keeps the focus on what stands in `root` when it moves in the document
 * (a Teleport whose target `place` changes): an element that moves loses the
 * focus. The watcher runs before the move, the rest after it. `moved` is
 * called in between, for what has to be put right before something inside
 * can take the focus. The page does not scroll to it.
 */
export function useFocusThroughMove(
  root: Ref<HTMLElement | null>,
  place: () => HTMLElement | null,
  moved?: () => void,
) {
  watch(place, async () => {
    const focused = document.activeElement
    await nextTick()
    moved?.()
    const lost = document.activeElement === document.body
    if (lost && focused instanceof HTMLElement && root.value?.contains(focused)) {
      focused.focus({ preventScroll: true })
    }
  })
}
