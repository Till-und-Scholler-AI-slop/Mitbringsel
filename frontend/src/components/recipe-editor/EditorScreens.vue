<script setup lang="ts">
import { computed, nextTick, ref, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useEditorSteps } from '@/composables/useEditorSteps'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { useRecipeFinish } from '@/composables/useRecipeFinish'
import { trimSpace } from '@/services/recipeContent'
import { dropEmptySteps, STEPS_MAX } from '@/services/recipeEditor'

import DeleteRecipeButton from './DeleteRecipeButton.vue'
import EditorFooter from './EditorFooter.vue'
import EditorHeader from './EditorHeader.vue'
import type { EditorLayout, FocusArea, Resumed } from './editorLayout'
import FinishOverview from './FinishOverview.vue'
import GoneCard from './GoneCard.vue'
import OfflineCard from './OfflineCard.vue'
import ResumeNotice from './ResumeNotice.vue'
import SaveFooter from './SaveFooter.vue'
import SlipSheet from './SlipSheet.vue'
import StepList from './StepList.vue'
import TitleCard from './TitleCard.vue'

// The recipe editor one view at a time, on the phone and below the two
// columns (design boards "rezepte-weg3b-*", #285): the steps one after the
// other, the open one with its ingredients, and a bar to go on; at the end
// ("Zum Schluss") what is optional and "Speichern".
//
// A saved recipe (c5, c6) opens at the end as its overview, with "Rezept
// löschen"; a step opens from there with a way back to the overview, and
// the step list ends with "Neuer Schritt am Ende".
const props = defineProps<{
  status: string
  saving: boolean
  resumed: Resumed | null
  deletable: boolean
}>()
const emit = defineEmits<{
  save: []
  close: []
  /** Only the two columns have the link to the recipes. */
  recipes: []
  image: []
  delete: []
  keep: []
  discard: []
}>()

const { t } = useI18n()
const { online } = useOnlineStatus()
const draft = useRecipeDraft()
const editing = draft.edit
const stepList = useTemplateRef<InstanceType<typeof StepList>>('stepList')
const titleCard = useTemplateRef<InstanceType<typeof TitleCard>>('titleCard')
const end = useTemplateRef<InstanceType<typeof FinishOverview>>('end')
const saveFooter = useTemplateRef<InstanceType<typeof SaveFooter>>('saveFooter')
const header = useTemplateRef<InstanceType<typeof EditorHeader>>('header')

// The two columns have no end of their own: a line typed or a correction
// running there while the draft stood at the end (a change opens there)
// is at its step. This view shows that step, so the line is in sight and
// goes with "Zum Schluss" as usual, and is not left out of what is saved.
if (
  draft.editor.value.screen === 'end' &&
  (trimSpace(draft.editor.value.line) !== '' || draft.correction.value !== null)
) {
  draft.setEditor({ screen: 'steps' })
}

// The name card folds once a later step is open; one step alone keeps it
// open, and so does an error at the name.
const titleOpen = ref((draft.content.value.steps ?? []).length === 1)
const { steps, currentEmpty, isLast, full, lineTaken, open, addLast } = useEditorSteps(
  stepList,
  () => {
    titleOpen.value = false
  },
)
const { nameError, endHint, endAlert, fix, showMissing } = useRecipeFinish({
  openStep: open,
  fixTitle,
  fixSource: () => end.value?.focusSource(),
  focusMissing: () => end.value?.focusMissing(),
})

const onSteps = computed(() => draft.editor.value.screen === 'steps')

const heading = computed(() => {
  if (editing) return t('recipes.editor.editTitle')
  return onSteps.value ? t('recipes.editor.newTitle') : t('recipes.editor.endTitle')
})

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

async function fixTitle() {
  titleOpen.value = true
  draft.setEditor({ screen: 'steps' })
  await nextTick()
  titleCard.value?.focus()
}

