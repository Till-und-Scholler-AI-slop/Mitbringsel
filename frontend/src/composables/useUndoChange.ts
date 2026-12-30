import { onScopeDispose, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToastsStore } from '@/stores/toasts'
import type { RecipeContent } from '@/types/api'

import { useRecipeDraft } from './useRecipeDraft'

export interface UndoMessage {
  text: string
  detail?: string
  /** Where the focus goes after "Undo" or × with a key; after × only if it cannot go back. */
  focusAfter: () => HTMLElement | null
  /** Whether the focus goes to "Undo": for a change made with a key. */
  focusAction?: boolean
  /**
   * Stays without an end of its own, for a change the user should look over.
   * Then it also ends once they type in a field or open another step: it
   * would lie over the keyboard.
   */
  stays?: boolean
  /** Called after "Undo", with the content as it was before. */
  onUndone?: () => void
}

/**
 * "Undo" for a change of the recipe editor that touches several places, such
 * as moving an ingredient: the whole content becomes what it was before. So
 * that it never takes back anything newer, the message ends with the next
 * change, and once another ingredient is corrected: the correction would lose
 * its ingredient, and the message would lie over the numbers of the steps.
 * It also ends with the component, and when the draft is sent.
 */
export function useUndoChange() {
  const { t } = useI18n()
  const draft = useRecipeDraft()
  const toasts = useToastsStore()
  let shown: number | null = null
  let stays = false

  function end() {
    if (shown !== null) toasts.close(shown)
  }

  /** Changes the content to `next` and offers to take that back. */
  function change(next: RecipeContent, message: UndoMessage) {
    const before = draft.content.value
    if (next === before) return
    draft.change(next)
    const id = toasts.show({
      kind: 'success',
      text: message.text,
      detail: message.detail,
      stays: message.stays,
      focusAction: message.focusAction,
      actionLabel: t('recipes.editor.step.undo'),
      focusAfterAction: message.focusAfter,
      focusAfterClose: message.focusAfter,
      onEnd: (reason) => {
        if (shown === id) shown = null
        if (reason !== 'action') return
        draft.change(before)
        message.onUndone?.()
      },
    })
    shown = id
    stays = message.stays ?? false
  }

  function endIfStaying() {
    if (stays) end()
  }

  // Ctrl+Z after the change says "input" even if it finds nothing to undo. If
  // it does change something, the content tells.
  function onInput(event: Event) {
    if (!(event as InputEvent).inputType?.startsWith('history')) endIfStaying()
  }

  // sync: the message is gone before anything can press its button.
  watch(draft.content, end, { flush: 'sync' })
  watch(draft.correction, (running) => running && end(), { flush: 'sync' })
  watch(draft.saving, (saving) => saving && end(), { flush: 'sync' })
  watch(() => draft.editor.value.active, endIfStaying)
  document.addEventListener('input', onInput)
  onScopeDispose(() => {
    document.removeEventListener('input', onInput)
    end()
  })

  return { change }
}
