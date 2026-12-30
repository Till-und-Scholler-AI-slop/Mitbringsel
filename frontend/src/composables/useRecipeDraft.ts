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
  draftChangesText,
  editorStateOf,
  forEditing,
  missingForSave,
  unchangedFrom,
  type EditorState,
  type SaveProblem,
} from '@/services/recipeEditor'
import type { DraftImage } from '@/stores/recipeImages'
import { usePreferencesStore } from '@/stores/preferences'
import { useRecipesStore } from '@/stores/recipes'
import type { Recipe, RecipeContent, RecipeIngredientInput } from '@/types/api'

// They live below the store, which needs draftChanges too (sync()); the
// views and the editor go on taking them from here.
export { draftChanges, editorStateOf, type EditorState } from '@/services/recipeEditor'

/** How long after the last change the draft is stored on the device. */
export const DRAFT_SAVE_DELAY_MS = 400

/**
 * A correction running in the ingredient field (IngredientInput): the
 * ingredient as it is in the content, and the line in the field.
 */
export interface IngredientCorrection {
  ingredient: RecipeIngredientInput
  line: string
}

/** What is known of a step text that a full text field cut (usePastedSteps, #650). */
export interface CutText {
  /** The text with its end; null if it is not known for sure any more. */
  whole: string | null
  /** What stands right before the missing end: a text that still has it lacks the end. */
  edge: string
  /** The text before the paste, which the undo of the browser brings back. */
  before: string
}

