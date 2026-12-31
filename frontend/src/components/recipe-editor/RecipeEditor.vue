<script setup lang="ts">
import {
  computed,
  nextTick,
  onBeforeUnmount,
  onMounted,
  ref,
  shallowRef,
  useTemplateRef,
  watch,
} from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter, type RouteLocationRaw } from 'vue-router'

import RecipeDeleteDialog from '@/components/recipes/RecipeDeleteDialog.vue'
import { useBackToRecipes } from '@/composables/useBackToRecipes'
import { useEditorStatus } from '@/composables/useEditorStatus'
import { useLeaveRecipeEditor } from '@/composables/useLeaveRecipeEditor'
import { useMediaQuery } from '@/composables/useMediaQuery'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { provideRecipeDraft } from '@/composables/useRecipeDraft'
import { useRecipeSave, type DraftSwap } from '@/composables/useRecipeSave'
import { useWordInProgress } from '@/composables/useWordInProgress'
import { backOrReplace, cameFrom } from '@/router/historyNav'
import { rememberDeletedRecipe } from '@/services/deletedRecipes'
import { trimSpace, type RecipeDraft } from '@/services/recipeContent'
import { formatWhen } from '@/services/relativeTime'
import { useRecipesStore } from '@/stores/recipes'
import type { Recipe } from '@/types/api'

import EditorColumns from './EditorColumns.vue'
import {
  EDITOR_COLUMNS_QUERY,
  type EditorLayout,
  type FocusArea,
  type Resumed,
} from './editorLayout'
import EditorScreens from './EditorScreens.vue'
import ImageSheet from './ImageSheet.vue'
import LeaveDialog from './LeaveDialog.vue'
import SaveSheets from './SaveSheets.vue'

// The recipe editor (design boards "rezepte-weg3b-*", #285). The draft is
// the only state of the recipe; it is stored on the device while writing
// (useRecipeDraft) and sent only by "Speichern" (useRecipeSave). Leaving
// asks first (useLeaveRecipeEditor). This root holds that state and the
// sheets; the layout shows it: one view at a time (EditorScreens) or, from
// EDITOR_COLUMNS_QUERY on, two columns (EditorColumns). Both work on the
// same draft, so the editor can switch while the window changes.

/** A draft opened again after this long says when it was and where the user was. */
const RESUME_AFTER_MS = 10 * 60 * 1000
/** How long the live region is in the page before it says a recipe opened deleted. */
const ANNOUNCE_AT_OPEN_MS = 100

const props = withDefaults(
  defineProps<{
    draft: RecipeDraft
    saveAtStart?: boolean
    focus?: FocusArea | null
    reloaded?: boolean
  }>(),
  { saveAtStart: false, focus: null, reloaded: false },
)
// Another draft in place of this one (after a conflict or `gone`, or the
// version saved elsewhere it follows); the page swaps the editor,
// `saveAtStart` asks the new one to save at once, `reloaded` says it is the
// version of another device, and `focus` is where it puts the focus the old
// one had.
const emit = defineEmits<{
  replace: [draft: RecipeDraft, how: DraftSwap, focus: FocusArea | null]
}>()

const { t, locale } = useI18n()
const router = useRouter()
const recipes = useRecipesStore()
const { online } = useOnlineStatus()
const columns = useMediaQuery(EDITOR_COLUMNS_QUERY)
const draft = provideRecipeDraft(props.draft)
const layout = useTemplateRef<EditorLayout>('layout')
const root = useTemplateRef<HTMLElement>('root')
const saver = useRecipeSave(draft, {
  showMissing: () => void layout.value?.showMissing(),
  showTitle: () => void layout.value?.showTitle(),
  focusArea: () =>
    root.value?.contains(document.activeElement) ? (layout.value?.focusArea() ?? 'top') : null,
  busy: () => word.running() || imageUndoable.value || !!root.value?.querySelector('dialog[open]'),
  // A sheet that closes to leave may let the draft follow a newer version: it
  // does, but no new editor opens that would ask about leaving once more.
  replaceDraft: (next, how, focus) => {
    if (!leave.leaving()) emit('replace', next, how, focus)
  },
})
const { saving } = saver
const word = useWordInProgress(root, saver.followIfBehind)
const leave = useLeaveRecipeEditor(draft, saving, word.finish)
const toRecipes = useBackToRecipes()
const status = useEditorStatus(draft, () => props.reloaded)
const editing = draft.edit
// The saved recipe, which "Rezept löschen" deletes. The sheet keeps the one
// it opened with: once deleted, the store no longer has it.
const saved = computed(() => recipes.get(draft.id))
const toDelete = shallowRef<Recipe | null>(null)
const deleting = ref(false)
const imageOpen = ref(false)
const imageUndoable = ref(false)
watch(imageUndoable, (undoable) => {
  if (!undoable) saver.followIfBehind()
})
// Said once when the editor learns that its recipe was deleted elsewhere,
// also when it opens so (#409); the card itself is no live region.
const announcement = ref('')
let announceTimer: ReturnType<typeof setTimeout> | undefined

// Only for a draft written a while ago and left in its steps; one left at
// the end was at no step. Decided once, so a change of layout keeps it.
const resumed: Resumed | null = (() => {
  const { createdAt, updatedAt } = props.draft
  if (draft.editor.value.screen !== 'steps') return null
  if (updatedAt === createdAt || Date.now() - Date.parse(updatedAt) < RESUME_AFTER_MS) return null
  return {
    when: formatWhen(new Date(updatedAt), new Date(), locale.value),
    step: draft.editor.value.active + 1,
  }
})()

