import { onScopeDispose, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useToastsStore } from '@/stores/toasts'
import type { RecipeContent } from '@/types/api'

import { useRecipeDraft } from './useRecipeDraft'

/** What the message says, and where the focus goes after "Undo" with a key. */
export interface UndoMessage {
  text: string
  focusAfter: () => HTMLElement | null
}

/**
 * "Undo" for a change of the recipe editor that touches several places, such
 * as moving an ingredient: the whole content becomes what it was before. So
 * that it never takes back anything newer, the message ends with the next
 * change, and once another ingredient is corrected: the correction would lose
 * its ingredient, and the message would lie over the numbers of the steps.
 * It also ends with the component.
 */
export function useUndoChange() {
  const { t } = useI18n()
  const draft = useRecipeDraft()
  const toasts = useToastsStore()
  let shown: number | null = null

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
      actionLabel: t('recipes.editor.step.undo'),
      focusAfterAction: message.focusAfter,
      onEnd: (reason) => {
        if (shown === id) shown = null
        if (reason === 'action') draft.change(before)
      },
    })
    shown = id
  }

  // sync: the message is gone before anything can press its button.
  watch(draft.content, end, { flush: 'sync' })
  watch(draft.correction, (running) => running && end(), { flush: 'sync' })
  onScopeDispose(end)

  return { change }
}
