import {
  computed,
  effectScope,
  nextTick,
  onScopeDispose,
  watch,
  type ComponentPublicInstance,
  type EffectScope,
  type MaybeRefOrGetter,
  type Ref,
} from 'vue'

import { useAnchoredPopover } from '@/composables/useAnchoredPopover'
import { useViewportChange } from '@/composables/useViewportChange'

// How long after a press outside its click may still come.
const CLICK_AFTER_PRESS_MS = 500

export interface MenuButtonOptions {
  /** Holds the button and the menu; a press outside of it closes the menu. */
  root: Ref<HTMLElement | null>
  button: Ref<HTMLButtonElement | null>
  /** The element of the menu, rendered only while `open`. */
  popover: Ref<HTMLElement | null>
  open: Ref<boolean>
  /** How many entries the menu has. */
  count: () => number
  /** An entry was chosen; the menu is closed already. */
  choose: (index: number) => void
  /** The entry that gets the focus when the menu opens; the first by default. */
  initial?: () => number
  /** Element whose edge the menu shares; the button by default. */
  alignTo?: () => HTMLElement | null
  /** The right edge (end, default) or the left one, for a button on the left of a page. */
  align?: MaybeRefOrGetter<'start' | 'end'>
}

/**
 * The behavior of a menu button (WAI-ARIA): opening, the keys, the focus and
 * where the menu goes. The component brings the markup (`role="menu"`, the
 * entries with `tabindex="-1"` and `setItem` as their ref) and the look. The
 * menu lives in the top layer next to the button (useAnchoredPopover), so a
 * sticky row or a scrolling column does not clip it.
 */
export function useMenuButton(options: MenuButtonOptions) {
  const { root, button, popover, open, count } = options
  const itemElements: (HTMLElement | null)[] = []

  const anchored = useAnchoredPopover(
    computed(() => options.alignTo?.() ?? button.value),
    popover,
    { compact: () => false, vertical: button, align: options.align ?? 'end' },
  )

  function setItem(element: Element | ComponentPublicInstance | null, index: number) {
    itemElements[index] = element instanceof HTMLElement ? element : null
  }

  function focusItem(index: number) {
    const total = count()
    if (total === 0) return
    itemElements[(index + total) % total]?.focus()
  }

  function focusedIndex(): number {
    return itemElements.findIndex((element) => element === document.activeElement)
  }

  async function openMenu(focus: 'initial' | 'last') {
    open.value = true
    await nextTick()
    focusItem(focus === 'last' ? count() - 1 : (options.initial?.() ?? 0))
  }

  function close(returnFocus: boolean) {
    open.value = false
    if (returnFocus) button.value?.focus()
  }

  function toggle() {
    if (open.value) close(true)
    else void openMenu('initial')
  }

  function choose(index: number) {
    // Closed first: what the choice opens (a dialog) finds the focus on the
    // button and gives it back there.
    close(true)
    options.choose(index)
  }

  function onMenuKeydown(event: KeyboardEvent) {
    const index = focusedIndex()
    switch (event.key) {
      case 'ArrowDown':
        focusItem(index + 1)
        break
      case 'ArrowUp':
        focusItem(index - 1)
        break
      case 'Home':
        focusItem(0)
        break
      case 'End':
        focusItem(count() - 1)
        break
      case 'Enter':
      case ' ':
        if (index >= 0) choose(index)
        break
      case 'Tab':
        // Not prevented: the focus goes from the button to the next element.
        close(true)
        return
      default:
        return
    }
    event.preventDefault()
  }

  // Also prevented, so a dialog around the menu does not close with it.
  function onEscape(event: KeyboardEvent) {
    if (!open.value) return
    event.preventDefault()
    event.stopPropagation()
    close(true)
  }

  // A press outside only closes, as on the boards: the click that belongs to
  // it is swallowed, so it neither opens a tile nor switches the area. A field
  // still takes the focus, because that happens on mousedown, not on click.
  // The focus was in the menu; it goes back to the button unless the press put
  // it somewhere else (a field, a link). On touch, pointerdown comes when the
  // finger lands, mousedown and the focus change only after it lifts: the
  // button holds the focus in between, which is not visible (:focus-visible
  // does not apply after a press). preventScroll, because the press may start
  // a scroll.
  function onPointerDown(event: PointerEvent | Event) {
    if (!(event.target instanceof Node) || root.value?.contains(event.target)) return
    close(false)
    swallowClickOfPress()
    setTimeout(() => {
      if (!document.activeElement || document.activeElement === document.body) {
        button.value?.focus({ preventScroll: true })
      }
    })
  }

  // Swallows the next click on the page until the next press or key, or until
  // half a second after the press ended (pointerup, or pointercancel when it
  // became a scroll and no click comes). Timed from the end of the press, so a
  // long press does not get its click through.
  let stopSwallowing: (() => void) | undefined

  function swallowClickOfPress() {
    stopSwallowing?.()
    let timer: ReturnType<typeof setTimeout> | undefined
    const swallow = (event: Event) => {
      event.preventDefault()
      event.stopPropagation()
      stop()
    }
    const pressEnded = () => {
      clearTimeout(timer)
      timer = setTimeout(stop, CLICK_AFTER_PRESS_MS)
    }
    const listeners: [string, EventListener][] = [
      ['click', swallow],
      ['pointerup', pressEnded],
      ['pointercancel', pressEnded],
      ['pointerdown', stop],
      ['keydown', stop],
    ]
    function stop() {
      clearTimeout(timer)
      for (const [type, listener] of listeners) document.removeEventListener(type, listener, true)
      stopSwallowing = undefined
    }
    // Capture on document: before any handler of the target (RouterLink, tile).
    for (const [type, listener] of listeners) document.addEventListener(type, listener, true)
    stopSwallowing = stop
  }

  // The button may have moved out of sight. The menu would stay open there
  // without being seen, and take the next press on the page: it closes.
  // preventScroll, because the page must not jump to the button.
  function moved() {
    anchored.moved()
    if (!anchored.hidden.value) return
    close(false)
    button.value?.focus({ preventScroll: true })
  }

  // Listeners only while the menu is open; the button stays on the page.
  let openScope: EffectScope | undefined
  watch(open, (isOpen) => {
    openScope?.stop()
    openScope = undefined
    if (!isOpen) return
    openScope = effectScope(true)
    openScope.run(() => {
      useViewportChange(anchored.update, () => [button.value, options.alignTo?.(), popover.value])
      document.addEventListener('pointerdown', onPointerDown)
      onScopeDispose(() => document.removeEventListener('pointerdown', onPointerDown))
    })
  })
  onScopeDispose(() => {
    openScope?.stop()
    stopSwallowing?.()
  })

  return {
    /** Inline styles of the popover. */
    style: anchored.style,
    /** Without the Popover API: the popover needs `position: fixed` and a z-index. */
    fallback: anchored.fallback,
    /**
     * Call after the button and its menu moved in the document (a Teleport):
     * keeps an open menu open, or closes it when the button is out of sight.
     */
    moved,
    setItem,
    openMenu,
    close,
    toggle,
    choose,
    onMenuKeydown,
    onEscape,
  }
}
