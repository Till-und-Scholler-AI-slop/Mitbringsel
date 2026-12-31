<script setup lang="ts">
import { computed, nextTick, onUnmounted, ref, useId, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseIcon from '@/components/base/BaseIcon.vue'
import { useKeyboardOpen } from '@/composables/useKeyboardInset'
import { usePastedSteps } from '@/composables/usePastedSteps'
import { useRecipeDraft } from '@/composables/useRecipeDraft'
import { useUndoChange } from '@/composables/useUndoChange'
import { isKeyClick } from '@/composables/useUnreadPause'
import { ignoreHeldEnter } from '@/services/heldEnter'
import {
  moveIngredient,
  moveStep,
  removeIngredient,
  removeStep,
  restoreStep,
  setStepText,
  splitStep,
  STEP_TEXT_MAX,
  stepIngredients,
  stepRoom,
  stepToRemove,
  type RemovedStep,
} from '@/services/recipeEditor'
import { useToastsStore } from '@/stores/toasts'

import IngredientInput from './IngredientInput.vue'
import IngredientRow from './IngredientRow.vue'
import MoveTargets from './MoveTargets.vue'
import PasteLinesDialog from './PasteLinesDialog.vue'
import SplitCard from './SplitCard.vue'
import StepBadge from './StepBadge.vue'

// The open step: its text, its ingredients and the field for more. From two
// steps on it can move up and down and be deleted; the focus stays on the
// arrow and a live region says where the step is now. A deleted step can
// come back by "Undo" in a toast, until the steps view closes. While an
// ingredient is corrected, the numbers of the other steps move it there (#651).
// A pasted text with several steps can be split into them (#650).
const props = defineProps<{ index: number }>()

const { t } = useI18n()
const draft = useRecipeDraft()
const toasts = useToastsStore()
const section = useTemplateRef<HTMLElement>('section')
const textarea = useTemplateRef<HTMLTextAreaElement>('textarea')
const lineInput = useTemplateRef<InstanceType<typeof IngredientInput>>('lineInput')
const entry = useTemplateRef<HTMLElement>('entry')
const heading = useTemplateRef<HTMLElement>('heading')
const splitCard = useTemplateRef<InstanceType<typeof SplitCard>>('splitCard')
const announcement = ref('')
const undoable = useUndoChange()
const textErrorId = useId()

// A screen reader only speaks a change: the same text again (two pastes of
// as many lines) needs the region empty in between.
async function announce(text: string) {
  if (text === announcement.value) {
    announcement.value = ''
    await nextTick()
  }
  announcement.value = text
}

const steps = computed(() => draft.content.value.steps ?? [])
const ingredients = computed(() => stepIngredients(draft.content.value, props.index))
const hasTools = computed(() => steps.value.length > 1)
const isFirst = computed(() => props.index === 0)
const isLast = computed(() => props.index === steps.value.length - 1)

const text = computed({
  get: () => steps.value[props.index] ?? '',
  set: (value: string) => {
    const before = text.value
    draft.change(setStepText(draft.content.value, props.index, value))
    pasting.onChange(before, value)
  },
})

const pasting = usePastedSteps(() => props.index, text)
const { pasted, offers } = pasting

// What a try to save found missing here: a text for this step, or any ingredient.
const textMissing = computed(
  () =>
    draft.tried.value &&
    draft.missing.value.some((p) => p.kind === 'stepText' && p.index === props.index),
)
const ingredientsMissing = computed(
  () => draft.tried.value && draft.missing.value.some((p) => p.kind === 'ingredients'),
)

const linePlaceholder = computed(() => {
  if (ingredients.value.length > 0) return t('recipes.editor.ingredient.placeholderMore')
  return isFirst.value
    ? t('recipes.editor.ingredient.placeholderFirst')
    : t('recipes.editor.ingredient.placeholderNext')
})

function move(offset: -1 | 1) {
  const to = props.index + offset
  if (to < 0 || to >= steps.value.length) return
  draft.change(moveStep(draft.content.value, props.index, offset))
  draft.setEditor({ active: to })
  void announce(t('recipes.editor.step.now', { n: to + 1 }))
}

let undoToast: number | null = null

// After a key the focus moves to "Undo", as a keyboard user would have to search
// for it; after a finger or a mouse to the text of the step that is open now.
async function remove(event: MouseEvent) {
  const fromKeyboard = isKeyClick(event)
  const removed = stepToRemove(draft.content.value, props.index)
  let back: number | null = null
  draft.change(removeStep(draft.content.value, props.index))
  draft.setEditor({ active: Math.max(0, props.index - 1), line: '' })
  undoToast = toasts.show({
    kind: 'success',
    icon: 'trash',
    text: t('recipes.editor.step.removed', { n: removed.index + 1 }),
    actionLabel: t('recipes.editor.step.undo'),
    focusAction: fromKeyboard,
    focusAfterAction: () => rowOf(back),
    onEnd: (reason) => {
      if (reason === 'action') back = undoRemove(removed)
    },
  })
  if (fromKeyboard) return
  await nextTick()
  textarea.value?.focus()
}

// The open step stays open; it moves down if the step comes back before it.
// Returns where the step is now; null if there is no room for it any more.
function undoRemove(removed: RemovedStep): number | null {
  const next = restoreStep(draft.content.value, removed)
  if (next === draft.content.value) return null
  const back = Math.min(removed.index, steps.value.length)
  draft.change(next)
  if (back <= props.index) draft.setEditor({ active: props.index + 1 })
  return back
}

// The folded row of a step (StepList); the open one if there is none.
function rowOf(index: number | null): HTMLElement | null {
  const entry = index === null ? null : section.value?.closest('ol')?.children[index]
  return entry?.querySelector('button') ?? textarea.value
}

// Once the steps view is gone (the end, or the editor left), undo would
// change a draft nobody sees.
onUnmounted(() => {
  if (undoToast !== null) toasts.close(undoToast)
})

function removeAt(index: number) {
  draft.change(removeIngredient(draft.content.value, index))
}

// Not for one deleted while its line is in the field: nothing is left to move.
const correctsHere = computed(() =>
  ingredients.value.some((e) => e.ingredient === draft.correction.value?.ingredient),
)
const moving = computed(() => hasTools.value && correctsHere.value)

// The field and the numbers come into view together, also once the keyboard
// has taken its half of the screen.
const keyboardOpen = useKeyboardOpen()
watch(
  [moving, keyboardOpen],
  () => {
    if (moving.value) entry.value?.scrollIntoView?.({ block: 'nearest' })
  },
  { flush: 'post' },
)

// Said and in view after each paste, as it may say something else then; the
// focus stays in the text.
watch(offers, () => void announce(splitCard.value?.spoken ?? ''), { flush: 'post' })
// A task later: after a paste the browser scrolls to the cursor, which can be
// far above the card.
watch([offers, keyboardOpen], () => setTimeout(() => splitCard.value?.scrollIntoView()), {
  flush: 'post',
})

// Each part of the pasted text gets a step of its own, and the ingredients go
// along. The first one is open then. A finger or a mouse gets the focus on its
// heading, as the text would open the keyboard; after a key it goes to "Undo".
async function split(event: MouseEvent) {
  // A word being put together goes into the text first: a button does not take
  // the focus in every browser, and the word would bring the whole text back.
  textarea.value?.blur()
  await nextTick()
  if (!pasted.value) return
  // New steps make new entries of the ingredients: a correction would lose its
  // own. One that names no ingredient stays in the field with its message.
  if (correctsHere.value && lineInput.value?.takeCorrection() === null) return
  const { parts } = pasted.value
  const count = ingredients.value.length
  const { content, unnamed } = splitStep(draft.content.value, props.index, parts)
  const offerAgain = pasting.take()
  undoable.change(content, {
    text: t('recipes.editor.split.done', { count: parts.length }),
    detail: splitDetail(count, unnamed),
    stays: true,
    focusAction: isKeyClick(event),
    onUndone: () => {
      offerAgain()
      void focusAfterUndo()
    },
    focusAfter: () => textarea.value,
  })
  if (!isKeyClick(event)) await focusHeading()
}

function splitDetail(count: number, unnamed: number): string | undefined {
  if (count === 0) return undefined
  if (unnamed === 0) return t('recipes.editor.split.doneAll')
  return t('recipes.editor.split.doneSome', { count: unnamed, n: props.index + 1 }, unnamed)
}

async function focusHeading() {
  await nextTick()
  heading.value?.focus()
}

// After a key the toasts give the focus to the text (`focusAfter`), one tick
// after the undo; they leave it alone if it is somewhere else by then.
async function focusAfterUndo() {
  await nextTick()
  await nextTick()
  if (document.activeElement !== textarea.value) heading.value?.focus()
}

function keepText() {
  pasting.end()
  focusText()
}

// The row of the ingredient at `index` in the content: here, or the folded row
// of its step.
function rowOfIngredient(index: number): HTMLElement | null {
  const at = ingredients.value.findIndex((e) => e.index === index)
  if (at >= 0) return rowAt(at)
  const step = draft.content.value.ingredients[index]?.step
  return rowOf(step ? step - 1 : null)
}

function rowAt(at: number): HTMLElement | null {
  return section.value?.querySelectorAll<HTMLElement>('.ingredients .edit')[at] ?? null
}

// The ingredient being corrected goes to the step at `to`, with what the field
// says. Its row goes away with the numbers, so the focus takes the row that is
// in its place now, else the one before, else the field.
async function moveTo(to: number, event: MouseEvent) {
  const index = lineInput.value?.takeCorrection() ?? null
  if (index === null) return
  const content = draft.content.value
  const at = ingredients.value.findIndex((e) => e.index === index)
  undoable.change(moveIngredient(content, index, to), {
    text: t('recipes.editor.move.done', { name: content.ingredients[index]!.name, n: to + 1 }),
    focusAfter: () => rowOfIngredient(index),
  })
  await nextTick()
  const row = rowAt(Math.min(at, ingredients.value.length - 1))
  if (!row) return lineInput.value?.focus()
  row.focus()
  if (isKeyClick(event)) ignoreHeldEnter(row)
}

function focusText() {
  textarea.value?.focus()
}

// Where the focus is in the step: the ingredient field, or anywhere else
// in it (taken as its text); null if it is not in the step.
function focusArea(): 'line' | 'stepText' | null {
  if (lineInput.value?.hasFocus()) return 'line'
  return section.value?.contains(document.activeElement) ? 'stepText' : null
}

defineExpose({
  focusText,
  focusLine: () => lineInput.value?.focus(),
  commitLine: () => lineInput.value?.commitLine() ?? true,
  focusArea,
})
</script>

<template>
  <section ref="section" class="step">
    <div class="head">
      <StepBadge :index="index" large />
      <h2 ref="heading" class="heading" tabindex="-1">
        {{ t('recipes.editor.step.heading', { n: index + 1 }) }}
      </h2>
      <span v-if="hasTools" class="tools">
        <button
          type="button"
          class="tool"
          :aria-label="t('recipes.editor.step.up')"
          :aria-disabled="isFirst || undefined"
          @click="move(-1)"
        >
          <BaseIcon name="arrowUp" :size="20" :stroke-width="2.75" />
        </button>
        <button
          type="button"
          class="tool"
          :aria-label="t('recipes.editor.step.down')"
          :aria-disabled="isLast || undefined"
          @click="move(1)"
        >
          <BaseIcon name="arrowDown" :size="20" :stroke-width="2.75" />
        </button>
        <button
          type="button"
          class="tool tool--danger"
          :aria-label="t('recipes.editor.step.remove')"
          @click="remove"
        >
          <BaseIcon name="trash" :size="20" />
        </button>
      </span>
    </div>
    <p class="sr-only" aria-live="polite">{{ announcement }}</p>

    <label class="text-field">
      <span class="sr-only">{{ t('recipes.editor.step.text', { n: index + 1 }) }}</span>
      <textarea
        ref="textarea"
        v-model="text"
        class="text"
        :placeholder="
          isFirst
            ? t('recipes.editor.step.firstPlaceholder')
            : t('recipes.editor.step.nextPlaceholder')
        "
        :maxlength="STEP_TEXT_MAX"
        :aria-invalid="textMissing || undefined"
        :aria-describedby="textMissing ? textErrorId : undefined"
        @paste="pasting.onPaste"
        @beforeinput="pasting.onBeforeInput($event as InputEvent)"
      />
    </label>
    <p v-if="textMissing" :id="textErrorId" class="error">
      <BaseIcon name="alert" :size="18" />
      <span>{{ t('recipes.editor.step.textMissing') }}</span>
    </p>

    <SplitCard
      v-if="pasted"
      ref="splitCard"
      :kind="pasted.kind"
      :count="pasted.parts.length"
      :free="stepRoom(draft.content.value)"
      :with-ingredients="ingredients.length > 0"
      @split="split"
      @keep="keepText"
    />

    <h3 class="need">
      {{
        ingredients.length > 0
          ? t('recipes.editor.step.needCount', { count: ingredients.length })
          : t('recipes.editor.step.need')
      }}
    </h3>
    <ul v-if="ingredients.length > 0" class="ingredients">
      <IngredientRow
        v-for="entry in ingredients"
        :key="entry.index"
        :ingredient="entry.ingredient"
        :correcting="lineInput?.correcting === entry.ingredient"
        @edit="lineInput?.correct(entry.ingredient)"
        @remove="removeAt(entry.index)"
      />
    </ul>
    <div ref="entry" class="entry">
      <IngredientInput
        ref="lineInput"
        :index="index"
        :placeholder="linePlaceholder"
        :missing="ingredientsMissing ? t('recipes.editor.ingredient.missing') : null"
      />
      <MoveTargets
        v-if="moving"
        :index="index"
        :step-count="steps.length"
        @move="moveTo"
        @cancel="lineInput?.cancelCorrection()"
      />
    </div>
    <PasteLinesDialog
      :index="index"
      :concealed="moving"
      @added="announce(t('recipes.editor.ingredient.addedMany', $event))"
    />
  </section>
</template>

<style scoped>
.step {
  /* A size container for the narrow tool row below. */
  container-type: inline-size;
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
  padding: 0.875rem;
  border-radius: 1.375rem;
  background: var(--color-surface);
}

.head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.625rem;
  min-height: var(--size-touch);
}