/** The draft as the parts of the editor share it. */
export interface RecipeDraftControl {
  id: string
  /** Whether this is a change to a saved recipe (baseSeq), not a new one. */
  edit: boolean
  /**
   * The version the draft is based on, as the store held it when the editor
   * opened: kept while the editor is here, also once the store holds a
   * newer version or none (saved or deleted elsewhere, #401). null for a new
   * recipe, and for a draft based on a version this device no longer holds.
   */
  base: Recipe | null
  /**
   * The language of the recipe, in which its ranges are read. A new one gets
   * that of the user when it is saved.
   */
  locale: ComputedRef<Recipe['locale']>
  /**
   * The image with the change of the draft, which the store keeps
   * (chooseImage, cropImage, removeImage): it is no part of `content`.
   */
  image: ComputedRef<DraftImage>
  /**
   * Whether throwing the draft away loses a photo chosen in it. One that
   * waits since an earlier save stays, whatever happens to the draft.
   */
  hasNewPhoto: ComputedRef<boolean>
  /** The recipe as the editor shows it; change it only through change(). */
  content: ShallowRef<RecipeContent>
  editor: ShallowRef<EditorState>
  /** Whether there is anything: a title, a step text, an ingredient, a source, a typed line or an image. */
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
   * that still says what `base` or the version the store holds now says
   * (unchangedFrom) and leaves the image as it is, and no correction
   * running in the ingredient field.
   */
  unchanged: ComputedRef<boolean>
  /**
   * Whether a change of a saved recipe leaves everything but the image as it
   * is: `unchanged`, without asking about the image. Then the editor can go
   * on with the text of a version saved elsewhere. Always false for a new
   * recipe.
   */
  textUnchanged: ComputedRef<boolean>
  /**
   * Whether a draft of this recipe as stored on the device changes anything
   * (draftChanges): neither against `base`, if it is based on it, nor
   * against the version the store holds. The leave guard asks it before
   * throwing the stored draft away.
   */
  storedChanges(stored: RecipeDraft): boolean
  /** The same without the image: whether it changes anything else. */
  storedChangesText(stored: RecipeDraft): boolean
  /** What is still missing before saving (missingForSave), as the content is now. */
  missing: ComputedRef<SaveProblem[]>
  /**
   * Whether the saved recipe this draft changes was deleted elsewhere, on
   * another device or in another tab, as far as this tab knows
   * (recipes.wasDeletedElsewhere, #409). Always false for a new recipe.
   */
  gone: ComputedRef<boolean>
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
  /**
   * The step texts that were cut, by what the field holds of them. Only in
   * memory; here, as another step can be opened in between.
   */
  cutTexts: Map<string, CutText>
  /** Whether the draft is being sent (useRecipeSave): a change now would not go with it. */
  saving: Ref<boolean>
  /** Takes new content (from the functions in recipeEditor.ts) and stores it soon. */
  change(next: RecipeContent): void
  /** Changes the editor state; a new screen is stored at once, the rest soon. */
  setEditor(patch: Partial<Omit<EditorState, 'v'>>): void
  /** Stores a change that is still waiting, now. */
  flush(): void
  /**
   * Stores nothing more, not even a change that is still waiting (flush()
   * first): change(), setEditor() and flush() do nothing from then on. For a
   * draft that is thrown away or goes on with another text while its editor
   * is still shown: a late write would put the old text over the next draft
   * with the same ID, on the base of the new one.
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
  // While the editor is here, sync() does not throw the draft away.
  const release = recipes.holdDraft(draft.id)
  const edit = draft.baseSeq !== null
  // Only in memory: once the store replaces this version, nothing else
  // tells whether the draft changes anything.
  // A version that came while the draft was read (startEdit, also when the
  // editor follows) leaves `base` null: leaving then asks, nothing is lost.
  const opened = recipes.get(draft.id)
  const base = edit && opened?.serverSeq === draft.baseSeq ? opened : null
  const preferences = usePreferencesStore()
  const locale = computed(() => (base ?? recipes.get(draft.id))?.locale ?? preferences.locale)
  const content = shallowRef(forEditing(draft.content))
  // A saved recipe opens at the end, as the overview of what it says.
  const editor = shallowRef(
    editorStateOf(draft.editor, content.value.steps?.length ?? 0, edit ? 'end' : 'steps'),
  )

  const tried = ref(false)
  const correction = shallowRef<IngredientCorrection | null>(null)
  const correcting = ref(false)
  const rejected = ref<string | null>(null)
  const saving = ref(false)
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

  const changesImage = () => recipes.draft(draft.id)?.imageChange !== undefined

  const hasInput = computed(() => {
    const c = content.value
    return (
      trimSpace(c.title) !== '' ||
      (c.steps ?? []).some((s) => trimSpace(s) !== '') ||
      c.ingredients.length > 0 ||
      trimSpace(c.sourceUrl ?? '') !== '' ||
      trimSpace(editor.value.line) !== '' ||
      changesImage()
    )
  })

  // A closed draft is thrown away already: nothing to throw away again
  // (the next draft may have the same ID).
  const unchanged = computed(() => {
    if (edit) return textUnchanged.value && !changesImage()
    return !closed.value && !correcting.value && !hasInput.value
  })

  const textUnchanged = computed(() => {
    if (!edit || closed.value || correcting.value) return false
    if (trimSpace(editor.value.line) !== '') return false
    // Its base, or the version saved now: e.g. by this editor itself.
    const saved = recipes.get(draft.id)
    return [base, saved].some((r) => r !== null && unchangedFrom(r, content.value))
  })

  function storedChanges(stored: RecipeDraft): boolean {
    return stored.imageChange !== undefined || storedChangesText(stored)
  }

  function storedChangesText(stored: RecipeDraft): boolean {
    if (base && stored.baseSeq === base.serverSeq && !draftChangesText(stored, base)) return false
    const saved = recipes.get(draft.id)
    return !saved || draftChangesText(stored, saved)
  }

  const missing = computed(() => missingForSave(content.value))
  const gone = computed(() => edit && recipes.wasDeletedElsewhere(draft.id))
  // From the store, not from `base`: an image changes on its own (imageSeq).
  const image = computed(() => recipes.draftImage(draft.id))
  const hasNewPhoto = computed(
    () =>
      changesImage() &&
      image.value.files !== null &&
      image.value.image?.id !== recipes.shownImage(draft.id).image?.id,
  )

  function onVisibilityChange() {
    if (document.visibilityState === 'hidden') flush()
  }
  window.addEventListener('pagehide', flush)
  document.addEventListener('visibilitychange', onVisibilityChange)
  onScopeDispose(() => {
    window.removeEventListener('pagehide', flush)
    document.removeEventListener('visibilitychange', onVisibilityChange)
    flush()
    release()
  })

  const control: RecipeDraftControl = {
    id: draft.id,
    edit,
    base,
    locale,
    image,
    hasNewPhoto,
    content,
    editor,
    hasInput,
    correction,
    correcting,
    unchanged,
    textUnchanged,
    storedChanges,
    storedChangesText,
    missing,
    gone,
    tried,
    rejected,
    cutTexts: new Map(),
    saving,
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
