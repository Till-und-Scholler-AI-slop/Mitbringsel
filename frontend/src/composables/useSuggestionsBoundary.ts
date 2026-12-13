import { computed, inject, provide, ref, type InjectionKey, type Ref } from 'vue'

import { POPOVER_GAP, visibleArea } from '@/composables/useAnchoredPopover'

type Boundary = Readonly<Ref<HTMLElement | null | undefined>>

const SUGGESTIONS_BOUNDARY: InjectionKey<Boundary> = Symbol('suggestionsBoundary')

/**
 * Called by ListView with the list header: on the phone the suggestions stack
 * above the quick-add bar and may grow up to just below this element, so the
 * household and list chips stay visible.
 */
export function provideSuggestionsBoundary(element: Boundary) {
  provide(SUGGESTIONS_BOUNDARY, element)
}

/** The element the stacked suggestions must not cover, if a view provided one. */
export function useSuggestionsBoundary(): Boundary {
  return inject(SUGGESTIONS_BOUNDARY, ref(null))
}

/**
 * Max height of a popover whose bottom edge is fixed by layout: from its
 * bottom up to 8px below the boundary, or to 8px below the top of the
 * visible area if that is lower (phone keyboard open, header scrolled away).
 */
export function stackedMaxHeight(
  popoverBottom: number,
  boundaryBottom: number | null,
  visibleTop: number,
): number {
  const top = Math.max(boundaryBottom ?? visibleTop, visibleTop) + POPOVER_GAP
  return Math.max(0, popoverBottom - top)
}

/**
 * `maxHeight` of the in-flow (phone) popover while `enabled`; the popover
 * itself stays positioned by the quick-add bar. The caller calls `update`
 * whenever the viewport changes (see useViewportChange); `boundary` is the
 * element to observe for that.
 */
export function useStackedPopoverHeight(
  popover: Ref<HTMLElement | null | undefined>,
  enabled: () => boolean,
) {
  const boundary = useSuggestionsBoundary()
  const maxHeight = ref<number | null>(null)

  function update() {
    const element = popover.value
    if (!enabled() || !element) {
      maxHeight.value = null
      return
    }
    maxHeight.value = stackedMaxHeight(
      element.getBoundingClientRect().bottom,
      boundary.value?.getBoundingClientRect().bottom ?? null,
      visibleArea().top,
    )
  }

  const style = computed(() =>
    enabled() && maxHeight.value !== null ? { maxHeight: `${maxHeight.value}px` } : {},
  )
  return { style, update, boundary }
}