.heading {
  flex: 1;
  min-width: 0;
  margin: 0;
  font-size: 1.25rem;
  font-weight: var(--font-weight-black);
  line-height: 1.5625rem;
  letter-spacing: -0.02em;
}

.tools {
  display: flex;
  margin-left: auto;
}

.tool {
  flex: none;
  display: grid;
  place-items: center;
  width: var(--size-touch);
  height: var(--size-touch);
  padding: 0;
  border: 0;
  border-radius: var(--radius-full);
  background: transparent;
  color: var(--color-text);
  cursor: pointer;
}

.tool[aria-disabled='true'] {
  color: var(--color-divider);
  cursor: default;
}

.tool--danger {
  color: var(--color-danger-text);
}

/* A very narrow step (a small phone at 200 %): ↑, ↓ and delete, 3rem each,
   are wider than the step. They take a line of their own and share its
   width, each still at least 44 px wide. A phone at 100 % keeps them as
   they are. */
@container (width < 10rem) {
  .tools {
    flex-basis: 100%;
  }

  .tool {
    flex: 1 1 0;
    width: auto;
    min-width: 44px;
  }
}

.text {
  display: block;
  width: 100%;
  min-height: 6rem;
  /* Grows with the text where the browser can (Chrome), else scrolls. */
  field-sizing: content;
  box-sizing: border-box;
  padding: 0.6875rem 0.875rem;
  border: var(--border-width-md) solid var(--color-border);
  border-radius: var(--radius-md);
  background: var(--color-field);
  color: var(--color-text);
  font: inherit;
  font-size: var(--font-size-md);
  font-weight: var(--font-weight-medium);
  line-height: 1.4375rem;
  resize: none;
}

