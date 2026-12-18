<script setup lang="ts">
import { computed, nextTick, onMounted, ref, shallowRef, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import BaseIcon from '@/components/base/BaseIcon.vue'
import RecipeDeleteDialog from '@/components/recipes/RecipeDeleteDialog.vue'
import { useErrorText } from '@/composables/useErrorMessage'
import { useLeaveRecipeEditor } from '@/composables/useLeaveRecipeEditor'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { provideRecipeDraft } from '@/composables/useRecipeDraft'
import { useRecipeSave, type DraftSwap } from '@/composables/useRecipeSave'
import { backOrReplace } from '@/router/historyNav'
import { trimSpace, type RecipeDraft } from '@/services/recipeContent'
import {
  addStep,
  dropEmptySteps,
  STEPS_MAX,
  stepIngredients,
  type SaveProblem,
} from '@/services/recipeEditor'
import { formatWhen, savedAt } from '@/services/relativeTime'
import { useRecipesStore } from '@/stores/recipes'
import type { Recipe } from '@/types/api'

import EditorFooter from './EditorFooter.vue'
import EditorHeader from './EditorHeader.vue'
import FinishOverview from './FinishOverview.vue'
import LeaveDialog from './LeaveDialog.vue'
import OfflineCard from './OfflineCard.vue'
import ResumeNotice from './ResumeNotice.vue'
import SaveFooter from './SaveFooter.vue'
import SaveSheets from './SaveSheets.vue'
import SlipSheet from './SlipSheet.vue'
import StepEditor from './StepEditor.vue'
import StepRow from './StepRow.vue'
import TitleCard from './TitleCard.vue'

// The recipe editor on the phone (design boards "rezepte-weg3b-*", #285):
// the steps one after the other, the open one with its ingredients, and a
// bar to go on; at the end ("Zum Schluss") what is optional and "Speichern".
// The draft is the only state of the recipe; it is stored on the device
// while writing (useRecipeDraft) and sent only by "Speichern" (useRecipeSave).
//
// A saved recipe (c5, c6) opens at the end as its overview, with "Rezept
// löschen"; a step opens from there with a way back to the overview, and
// the step list ends with "Neuer Schritt am Ende".

/** A draft opened again after this long says when it was and where the user was. */
const RESUME_AFTER_MS = 10 * 60 * 1000

const props = withDefaults(
  defineProps<{
    draft: RecipeDraft
    saveAtStart?: boolean
    takeFocus?: boolean
    reloaded?: boolean
  }>(),
  { saveAtStart: false, takeFocus: false, reloaded: false },
)
// Another draft in place of this one (after a conflict or `gone`); the page
// swaps the editor, `saveAtStart` asks the new one to save at once,
// `reloaded` says it is the version of another device, and `takeFocus`
// lets it take the focus the old one had in its sheet.
const emit = defineEmits<{ replace: [draft: RecipeDraft, how: DraftSwap] }>()

const { t, locale } = useI18n()
const router = useRouter()
const recipes = useRecipesStore()
const { online } = useOnlineStatus()
const draft = provideRecipeDraft(props.draft)
const { content, editor } = draft
const errorText = useErrorText()
const stepEditor = useTemplateRef<InstanceType<typeof StepEditor>>('stepEditor')
const titleCard = useTemplateRef<InstanceType<typeof TitleCard>>('titleCard')
const end = useTemplateRef<InstanceType<typeof FinishOverview>>('end')
const saveFooter = useTemplateRef<InstanceType<typeof SaveFooter>>('saveFooter')
const saver = useRecipeSave(draft, {
  showMissing,
  showTitle: fixTitle,
  replaceDraft: (next, how) => emit('replace', next, how),
})
const { saving, save } = saver
const leave = useLeaveRecipeEditor(draft, saving)
// A change to a saved recipe, not a new one.
const editing = draft.edit
// The saved recipe, which "Rezept löschen" deletes. The sheet keeps the one
// it opened with: once deleted, the store no longer has it.
const saved = computed(() => recipes.get(draft.id))
const toDelete = shallowRef<Recipe | null>(null)
const deleting = ref(false)

function askDelete() {
  toDelete.value = saved.value
  deleting.value = true
}

onMounted(() => {
  // The sheet that swapped the editor gave the focus back to the old one,
  // which is gone: the new one takes it, at the button that saves now (the
  // rest is locked while saving) or at the name.
  if (props.takeFocus) {
    if (props.saveAtStart) saveFooter.value?.focus()
    else if (onSteps.value) stepEditor.value?.focusText()
    else end.value?.focus()
  }
  if (props.saveAtStart) void save()
})

const steps = computed(() => content.value.steps ?? [])
const active = computed(() => editor.value.active)
const onSteps = computed(() => editor.value.screen === 'steps')
// The name card folds once a later step is open; one step alone keeps it
// open, and so does an error at the name.
const titleOpen = ref(steps.value.length === 1)
const nameError = computed(() => {
  if (draft.rejected.value === 'RECIPE_TITLE_INVALID') return errorText(draft.rejected.value)
  const missing = draft.tried.value && draft.missing.value.some((p) => p.kind === 'title')
  return missing ? t('recipes.editor.name.missing') : null
})

const endHint = computed(() => {
  if (!online.value) return t('recipes.editor.end.hintOffline')
  if (draft.tried.value && draft.missing.value.length > 0) {
    return t('recipes.editor.end.hintMissing')
  }
  return editing ? t('recipes.editor.end.hintEdit') : t('recipes.editor.end.hint')
})

const heading = computed(() => {
  if (editing) return t('recipes.editor.editTitle')
  return onSteps.value ? t('recipes.editor.newTitle') : t('recipes.editor.endTitle')
})

// A change says whether there is anything to save, and when the recipe was
// saved: "Zuletzt gespeichert heute, 18:20", after a reload the version of
// the other device, "Fassung von 18:42 geladen".
const editStatus = computed(() => {
  const recipe = saved.value
  if (!recipe || !draft.unchanged.value) return t('recipes.editor.status.changed')
  const at = new Date(recipe.updatedAt)
  if (props.reloaded) {
    return t('recipes.editor.status.reloaded', { when: savedAt(at, new Date(), locale.value) })
  }
  return t('recipes.editor.status.lastSaved', { when: formatWhen(at, new Date(), locale.value) })
})

const status = computed(() => {
  if (!online.value) return t('recipes.editor.status.offline')
  if (editing) return editStatus.value
  const stored = recipes.draft(draft.id)
  // A new draft is stored with its first change (updatedAt moves on).
  const fresh = stored?.updatedAt === stored?.createdAt
  if (!stored || fresh) return t('recipes.editor.status.nothing')
  return t('recipes.editor.status.saved', {
    when: savedAt(new Date(stored.updatedAt), new Date(), locale.value),
  })
})

// Only for a draft written a while ago and left in its steps; one left at
// the end was at no step.
const resumed = (() => {
  const { createdAt, updatedAt } = props.draft
  if (!onSteps.value) return null
  if (updatedAt === createdAt || Date.now() - Date.parse(updatedAt) < RESUME_AFTER_MS) return null
  return { when: formatWhen(new Date(updatedAt), new Date(), locale.value), step: active.value + 1 }
})()

const currentEmpty = computed(
  () =>
    trimSpace(steps.value[active.value] ?? '') === '' &&
    stepIngredients(content.value, active.value).length === 0,
)
const isLast = computed(() => active.value === steps.value.length - 1)
// The last step of as many as a recipe can have: no room for another one.
const full = computed(() => isLast.value && steps.value.length >= STEPS_MAX)
// An empty step among others, or no room for another step: the way on is the end.
const nextIsEnd = computed(() => (currentEmpty.value && steps.value.length > 1) || full.value)
const canFinish = computed(() => !currentEmpty.value || steps.value.length > 1)

const headerLabel = computed(() => {
  if (onSteps.value) return editing ? t('recipes.editor.toOverview') : t('recipes.editor.close')
  return editing ? t('recipes.editor.close') : t('recipes.editor.backToSteps')
})
const footerLabel = computed(() => {
  if (editing) return t('recipes.editor.toOverview')
  return nextIsEnd.value ? t('recipes.editor.footer.finish') : t('recipes.editor.footer.next')
})

// A line typed into the ingredient field goes with the step before another
// step or view opens; one that names no ingredient keeps the user here.
function lineTaken(): boolean {
  return stepEditor.value?.commitLine() ?? true
}

async function openStep(index: number, focus: 'text' | 'line' = 'text') {
  if (!lineTaken()) return
  titleOpen.value = false
  draft.setEditor({ screen: 'steps', active: index, line: '' })
  await nextTick()
  if (focus === 'line') stepEditor.value?.focusLine()
  else stepEditor.value?.focusText()
}

async function fixTitle() {
  titleOpen.value = true
  draft.setEditor({ screen: 'steps' })
  await nextTick()
  titleCard.value?.focus()
}

// A row of the card of what is missing: to the field that fixes it.
function fix(problem: SaveProblem) {
  if (problem.kind === 'title') return void fixTitle()
  if (problem.kind === 'ingredients') return void openStep(0, 'line')
  void openStep(problem.index)
}

async function showMissing() {
  window.scrollTo(0, 0)
  await nextTick()
  end.value?.focusMissing()
}

async function toEnd() {
  if (!lineTaken()) return
  draft.change(dropEmptySteps(content.value))
  draft.setEditor({ screen: 'end', active: 0, line: '' })
  window.scrollTo(0, 0)
  await nextTick()
  end.value?.focus()
}

async function toSteps() {
  draft.setEditor({ screen: 'steps' })
  await nextTick()
  stepEditor.value?.focusText()
}

function next() {
  if (!lineTaken()) return
  // A change goes back to its overview.
  if (editing || nextIsEnd.value) return void toEnd()
  // Nothing written in the only step yet: there is nothing to go on from.
  if (currentEmpty.value) return stepEditor.value?.focusText()
  if (!isLast.value) return void openStep(active.value + 1)
  draft.change(addStep(content.value))
  void openStep(steps.value.length - 1)
}

// "Neuer Schritt am Ende" of a change.
function addLast() {
  if (!lineTaken()) return
  draft.change(addStep(content.value))
  void openStep(steps.value.length - 1)
}

// A change closes to the recipe's read page, a new one to the list.
function close() {
  const to = editing ? { name: 'recipe', params: { id: draft.id } } : { name: 'recipes' }
  void backOrReplace(router, to)
}

function onHeader() {
  if (onSteps.value) return editing ? void toEnd() : close()
  if (editing) return close()
  void toSteps()
}

// "Speichern und schließen" of the leave sheet: saved, the editor goes to
// the read page; otherwise it stays with the sheet or toast of the result.
// A line typed into the ingredient field goes with what is saved, as
// "Speichern" at the end takes it too; one that names no ingredient keeps
// the user at the field with its message.
function saveAndClose() {
  leave.asking.value = false
  if (!lineTaken()) return
  void save()
}

function deleted() {
  void backOrReplace(router, { name: 'recipes' })
}
</script>

<template>
  <div class="editor" @focusout="draft.flush()">
    <!-- While saving, only the bar's button stays usable: a change now
         would not be in what is sent. -->
    <EditorHeader
      :inert="saving || undefined"
      :title="heading"
      :status="status"
      :back="onSteps === editing"
      :button-label="headerLabel"
      @action="onHeader"
    />

    <main class="content" :inert="saving || undefined">
      <OfflineCard v-if="!online" />

      <template v-if="onSteps">
        <ResumeNotice v-if="resumed" :when="resumed.when" :step="resumed.step" />
        <TitleCard
          ref="titleCard"
          :open="titleOpen || nameError !== null"
          :error="nameError"
          @open="titleOpen = true"
        />
        <ol class="steps">
          <li v-for="(text, i) in steps.slice(0, active)" :key="`before-${i}`">
            <StepRow
              :index="i"
              :text="text"
              :ingredient-count="stepIngredients(content, i).length"
              @open="openStep(i)"
            />
          </li>
          <li>
            <StepEditor ref="stepEditor" :index="active" />
          </li>
          <li v-for="(text, i) in steps.slice(active + 1)" :key="`after-${i}`">
            <StepRow
              :index="active + 1 + i"
              :text="text"
              :ingredient-count="stepIngredients(content, active + 1 + i).length"
              @open="openStep(active + 1 + i)"
            />
          </li>
        </ol>
        <p v-if="full" class="full">{{ t('recipes.editor.step.tooMany', { max: STEPS_MAX }) }}</p>
        <template v-if="editing">
          <button v-if="steps.length < STEPS_MAX" type="button" class="finish" @click="addLast">
            <BaseIcon name="plus" :size="18" :stroke-width="2.75" />
            {{ t('recipes.editor.step.addLast') }}
          </button>
        </template>
        <button v-else-if="canFinish" type="button" class="finish" @click="toEnd">
          <BaseIcon name="check" :size="18" :stroke-width="2.75" />
          {{ t('recipes.editor.step.last') }}
        </button>
      </template>

      <template v-else>
        <FinishOverview ref="end" @steps="toSteps" @change="openStep" @fix="fix" />
        <button v-if="editing && saved" type="button" class="delete" @click="askDelete">
          <BaseIcon name="trash" :size="18" :stroke-width="2.5" />
          {{ t('recipes.editor.end.delete') }}
        </button>
      </template>
    </main>

    <EditorFooter v-if="onSteps" :label="footerLabel" @next="next">
      <SlipSheet @change="openStep" />
    </EditorFooter>
    <SaveFooter
      v-else
      ref="saveFooter"
      :hint="endHint"
      :locked="!online"
      :saving="saving"
      @save="save"
    />

    <LeaveDialog
      v-model:open="leave.asking.value"
      :title="content.title"
      :edit="editing"
      :locked="!online"
      @keep="leave.keep"
      @discard="leave.discard"
      @save="saveAndClose"
    />
    <SaveSheets :saver="saver" :title="content.title" />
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

.content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  padding: var(--space-3) var(--space-3) var(--space-5);
}

.steps {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  margin: 0;
  padding: 0;
  list-style: none;
}

.delete {
  align-self: flex-start;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 3rem;
  box-sizing: border-box;
  margin-top: var(--space-1);
  padding: 0 var(--space-4) 0 var(--space-3);
  border: var(--border-width-sm) solid var(--color-danger-text);
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-danger-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}

.full {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
  text-align: center;
}

.finish {
  align-self: center;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 3rem;
  box-sizing: border-box;
  margin-top: var(--space-1);
  padding: 0 1.125rem;
  border: var(--border-width-sm) solid var(--color-border);
  border-radius: var(--radius-full);
  background: var(--color-surface);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  cursor: pointer;
}

@media (min-width: 48rem) {
  /* Until the two columns of the desktop (PR 6 of the editor plan), the
     phone views stand in the page next to the sidebar. */
  .editor {
    padding-top: var(--space-4);
  }
}
</style>
