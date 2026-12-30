import { computed, onScopeDispose, shallowRef, watch, type Ref } from 'vue'

import { splitText, STEP_TEXT_MAX, stepRoom, withPlainBreaks } from '@/services/recipeEditor'

import { useRecipeDraft } from './useRecipeDraft'

/**
 * What a pasted text allows. "split": its steps get a step each. "full": the
 * recipe has no room for them. The others are about a text the field cut at
 * its end, as it holds STEP_TEXT_MAX characters: "cut" splits and brings the
 * end back; "cutFull" and "cutLong" (one part alone is too long) cannot.
 */
export type PastedKind = 'split' | 'full' | 'cut' | 'cutFull' | 'cutLong'

export interface PastedSteps {
  kind: PastedKind
  parts: string[]
}

interface Offer {
  /** The text of the step the offer belongs to. */
  text: string
  /** Whether the field took only a part of what was pasted. */
  cut: boolean
  /** That text with all that was pasted; null if it is not known for sure. */
  whole: string | null
}

// What is about to go into the field, noted before the browser cuts it.
interface Insertion {
  data: string
  head: string
  tail: string
}

const MORE_THAN_A_WORD = /\S\s+\S/

/**
 * Notices a text with several steps, or one too long, that is pasted into the
 * text field of a step (#650). Some keyboards of phones paste without a
 * `paste` event, so any input that brings several steps at once counts.
 *
 * `text` is the text of the step at `index`. The offer follows it, and ends
 * once there is nothing to split; one for a cut text ends with the first
 * change, as nobody can tell what the end belongs to then.
 */
export function usePastedSteps(index: () => number, text: Readonly<Ref<string>>) {
  const draft = useRecipeDraft()
  const offer = shallowRef<Offer | null>(null)
  let insertion: Insertion | null = null
  let isHistory = false
  let timer: ReturnType<typeof setTimeout> | undefined

  const pasted = computed<PastedSteps | null>(() => {
    if (!offer.value) return null
    const { text, cut, whole } = offer.value
    const parts = splitText(whole ?? text)
    const fits = parts.length - 1 <= stepRoom(draft.content.value)
    if (!cut) return { kind: fits ? 'split' : 'full', parts }
    if (whole === null || parts.length < 2 || parts.some((p) => p.length > STEP_TEXT_MAX)) {
      return { kind: 'cutLong', parts }
    }
    return { kind: fits ? 'cut' : 'cutFull', parts }
  })

  function note(field: HTMLTextAreaElement, data: string) {
    insertion = {
      data: withPlainBreaks(data),
      head: field.value.slice(0, field.selectionStart),
      tail: field.value.slice(field.selectionEnd),
    }
    // A full field takes nothing, and then no input event comes.
    clearTimeout(timer)
    timer = setTimeout(() => insertion && offerCut(insertion, field.value))
  }

  function onPaste(event: ClipboardEvent) {
    note(event.target as HTMLTextAreaElement, event.clipboardData?.getData('text/plain') ?? '')
  }

  function onBeforeInput(event: InputEvent) {
    // onPaste knows it already.
    if (event.inputType === 'insertFromPaste' && insertion) return
    insertion = null
    // Undo and redo of the browser bring back what was there.
    isHistory = event.inputType.startsWith('history')
    const data = event.data ?? event.dataTransfer?.getData('text/plain') ?? ''
    // A word being put together replaces itself with every key: the selection
    // does not say what goes away.
    if (event.inputType === 'insertCompositionText' || !MORE_THAN_A_WORD.test(data)) return
    note(event.target as HTMLTextAreaElement, data)
  }

  /** The field changed the text of the step from `before` to `now`. */
  function onChange(before: string, now: string) {
    const known = insertion
    insertion = null
    if (isHistory) return void (isHistory = false)
    if (known && offerCut(known, now)) return
    const added = known?.data ?? insertedText(before, now)
    if (!added.includes('\n') || splitText(added).length < 2) return
    if (splitText(now).length > 1) offer.value = { text: now, cut: false, whole: null }
  }

  // Whether the field `now` holds less than was pasted.
  function offerCut({ data, head, tail }: Insertion, now: string): boolean {
    const whole = head + data + tail
    if (whole.length <= STEP_TEXT_MAX || whole === now) return false
    insertion = null
    // A text that was dropped may go elsewhere than where the cursor was.
    const taken = now.slice(head.length, now.length - tail.length)
    const isKnown = now === head + taken + tail && data.startsWith(taken)
    offer.value = { text: now, cut: true, whole: isKnown ? whole : null }
    return true
  }

  function end() {
    offer.value = null
  }

  watch([index, text], ([at, now], [before]) => {
    // The same text at another place: the step was moved.
    if (!offer.value || now === offer.value.text) return
    if (at !== before || offer.value.cut || splitText(now).length < 2) return end()
    offer.value = { ...offer.value, text: now }
  })
  onScopeDispose(() => clearTimeout(timer))

  return { pasted, onPaste, onBeforeInput, onChange, end }
}

/** What `now` has in the middle that `before` does not. */
function insertedText(before: string, now: string): string {
  let start = 0
  while (start < before.length && before[start] === now[start]) start++
  let end = 0
  const most = Math.min(before.length, now.length) - start
  while (end < most && before[before.length - 1 - end] === now[now.length - 1 - end]) end++
  return now.slice(start, now.length - end)
}
