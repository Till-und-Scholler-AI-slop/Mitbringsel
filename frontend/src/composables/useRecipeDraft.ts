import {
  computed,
  inject,
  onScopeDispose,
  provide,
  ref,
  shallowRef,
  type ComputedRef,
  type InjectionKey,
  type Ref,
  type ShallowRef,
} from 'vue'

import { trimSpace, type RecipeDraft } from '@/services/recipeContent'
import {
  forEditing,
  missingForSave,
  unchangedFrom,
  type SaveProblem,
} from '@/services/recipeEditor'
import { useRecipesStore } from '@/stores/recipes'
import type { Recipe, RecipeContent, RecipeIngredientInput } from '@/types/api'

/** How long after the last change the draft is stored on the device. */
export const DRAFT_SAVE_DELAY_MS = 400

/** The version of EditorState; a later one may add fields. */
const EDITOR_STATE_VERSION = 1

/**
 * Where the editor was, kept in the draft (`draft.editor`), so it opens
 * there again: the screen, the open step (0-based) and the line typed into
 * the ingredient field.
 */
export interface EditorState {
  v: typeof EDITOR_STATE_VERSION
  screen: 'steps' | 'end'
  active: number
  line: string
}

/**
 * The editor state stored in a draft if it fits `stepCount` steps, else the
 * start: the first step, or the end as the overview of a saved recipe.
 */
export function editorStateOf(
  stored: unknown,
  stepCount: number,
  screen: EditorState['screen'] = 'steps',
): EditorState {
  const start: EditorState = { v: EDITOR_STATE_VERSION, screen, active: 0, line: '' }
  if (typeof stored !== 'object' || stored === null) return start
  const s = stored as Partial<Record<keyof EditorState, unknown>>
  const fits =
    s.v === EDITOR_STATE_VERSION &&
    (s.screen === 'steps' || s.screen === 'end') &&
    Number.isInteger(s.active) &&
    (s.active as number) >= 0 &&
    (s.active as number) < stepCount &&
    typeof s.line === 'string'
  return fits
    ? ({ ...start, screen: s.screen, active: s.active, line: s.line } as EditorState)
    : start
}

/**
 * Whether a draft stored on this device changes the saved `recipe`: its
 * content says something else (unchangedFrom), or a line is typed into its
 * ingredient field. A draft of a recipe that is not here (never saved, or
 * gone) always counts. A change opened and left as it was is none, e.g. one
 * stored when the editor showed a step and then closed without its leave
 * guard (the app was closed).
 */
export function draftChanges(draft: RecipeDraft, recipe: Recipe | null): boolean {
  if (!recipe) return true
  const content = forEditing(draft.content)
  const { line } = editorStateOf(draft.editor, content.steps?.length ?? 0)
  return trimSpace(line) !== '' || !unchangedFrom(recipe, content)
}

/**
 * A correction running in the ingredient field (IngredientInput): the
 * ingredient as it is in the content, and the line in the field.
 */
export interface IngredientCorrection {
  ingredient: RecipeIngredientInput
  line: string
}

/** The draft as the parts of the editor share it. */
export interface RecipeDraftControl {
  id: string
  /** Whether this is a change to a saved recipe (baseSeq), not a new one. */
  edit: boolean
  /** The recipe as the editor shows it; change it only through change(). */
  content: ShallowRef<RecipeContent>
  editor: ShallowRef<EditorState>
  /** Whether anything was written: a title, a step text, an ingredient or a typed line. */
  hasInput: ComputedRef<boolean>
  /**
   * The correction running in the ingredient field. Only in memory, not in
   * the stored draft (see IngredientInput): it outlives the field, so a
   * change of layout keeps it, but not a reload.
   */
  correction: ShallowRef<IngredientCorrection | null>
  /**
   * Set by the ingredient field while the line of `correction` says
   * something else than its ingredient. Leaving would lose it: it counts as
   * a change.
   */
  correcting: Ref<boolean>
  /**
   * Whether leaving loses nothing: a new recipe without input, a change
   * that still says what the saved recipe says (unchangedFrom), and no
   * correction running in the ingredient field.
   */
  unchanged: ComputedRef<boolean>
  /** What is still missing before saving (missingForSave), as the content is now. */
  missing: ComputedRef<SaveProblem[]>
  /**
   * Set by the first try to save: from then on the editor shows at the
   * fields what is missing.
   */
  tried: Ref<boolean>
  /**
   * The error code the server refused the last save with, if the editor
   * shows it at a field or in the card of what is missing; the next change
   * clears it.
   */
  rejected: Ref<string | null>
  /** Takes new content (from the functions in recipeEditor.ts) and stores it soon. */
  change(next: RecipeContent): void
  /** Changes the editor state; a new screen is stored at once, the rest soon. */
  setEditor(patch: Partial<Omit<EditorState, 'v'>>): void
  /** Stores a change that is still waiting, now. */
  flush(): void
  /**
   * Stores a change that is still waiting and then nothing more: change(),
   * setEditor() and flush() do nothing from then on. For a draft that is
   * thrown away while its editor is still shown (reloaded after a conflict):
   * a late write would land in the next draft with the same ID.
   */
  close(): void
}

