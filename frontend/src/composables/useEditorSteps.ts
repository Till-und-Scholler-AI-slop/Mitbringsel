import { computed, nextTick, type Ref } from 'vue'

import { trimSpace } from '@/services/recipeContent'
import { addStep, STEPS_MAX, stepIngredients } from '@/services/recipeEditor'

import { useRecipeDraft } from './useRecipeDraft'

/** What the editor needs of the open step (StepList, StepEditor). */
export interface OpenStep {
  focusText(): void
  focusLine(): void
  /** Takes a typed line over; false if it names no ingredient. */
  commitLine(): boolean
}

/**
 * Going from step to step in the recipe editor, the same in both layouts
 * (EditorScreens, EditorColumns): which step is open, whether it is empty
 * or the last one, and opening another one or a new one at the end. A line
 * typed into the ingredient field goes with its step first; one that names
 * no ingredient keeps the user there. `onOpen` runs before a step opens
 * (the phone folds the name card then).
 */
export function useEditorSteps(openStep: Readonly<Ref<OpenStep | null>>, onOpen?: () => void) {
  const draft = useRecipeDraft()
  const steps = computed(() => draft.content.value.steps ?? [])
  const active = computed(() => draft.editor.value.active)

  /** Whether the step at `index` has neither a text nor an ingredient. */
  function isEmpty(index: number): boolean {
    return (
      trimSpace(steps.value[index] ?? '') === '' &&
      stepIngredients(draft.content.value, index).length === 0
    )
  }

  const currentEmpty = computed(() => isEmpty(active.value))
  const isLast = computed(() => active.value === steps.value.length - 1)
  // The last step of as many as a recipe can have: no room for another one.
  const full = computed(() => isLast.value && steps.value.length >= STEPS_MAX)

  // A line typed into the ingredient field goes with the step before another
  // step or view opens; one that names no ingredient keeps the user here.
  function lineTaken(): boolean {
    return openStep.value?.commitLine() ?? true
  }

  async function open(index: number, focus: 'text' | 'line' = 'text') {
    if (!lineTaken()) return
    onOpen?.()
    draft.setEditor({ screen: 'steps', active: index, line: '' })
    await nextTick()
    if (focus === 'line') openStep.value?.focusLine()
    else openStep.value?.focusText()
  }

  /** A new empty step at the end, open. */
  function addLast() {
    if (!lineTaken()) return
    draft.change(addStep(draft.content.value))
    void open(steps.value.length - 1)
  }

  return { steps, active, isEmpty, currentEmpty, isLast, full, lineTaken, open, addLast }
}