// A change of the window's width builds the other layout, and the focus
// would fall to the page: it goes to the same place in the new one. Read
// before the old layout goes ('pre'). A sheet of this root keeps it.
watch(
  columns,
  async () => {
    if (!layout.value || !root.value?.contains(document.activeElement)) return
    const area = layout.value.focusArea()
    word.finish()
    await nextTick()
    const now = document.activeElement
    if (now && now !== document.body) return
    await layout.value?.restoreFocus(area)
  },
  { flush: 'pre' },
)

onMounted(() => {
  // A sheet that closes lets the editor follow a version saved meanwhile.
  // "close" does not bubble: caught on the way down. A plain listener, as
  // Vue's would stamp the event and so could skip the sheet's own handler.
  root.value?.addEventListener('close', saver.followIfBehind, true)
  if (props.focus) void layout.value?.restoreFocus(props.focus)
  if (props.saveAtStart) void saver.save()
  // A moment after the first render: a screen reader takes what a live
  // region holds in the task it comes into the page as its content and
  // says nothing; a change after that it speaks.
  if (draft.gone.value) announceTimer = setTimeout(announceGone, ANNOUNCE_AT_OPEN_MS)
})

onBeforeUnmount(() => clearTimeout(announceTimer))

watch(draft.gone, (gone) => {
  if (gone) announceGone()
})

// By the name it was saved with; the draft may have another one by now.
function announceGone() {
  const title = trimSpace(draft.base?.title ?? draft.content.value.title)
  announcement.value = title
    ? t('recipes.editor.gone.announce', { title })
    : t('recipes.editor.gone.announceUntitled')
}

// "Speichern", and "Speichern und schließen" of the leave sheet: a line
// typed into the ingredient field goes with what is saved; one that names
// no ingredient keeps the user at the field with its message. Saved, the
// editor goes to the read page; otherwise it stays with the sheet or toast
// of the result. A recipe known to be deleted elsewhere is saved as a new
// one right away, without the sheet for a deleted recipe (#409).
function save() {
  word.finish()
  if (draft.gone.value) return keepAsNew()
  if (layout.value && !layout.value.commitLine()) return
  void saver.save()
}

// "Als neues Rezept speichern" of the card for a recipe deleted elsewhere
// (#409), and "Speichern" then: like "Speichern", a typed line goes with it
// or keeps the user at the field.
function keepAsNew() {
  word.finish()
  if (layout.value && !layout.value.commitLine()) return
  saver.keepAsNew()
}

function saveAndClose() {
  leave.asking.value = false
  save()
}

// A change closes to the recipe's read page; a new recipe, and a change of
// one deleted elsewhere (#409), to the recipes. A copy closes to its original
// if it was started there just now, not when it was opened from the recipes.
// Offline only if the store still has the original (saved, or opened in this
// tab): without it its page would be empty, so the copy closes to the recipes.
function close() {
  const recipe = closesToRecipe()
  if (recipe) void backOrReplace(router, recipe)
  else leave.toRecipes()
}

function closesToRecipe(): RouteLocationRaw | null {
  if (editing && !draft.gone.value) return { name: 'recipe', params: { id: draft.id } }
  const { copiedFromId } = props.draft
  if (copiedFromId && (online.value || recipes.heldRecipe(copiedFromId))) {
    const original = { name: 'recipe', params: { id: copiedFromId } }
    if (cameFrom(router, original)) return original
  }
  return null
}

function askDelete() {
  toDelete.value = saved.value
  deleting.value = true
}

// To the recipes; back or forward from there skips the pages of the deleted
// recipe (they remember the deletion).
function deleted() {
  rememberDeletedRecipe(draft.id)
  toRecipes.go()
}
</script>

<template>
  <div ref="root" :class="['editor', { 'editor--columns': columns }]" @focusout="draft.flush()">
    <component
      :is="columns ? EditorColumns : EditorScreens"
      ref="layout"
      :status="status"
      :saving="saving"
      :resumed="resumed"
      :deletable="editing && !!saved"
      @save="save"
      @close="close"
      @recipes="leave.toRecipes"
      @image="imageOpen = true"
      @delete="askDelete"
      @keep="keepAsNew"
      @discard="saver.discard"
    />
    <p class="sr-only" aria-live="polite">{{ announcement }}</p>

    <LeaveDialog
      v-model:open="leave.asking.value"
      :title="draft.content.value.title"
      :edit="editing"
      :locked="!online"
      @keep="leave.keep"
      @discard="leave.discard"
      @save="saveAndClose"
    />
    <SaveSheets
      :saver="saver"
      :title="draft.content.value.title"
      :new-photo="draft.hasNewPhoto.value"
    />
    <ImageSheet v-model:open="imageOpen" v-model:undoable="imageUndoable" :saving="saving" />
    <RecipeDeleteDialog
      v-if="toDelete"
      v-model:open="deleting"
      :recipe="toDelete"
      @deleted="deleted"
    />
  </div>
</template>

<style scoped>
.editor {
  display: flex;
  flex-direction: column;
  width: 100%;
  max-width: 40rem;
  min-height: 100vh;
  min-height: 100dvh;
  margin: 0 auto;
}

.editor--columns {
  max-width: none;
  min-height: 0;
  margin: 0;
}

@media (min-width: 48rem) {
  /* The views of the phone stand in the page next to the sidebar. */
  .editor:not(.editor--columns) {
    padding-top: var(--space-4);
  }
}
</style>
