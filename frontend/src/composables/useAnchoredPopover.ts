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

/** The measured size of a popover that keeps its own width (a menu). */
export interface OwnSize {
  width: number
  /** Full content height, so the popover flips when it does not fit below. */
  height: number
}

/**
 * Where a `position: fixed` popover goes next to its anchor: left edge and
 * width of `horizontal`, below or above `vertical` (usually the same
 * element), in layout-viewport coordinates. With `own` the popover keeps its
 * own width instead: its right edge sits at the right edge of `horizontal`,
 * moved just far enough to stay 8px inside the visible area, and it flips
 * when its own height does not fit below. Pure, so it can be tested without
 * layout.
 */
export function anchoredPosition(
  horizontal: Rect,
  vertical: Rect,
  area: VisibleArea,
  compact: boolean,
  own?: OwnSize,
): AnchoredPosition {
  const top = vertical.bottom + POPOVER_GAP
  const spaceBelow = area.bottom - top - POPOVER_GAP
  const spaceAbove = vertical.top - POPOVER_GAP - area.top - POPOVER_GAP
  const minHeight = own ? own.height : minHeightFor3Rows(compact)
  const flip = spaceBelow < minHeight && spaceAbove > spaceBelow

  // The anchor scrolled out of sight: hide instead of floating over
  // unrelated content (blur still closes the popover as before).
  const outside =
    vertical.bottom <= area.top ||
    vertical.top >= area.bottom ||
    horizontal.right <= area.left ||
    horizontal.left >= area.right

  const style: CSSProperties = {
    left: `${own ? endAlignedLeft(horizontal, area, own.width) : horizontal.left}px`,
    width: own ? undefined : `${horizontal.width}px`,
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

function endAlignedLeft(horizontal: Rect, area: VisibleArea, width: number): number {
  const rightmost = area.right - POPOVER_GAP - width
  const leftmost = area.left + POPOVER_GAP
  // Wider than the visible area (large font sizes): the start of the text wins.
  return Math.max(leftmost, Math.min(horizontal.right - width, rightmost))
}

/** Whether this browser has the Popover API (top layer); jsdom and old browsers do not. */
export function supportsPopover(): boolean {
  return typeof HTMLElement !== 'undefined' && 'showPopover' in HTMLElement.prototype
}

export interface AnchoredPopoverOptions {
  compact: () => boolean
  /** Element whose top/bottom the popover sits against; defaults to the anchor. */
  vertical?: Ref<HTMLElement | null | undefined>
  /**
   * stretch (default): left edge and width of the anchor (suggestions under a
   * field). end: the popover keeps its own CSS width and ends at the anchor's
   * right edge (a menu under a button).
   */
  align?: 'stretch' | 'end'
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
    const element = popover.value
    position.value = anchoredPosition(
      horizontalElement.getBoundingClientRect(),
      verticalElement.getBoundingClientRect(),
      visibleArea(),
      options.compact(),
      options.align === 'end'
        ? {
            width: element.offsetWidth,
            // scrollHeight is the full content without the border; offset −
            // client adds the border back, also while max-height cuts it off.
            height: element.scrollHeight + element.offsetHeight - element.clientHeight,
          }
        : undefined,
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
      if (anchorElement && !fallback && shown !== element) {
        element.showPopover()
        shown = element
        // After showPopover(), so listeners see this popover on top already.
        openAnchoredPopovers.value += 1
      }
      // After showing: a hidden popover has no size to measure (align end).
      update()
    },
    { flush: 'post' },
  )

  onScopeDispose(hide)

  const style = computed<CSSProperties>(() => (active.value ? (position.value?.style ?? {}) : {}))
  const placement = computed<PopoverPlacement>(() => position.value?.placement ?? 'below')

  return { style, placement, fallback, update }
}
