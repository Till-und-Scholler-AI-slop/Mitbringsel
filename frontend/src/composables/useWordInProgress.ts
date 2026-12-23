import { onMounted, onScopeDispose, type Ref } from 'vue'

/**
 * Whether a keyboard is putting a word together (a composition) in a field
 * below `root`. A phone does that with every word, and until its end the
 * text model does not know the word: v-model takes it over with
 * `compositionend`. Whatever replaces the field before that loses the word.
 *
 * `onEnd` is called when the word is over and in the model, or the field
 * lost the focus. A task later: a tap on a button ends the word as well, and
 * its click goes first.
 */
export function useWordInProgress(root: Readonly<Ref<HTMLElement | null>>, onEnd: () => void) {
  let field: Element | null = null
  let timer: ReturnType<typeof setTimeout> | undefined

  // Some keyboards end a word late or never (the app went to the background):
  // it counts only as long as its field has the focus.
  function running(): boolean {
    if (field !== document.activeElement) field = null
    return field !== null
  }

  /**
   * Ends the word now, so the model has it; the field loses the focus. For
   * what the user chose to do (save, leave): in Safari a tap on a button does
   * not take the focus, and so does not end the word by itself.
   */
  function finish() {
    if (running()) (field as HTMLElement).blur()
  }

  function onCompositionStart(event: Event) {
    field = event.target as Element
  }

  function onCompositionEnd() {
    field = null
    endSoon()
  }

  function onFocusOut() {
    if (field) endSoon()
  }

  function endSoon() {
    clearTimeout(timer)
    timer = setTimeout(() => {
      if (!running()) onEnd()
    })
  }

  // They bubble, so v-model at the field itself comes first.
  onMounted(() => {
    root.value?.addEventListener('compositionstart', onCompositionStart)
    root.value?.addEventListener('compositionend', onCompositionEnd)
    root.value?.addEventListener('focusout', onFocusOut)
  })
  onScopeDispose(() => clearTimeout(timer))

  return { running, finish }
}
