import { computed, onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'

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
  /** The text of the field, and what of it stays before and after the data. */
  before: string
  head: string
  tail: string
  /** All of the text with the data; null if some of it is not known. */
  whole: string | null
}

const MORE_THAN_A_WORD = /\S\s+\S/
/** How much of a cut text says that it still ends there. */
const EDGE = 30

/**
 * Notices a text with several steps, or one too long, that is pasted into the
 * text field of a step (#650). Some keyboards of phones paste without a
 * `paste` event, so any input that brings several steps at once counts.
 *
 * `text` is the text of the step at `index`. The offer follows it, and ends
 * once there is nothing to split; one for a cut text ends with the first
 * change, as nobody can tell what the end belongs to then. That an end is
 * missing stays known (`cutTexts`): the next offer never promises that all
 * fits while a part of the text is lost.
 */
export function usePastedSteps(index: () => number, text: Readonly<Ref<string>>) {
  const draft = useRecipeDraft()
  const offer = shallowRef<Offer | null>(null)
  /** Goes up with each paste that brings an offer, also over one that is there. */
  const offers = ref(0)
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

  function note(field: HTMLTextAreaElement, pastedText: string) {
    const before = field.value
    const data = withPlainBreaks(pastedText)
    const head = before.slice(0, field.selectionStart)
    const tail = before.slice(field.selectionEnd)
    insertion = { data, before, head, tail, whole: wholeWith(data, before, head, tail) }
    // A full field takes nothing, and then no input event comes.
    clearTimeout(timer)
    timer = setTimeout(() => insertion && offerCut(insertion, field.value))
  }

  // All of the text once `data` is in it, also what the field holds no more.
  function wholeWith(data: string, before: string, head: string, tail: string): string | null {
    if (head + tail === '') return data
    const cut = draft.cutTexts.get(before)
    // A full field may have been cut before the page was loaded.
    if (!cut) return before.length < STEP_TEXT_MAX ? head + data + tail : null
    // Only at the end it is clear where the missing end belongs.
    if (cut.whole === null || head !== before) return null
    // The same text once more, to get its end back.
    const isAgain =
      cut.whole.startsWith(withPlainBreaks(before)) &&
      cut.whole.endsWith(data) &&
      cut.whole.length - data.length <= before.length
    return isAgain ? cut.whole : cut.whole + data
  }

  function onPaste(event: ClipboardEvent) {
    insertion = null
    const data = event.clipboardData?.getData('text/plain')
    if (data) note(event.target as HTMLTextAreaElement, data)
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
    const wasHistory = isHistory
    insertion = null
    isHistory = false
    if (known && offerCut(known, now)) return
    const added = known?.data ?? insertedText(before, now)
    const isNew = known ? known.head + known.tail === '' : added === now
    followCut(before, now, isNew, wasHistory)
    if (wasHistory) return
    // Nobody said what was to go in, and it filled the field: hardly by chance.
    if (!known && now.length >= STEP_TEXT_MAX && MORE_THAN_A_WORD.test(added)) {
      draft.cutTexts.set(now, { whole: null, edge: added.slice(-EDGE), before })
      show({ text: now, cut: true, whole: null })
      return
    }
    if (!added.includes('\n') || splitText(added).length < 2) return
    const cut = draft.cutTexts.get(now)
    if (cut && now.includes(cut.edge)) show({ text: now, cut: true, whole: null })
    else if (splitText(now).length > 1) show({ text: now, cut: false, whole: null })
  }

  // Whether the field `now` holds less than was pasted.
  function offerCut(inserted: Insertion, now: string): boolean {
    const { data, before, head, tail } = inserted
    const all = withPlainBreaks(head + data + tail)
    // White space at the end is no loss.
    if (all.length <= STEP_TEXT_MAX || all.trimEnd() === withPlainBreaks(now).trimEnd())
      return false
    insertion = null
    // A text that was dropped may go elsewhere than where the cursor was.
    const taken = now.slice(head.length, now.length - tail.length)
    const isKnown = now === head + taken + tail && data.startsWith(withPlainBreaks(taken))
    const whole = isKnown ? inserted.whole : null
    const cut = draft.cutTexts.get(now)
    if (taken !== '') {
      draft.cutTexts.set(now, { whole, edge: (head + taken).slice(-EDGE), before })
    } else if (cut) {
      draft.cutTexts.set(now, { ...cut, whole })
    }
    show({ text: now, cut: true, whole })
    return true
  }

  // A cut text that is changed still lacks its end, but where that belongs is
  // no longer known; not once it `isNew` from start to end.
  function followCut(before: string, now: string, isNew: boolean, wasHistory: boolean) {
    if (before === now) return
    if (isNew) return void draft.cutTexts.delete(now)
    const cut = draft.cutTexts.get(before)
    if (!cut || (wasHistory && now === cut.before)) return
    if (!draft.cutTexts.has(now)) draft.cutTexts.set(now, { ...cut, whole: null })
    if (cut.whole === null) draft.cutTexts.delete(before)
  }

  function show(next: Offer) {
    offer.value = next
    offers.value++
  }

  function end() {
    offer.value = null
  }

  /**
   * The offer ends, as its steps are made. Returns what to call once that is
   * undone: the end of a cut text is missing again then, so its offer comes
   * back. The others do not.
   */
  function take(): () => void {
    const taken = offer.value
    end()
    return () => {
      if (taken?.cut) show(taken)
    }
  }

  watch([index, text], ([at, now], [before]) => {
    // The same text at another place: the step was moved.
    if (!offer.value || now === offer.value.text) return
    if (at !== before || offer.value.cut || splitText(now).length < 2) return end()
    offer.value = { ...offer.value, text: now }
  })
  onScopeDispose(() => clearTimeout(timer))

  return { pasted, offers, onPaste, onBeforeInput, onChange, end, take }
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