const KEY: InjectionKey<RecipeDraftControl> = Symbol('recipeDraft')

/**
 * Holds the draft the editor works on and stores it on the device
 * (`updateDraft`): DRAFT_SAVE_DELAY_MS after the last change, and at once
 * when the screen changes, when the page is hidden or left (`pagehide`,
 * `visibilitychange`), on flush() (the editor calls it when a field loses
 * the focus and before leaving) and when the editor goes away. So a reload
 * or a closed tab loses at most the last keystrokes.
 *
 * The editor works on a copy of the content, as the store keeps its own
 * copy of each draft. Called by the editor's root component; the parts
 * below take it with useRecipeDraft().
 */
export function provideRecipeDraft(draft: RecipeDraft): RecipeDraftControl {
  const recipes = useRecipesStore()
  const edit = draft.baseSeq !== null
  const content = shallowRef(forEditing(draft.content))
  // A saved recipe opens at the end, as the overview of what it says.
  const editor = shallowRef(
    editorStateOf(draft.editor, content.value.steps?.length ?? 0, edit ? 'end' : 'steps'),
  )

  const tried = ref(false)
  const correction = shallowRef<IngredientCorrection | null>(null)
  const correcting = ref(false)
  const rejected = ref<string | null>(null)
  let pending = false
  // A ref, so `unchanged` turns false with it.
  const closed = ref(false)
  let timer: ReturnType<typeof setTimeout> | undefined

  function flush() {
    clearTimeout(timer)
    timer = undefined
    if (!pending || closed.value) return
    pending = false
    recipes.updateDraft(draft.id, content.value, editor.value)
  }

  function schedule() {
    pending = true
    clearTimeout(timer)
    timer = setTimeout(flush, DRAFT_SAVE_DELAY_MS)
  }

  function close() {
    flush()
    closed.value = true
  }

  function change(next: RecipeContent) {
    if (closed.value || next === content.value) return
    content.value = next
    rejected.value = null
    schedule()
  }

  function setEditor(patch: Partial<Omit<EditorState, 'v'>>) {
    if (closed.value) return
    const screenChanged = patch.screen !== undefined && patch.screen !== editor.value.screen
    editor.value = { ...editor.value, ...patch }
    schedule()
    if (screenChanged) flush()
  }

  const hasInput = computed(() => {
    const c = content.value
    return (
      trimSpace(c.title) !== '' ||
      (c.steps ?? []).some((s) => trimSpace(s) !== '') ||
      c.ingredients.length > 0 ||
      trimSpace(editor.value.line) !== ''
    )
  })

  // A closed draft is thrown away already: nothing to throw away again
  // (the next draft may have the same ID).
  const unchanged = computed(() => {
    if (closed.value || correcting.value) return false
    if (!edit) return !hasInput.value
    const saved = recipes.get(draft.id)
    return (
      saved !== null && trimSpace(editor.value.line) === '' && unchangedFrom(saved, content.value)
    )
  })

  const missing = computed(() => missingForSave(content.value))

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') flush()
  }
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', onVisibilityChange)
  onScopeDispose(() => {
    window.removeEventListener('pagehide', flush)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    flush()
  })

  const control: RecipeDraftControl = {
    id: draft.id,
    edit,
    content,
    editor,
    hasInput,
    correction,
    correcting,
    unchanged,
    missing,
    tried,
    rejected,
    change,
    setEditor,
    flush,
    close,
  }
  provide(KEY, control)
  return control
}

/** The draft of the editor around this component (provideRecipeDraft). */
export function useRecipeDraft(): RecipeDraftControl {
  const control = inject(KEY)
  if (!control) throw new Error('useRecipeDraft() needs provideRecipeDraft() in a parent')
  return control
}