.text[aria-invalid='true'] {
  border-color: var(--color-danger-text);
}

.error {
  display: flex;
  align-items: flex-start;
  gap: var(--space-1-5);
  margin: 0;
  color: var(--color-danger-text);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
}

.text::placeholder {
  color: var(--color-text-muted);
  opacity: 1;
}

.need {
  margin: 0;
  color: var(--color-text-muted);
  font-size: 0.8125rem;
  font-weight: var(--font-weight-black);
  letter-spacing: 0.08em;
  line-height: 1.125rem;
  text-transform: uppercase;
}

/* Scrolled into view as a whole, clear of the head and the bar of the editor. */
.heading,
.offer,
.entry {
  scroll-margin-block: 5rem 6rem;
}

.entry {
  display: flex;
  flex-direction: column;
  gap: 0.625rem;
}

/* The bar has two rows with a large font (EditorFooter). */
@media (width < 18rem) {
  .heading,
  .offer,
  .entry {
    scroll-margin-bottom: 9.75rem;
  }
}

/* The head does not stay in a low window (EditorHeader). */
@media (height < 32rem) {
  .heading,
  .offer,
  .entry {
    scroll-margin-top: var(--space-2);
  }
}

/* Columns for quantity, name and ×: the quantity column is as wide as the
   widest quantity, at most half the list; the rows (IngredientRow) share
   the columns through subgrid. The rows ask the list's width (container)
   whether there is room for the columns at all. */
.ingredients {
  container-type: inline-size;
  display: grid;
  grid-template-columns: fit-content(50%) minmax(0, 1fr) auto;
  margin: 0;
  padding: 0;
  border-top: 1.5px solid var(--color-divider);
  border-bottom: 1.5px solid var(--color-divider);
  list-style: none;
}
</style>
