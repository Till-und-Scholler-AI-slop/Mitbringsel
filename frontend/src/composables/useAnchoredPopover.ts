import { computed, onScopeDispose, ref, watch, type CSSProperties, type Ref } from 'vue'

import { openAnchoredPopovers } from '@/composables/useTopLayerOrder'

/** Space between the field and the popover, and between the popover and the screen edge. */
export const POPOVER_GAP = 8

// Mirrors the CSS of ItemSuggestions: rows 48/44px, 2px gap between rows,
// 6px padding and a 2.5px border. Fixed numbers, not the current result
// count, so the popover does not flip back and forth while the user types.
const ROW_HEIGHT = 48
const ROW_HEIGHT_COMPACT = 44
const ROW_GAP = 2
const PADDING = 6
const BORDER = 2.5

/** Height the popover needs below the field for three rows before it may flip upwards. */
export function minHeightFor3Rows(compact: boolean): number {
  const row = compact ? ROW_HEIGHT_COMPACT : ROW_HEIGHT
  return 3 * row + 2 * ROW_GAP + 2 * PADDING + 2 * BORDER
}

export type PopoverPlacement = 'below' | 'above'

/** The part of the layout viewport the user sees (smaller while the phone keyboard is open). */
export interface VisibleArea {
  top: number
  bottom: number
  left: number
  right: number
}

export function visibleArea(): VisibleArea {
  const viewport = window.visualViewport
  if (!viewport) {
    return { top: 0, bottom: window.innerHeight, left: 0, right: window.innerWidth }
  }
  return {
    top: viewport.offsetTop,
    bottom: viewport.offsetTop + viewport.height,
    left: viewport.offsetLeft,
    right: viewport.offsetLeft + viewport.width,
  }
}

interface Rect {
  top: number
  bottom: number
  left: number
  right: number
  width: number
}

export interface AnchoredPosition {
  placement: PopoverPlacement
  style: CSSProperties
}

/**
 * Where a `position: fixed` popover goes next to its anchor: left edge and
 * width of `horizontal`, below or above `vertical` (usually the same
 * element), in layout-viewport coordinates. Pure, so it can be tested
 * without layout.
 */
export function anchoredPosition(
  horizontal: Rect,
  vertical: Rect,
  area: VisibleArea,
  compact: boolean,
): AnchoredPosition {
  const top = vertical.bottom + POPOVER_GAP
  const spaceBelow = area.bottom - top - POPOVER_GAP
  const spaceAbove = vertical.top - POPOVER_GAP - area.top - POPOVER_GAP
  const flip = spaceBelow < minHeightFor3Rows(compact) && spaceAbove > spaceBelow

  // The anchor scrolled out of sight: hide instead of floating over
  // unrelated content (blur still closes the popover as before).
  const outside =
    vertical.bottom <= area.top ||
    vertical.top >= area.bottom ||
    horizontal.right <= area.left ||
    horizontal.left >= area.right

  const style: CSSProperties = {
    left: `${horizontal.left}px`,
    width: `${horizontal.width}px`,
    maxHeight: `${Math.max(0, flip ? spaceAbove : spaceBelow)}px`,
    visibility: outside ? 'hidden' : undefined,
  }
  // Above: the bottom edge sits 8px above the anchor. `top` plus a
  // transform instead of `bottom`, so everything stays in the coordinates of
  // getBoundingClientRect (iOS Safari's fixed containing block can be taller
  // than clientHeight while the toolbar is collapsed).
  style.top = `${flip ? vertical.top - POPOVER_GAP : top}px`
  style.bottom = 'auto'
  style.transform = flip ? 'translateY(-100%)' : undefined
  return { placement: flip ? 'above' : 'below', style }
}

/** Whether this browser has the Popover API (top layer); jsdom and old browsers do not. */
export function supportsPopover(): boolean {
  return typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype
}

export interface AnchoredPopoverOptions {
  compact: () => boolean
  /** Element whose top/bottom the popover sits against; defaults to the anchor. */
  vertical?: Ref<HTMLElement | null | undefined>
}

/**
 * Shows `popover` in the top layer (Popover API, `popover="manual"` in the
 * template) next to `anchor`, so no dialog, sheet or column with
 * `overflow: hidden` clips it. Without the Popover API `fallback` is true and
 * the component adds `position: fixed` with a high z-index instead, using the
 * same coordinates. Flips above the anchor when there is too little room
 * below, and limits the height to the visible area. The caller calls
 * `update` whenever the viewport changes (see useViewportChange).
 */
export function useAnchoredPopover(
  anchor: Ref<HTMLElement | null | undefined>,
  popover: Ref<HTMLElement | null | undefined>,
  options: AnchoredPopoverOptions,
) {
  const fallback = !supportsPopover()
  const position = ref<AnchoredPosition | null>(null)
  const active = computed(() => Boolean(anchor.value && popover.value))

  function update() {
    const horizontalElement = anchor.value
    const verticalElement = options.vertical?.value ?? horizontalElement
    if (!horizontalElement || !verticalElement || !popover.value) {
      position.value = null
      return
    }
    position.value = anchoredPosition(
      horizontalElement.getBoundingClientRect(),
      verticalElement.getBoundingClientRect(),
      visibleArea(),
      options.compact(),
    )
  }

  // Into the top layer once the element exists and has an anchor; removing
  // the element (v-if) drops it from the top layer by itself, and so does
  // removing the `popover` attribute when the anchor goes away.
  let shown: HTMLElement | null = null

  function hide() {
    const element = shown
    shown = null
    if (element) openAnchoredPopovers.value -= 1
    if (!element?.isConnected || !element.hasAttribute('popover')) return
    try {
      element.hidePopover()
    } catch {
      // Already hidden.
    }
  }

  watch(
    [anchor, popover],
    ([anchorElement, element]) => {
      if (shown && (shown !== element || !anchorElement)) hide()
      if (!element) return
      update()
      if (anchorElement && !fallback && shown !== element) {
        element.showPopover()
        shown = element
        // After showPopover(), so listeners see this popover on top already.
        openAnchoredPopovers.value += 1
      }
    },
    { flush: 'post' },
  )

  onScopeDispose(hide)

  const style = computed<CSSProperties>(() => (active.value ? (position.value?.style ?? {}) : {}))
  const placement = computed<PopoverPlacement>(() => position.value?.placement ?? 'below')

  return { style, placement, fallback, update }
}
