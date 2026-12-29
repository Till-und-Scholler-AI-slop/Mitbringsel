<script setup lang="ts">
import { computed, nextTick, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useEditorSteps } from '@/composables/useEditorSteps'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { useMissingCard, useRecipeFinish } from '@/composables/useRecipeFinish'
import { addStep, STEPS_MAX } from '@/services/recipeEditor'

import ColumnsHeader from './ColumnsHeader.vue'
import type { EditorLayout, FocusArea, Resumed } from './editorLayout'
import FinishAside from './FinishAside.vue'
import GoneCard from './GoneCard.vue'
import MissingCard from './MissingCard.vue'
import OfflineCard from './OfflineCard.vue'
import ResumeNotice from './ResumeNotice.vue'
import StepList from './StepList.vue'
import TitleCard from './TitleCard.vue'

// The recipe editor in two columns, from EDITOR_COLUMNS_QUERY on (designs
// "rezepte-weg3b-d6", "d7"): a head with the way back to the recipes, the
// status line, "Abbrechen" and "Speichern"; left the name with the servings
// and the steps, right the slip, growing with them, and what is optional.
// There is no end of its own: after a try to save, the card of what is
// missing stands above the name. The same draft as in EditorScreens; the
// sheets are dialogs here.
defineProps<{ status: string; saving: boolean; resumed: Resumed | null; deletable: boolean }>()
defineEmits<{
  save: []
  close: []
  recipes: []
  image: []
  delete: []
  keep: []
  discard: []
}>()

const { t } = useI18n()
const { online } = useOnlineStatus()
const draft = useRecipeDraft()
const header = useTemplateRef<InstanceType<typeof ColumnsHeader>>('header')
const stepList = useTemplateRef<InstanceType<typeof StepList>>('stepList')
const titleCard = useTemplateRef<InstanceType<typeof TitleCard>>('titleCard')
const missingCard = useTemplateRef<InstanceType<typeof MissingCard>>('missingCard')
const aside = useTemplateRef<InstanceType<typeof FinishAside>>('aside')

const { steps, isEmpty, lineTaken, open } = useEditorSteps(stepList)
const { nameError, endHint, endAlert, fix, showMissing } = useRecipeFinish({
  openStep: open,
  fixTitle,
  fixSource: () => aside.value?.focusSource(),
  focusMissing: () => missingCard.value?.focus(),
})
const { shown: showCard, rejected } = useMissingCard()

// No room for another step: the hint says so, whichever step is open.
const canAdd = computed(() => steps.value.length < STEPS_MAX)

async function fixTitle() {
  await nextTick()
  titleCard.value?.focus()
}

// "Nächster Schritt" ("Neuer Schritt am Ende" for a change, as on the
// phone): a new step at the end. An empty last step is opened
// instead: a second empty one would only be dropped when saving.
function nextStep() {
  if (!lineTaken()) return
  const last = steps.value.length - 1
  if (!isEmpty(last)) draft.change(addStep(draft.content.value))
  void open(steps.value.length - 1)
}

defineExpose<EditorLayout>({
  showMissing,
  showTitle: fixTitle,
  commitLine: lineTaken,
  focusArea(): FocusArea {
    if (titleCard.value?.hasFocus()) return 'title'
    return stepList.value?.focusArea() ?? (header.value?.saveHasFocus() ? 'save' : 'top')
  },
  // After a change of layout, or in an editor that replaced another one:
  // the focus where it was in the other one.
  restoreFocus(area) {
    if (area === 'title') titleCard.value?.focus()
    else if (area === 'stepText') stepList.value?.focusText()
    else if (area === 'line') stepList.value?.focusLine()
    else if (area === 'save') header.value?.focusSave()
    else header.value?.focus()
  },
})
</script>

<template>
  <div class="columns-page">
    <ColumnsHeader
      ref="header"
      :status="status"
      :saving="saving"
      @close="$emit('close')"
      @recipes="$emit('recipes')"
      @save="$emit('save')"
    />

    <!-- While saving, only "Speichern" in the head stays usable: a change
         now would not be in what is sent. -->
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
      <div class="columns">
        <div class="main">
          <ResumeNotice v-if="resumed" :when="resumed.when" :step="resumed.step" />
          <MissingCard
            v-if="showCard"
            ref="missingCard"
            :problems="draft.missing.value"
            :rejected="rejected"
            @fix="fix"
          />
          <TitleCard ref="titleCard" open wide :error="nameError" />
          <StepList ref="stepList" @open="open" />
          <p v-if="!canAdd" class="full">
            {{ t('recipes.editor.step.tooMany', { max: STEPS_MAX }) }}
          </p>
          <button v-if="canAdd" type="button" class="next press-sticker" @click="nextStep">
            <BaseIcon name="plus" :size="20" :stroke-width="2.75" />
            {{ draft.edit ? t('recipes.editor.step.addLast') : t('recipes.editor.footer.next') }}
          </button>
        </div>
        <FinishAside
          ref="aside"
          class="aside"
          :hint="endHint"
          :alert="endAlert"
          :deletable="deletable"
          @image="$emit('image')"
          @change="open"
          @delete="$emit('delete')"
        />
      </div>
    </main>
  </div>
</template>

<style scoped>
.columns-page {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
  max-width: 67.5rem;
  padding: var(--space-8) var(--space-8) 3.5rem;
}

.content {
  display: flex;
  flex-direction: column;
  gap: var(--space-5);
}

.columns {
  display: flex;
  align-items: flex-start;
  gap: 1.75rem;
}

.main {
  flex: 999 1 26.25rem;
  min-width: 0;
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}

.aside {
  flex: 1 1 21.25rem;
  min-width: 0;
  max-width: 25rem;
}

.full {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-bold);
}

.next {
  align-self: flex-start;
  display: flex;
  align-items: center;
  gap: var(--space-2);
  min-height: 3.25rem;
  box-sizing: border-box;
  padding: 0 1.375rem;
  border: var(--border-width-md) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  box-shadow: var(--shadow-sticker);
  font: inherit;
  font-size: 1.0625rem;
  font-weight: var(--font-weight-black);
  cursor: pointer;
}
</style>