async function toEnd() {
  if (!lineTaken()) return
  draft.change(dropEmptySteps(draft.content.value))
  draft.setEditor({ screen: 'end', active: 0, line: '' })
  window.scrollTo(0, 0)
  await nextTick()
  end.value?.focus()
}

// After a change of layout, or in an editor that replaced another one: the
// focus where it was in the other one. The
// name and the step are in the steps view; "Speichern" only at the end or
// while saving.
async function restoreFocus(area: FocusArea) {
  if (area === 'title') return fixTitle()
  if ((area === 'stepText' || area === 'line') && !props.saving) {
    if (!onSteps.value) draft.setEditor({ screen: 'steps' })
    await nextTick()
    if (area === 'line') stepList.value?.focusLine()
    else stepList.value?.focusText()
    return
  }
  if (area === 'save' && saveFooter.value) return saveFooter.value.focus()
  if (onSteps.value) header.value?.focus()
  else end.value?.focus()
}

function focusArea(): FocusArea {
  if (titleCard.value?.hasFocus()) return 'title'
  return stepList.value?.focusArea() ?? (saveFooter.value?.hasFocus() ? 'save' : 'top')
}

async function toSteps() {
  draft.setEditor({ screen: 'steps' })
  await nextTick()
  stepList.value?.focusText()
}

function next() {
  if (!lineTaken()) return
  // A change goes back to its overview.
  if (editing || nextIsEnd.value) return void toEnd()
  // Nothing written in the only step yet: there is nothing to go on from.
  if (currentEmpty.value) return stepList.value?.focusText()
  if (!isLast.value) return void open(draft.editor.value.active + 1)
  addLast()
}

function onHeader() {
  if (onSteps.value) return editing ? void toEnd() : emit('close')
  if (editing) return emit('close')
  void toSteps()
}

defineExpose<EditorLayout>({
  showMissing,
  showTitle: fixTitle,
  commitLine: lineTaken,
  // The sheet that swapped the editor gave the focus back to the old one,
  // which is gone: the new one takes it, at the button that saves now (the
  // rest is locked while saving) or where the user is.
  focusArea,
  restoreFocus,
})
</script>

<template>
  <!-- While saving, only the bar's button stays usable: a change now
       would not be in what is sent. -->
  <EditorHeader
    ref="header"
    :inert="saving || undefined"
    :title="heading"
    :status="status"
    :alert="draft.gone.value && online"
    :back="onSteps === editing"
    :button-label="headerLabel"
    @action="onHeader"
  />

  <main class="content" :inert="saving || undefined">
    <OfflineCard v-if="!online" />
    <GoneCard
      v-if="draft.gone.value"
      :unchanged="draft.unchanged.value"
      :locked="!online"
      @close="$emit('close')"
      @keep="$emit('keep')"
      @discard="$emit('discard')"
    />

    <template v-if="onSteps">
      <ResumeNotice v-if="resumed" :when="resumed.when" :step="resumed.step" />
      <TitleCard
        ref="titleCard"
        :open="titleOpen || nameError !== null"
        :error="nameError"
        @open="titleOpen = true"
      />
      <StepList ref="stepList" @open="open" />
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
      <FinishOverview
        ref="end"
        @steps="toSteps"
        @image="$emit('image')"
        @change="open"
        @fix="fix"
      />
      <DeleteRecipeButton v-if="deletable" @delete="$emit('delete')" />
    </template>
  </main>

  <!-- While saving the bar is the busy "Speichern", also in the steps
       (saved from the leave sheet, or from the two columns before the
       window got narrow): the way on would change what is sent. -->
  <EditorFooter v-if="onSteps && !saving" :label="footerLabel" @next="next">
    <SlipSheet @change="open" />
  </EditorFooter>
  <SaveFooter
    v-else
    ref="saveFooter"
    :hint="endHint"
    :alert="endAlert"
    :locked="!online"
    :saving="saving"
    @save="$emit('save')"
  />
</template>

<style scoped>
.content {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  padding: var(--space-3) var(--space-3) var(--space-5);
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
</style>
