<script setup lang="ts">
import { computed, nextTick, ref, shallowRef, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseDialog from '@/components/base/BaseDialog.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import { useAddToList, type AddedResult } from '@/composables/useAddToList'
import { useDelayedAnnouncement } from '@/composables/useDelayedAnnouncement'
import { useKeyboardOpen } from '@/composables/useKeyboardInset'
import { useListTargets, type ListTarget } from '@/composables/useListTargets'
import { useOnlineStatus } from '@/composables/useOnlineStatus'
import type { Recipe } from '@/types/api'

import AddToListFooter from './AddToListFooter.vue'
import ListPickerSheet from './ListPickerSheet.vue'
import ListTargetNotice from './ListTargetNotice.vue'
import NeedSlip from './NeedSlip.vue'

// "Auf die Liste" (#460, board "rezepte-liste2-z-haupt-hell"): what of a
// recipe goes on which list, and what that does there. A sheet on the phone,
// a dialog from 48rem on. It works on the recipe as it was when it opened, so
// it stays as it is when someone changes or deletes the recipe meanwhile; the
// list is always the one of this moment (useAddToList).
const props = defineProps<{
  recipe: Recipe
  /** The servings chosen on the page; the sheet starts from them. */
  servings: number
}>()

const open = defineModel<boolean>('open', { required: true })

const emit = defineEmits<{
  /** The ingredients are on the list; the sheet closes with it. */
  added: [result: AddedResult & { servings: number }]
}>()

// On the phone the button of the page lies where the one of the sheet was: a
// third quick tap would open it again, a fourth add everything once more.
const REOPEN_AFTER_MS = 500

const { t } = useI18n()
const { online } = useOnlineStatus()
const keyboardOpen = useKeyboardOpen()
const { state, targets, preselect, load } = useListTargets()

// `open` as asked for, `shown` as it is: opening too early is refused.
const shown = ref(false)
let closedAt = -Infinity

// The recipe as it was when the sheet opened.
const opened = shallowRef<Recipe | null>(null)
const servings = ref(props.servings)
const editing = ref<string | null>(null)
const picking = ref(false)

// The list never changes on its own, also when it is gone: the recipe might
// end up in the wrong household otherwise. Its name stays to say so.
const listId = ref<string | null>(null)
const target = computed<ListTarget | null>(
  () => targets.value.find(({ list }) => list.id === listId.value) ?? null,
)
const chosenName = ref<string | null>(null)
watch(target, (now) => {
  if (now) chosenName.value = now.list.name
})
const goneText = computed(() =>
  state.value === 'ready' && target.value === null && chosenName.value !== null
    ? t('recipes.addToList.target.gone', { name: chosenName.value })
    : null,
)

const adding = useAddToList(opened, servings, target)
const { rows, listState, chosen, staleCount, busy, failed } = adding

const count = computed(() => rows.value.filter((row) => row.chosen).length)

// Why nothing can be added, for the button; null if it can.
const lockedText = computed(() => {
  if (state.value === 'loading' || listState.value === 'loading') {
    return t('recipes.addToList.submit.loading')
  }
  if (listState.value === 'none') return t('recipes.addToList.submit.noTarget')
  if (listState.value === 'failed') return t('recipes.addToList.submit.unknown')
  return count.value === 0 ? t('recipes.addToList.submit.nothing') : null
})
const label = computed(
  () => lockedText.value ?? t('recipes.addToList.submit.add', { count: count.value }, count.value),
)

// The number on the button for screen readers, after what the user does and
// not when someone else changes the list. sync: start() empties the choices
// before the sheet is shown, and that is nothing the user did.
const { announced, announce, clear: clearAnnouncement } = useDelayedAnnouncement(() => label.value)
watch(
  chosen,
  () => {
    if (shown.value) announce()
  },
  { flush: 'sync' },
)

function start() {
  opened.value = props.recipe
  servings.value = props.servings
  editing.value = null
  adding.reset()
  load()
  shown.value = true
}

function stop() {
  shown.value = false
  closedAt = performance.now()
  picking.value = false
  listId.value = null
  chosenName.value = null
  clearAnnouncement()
}

watch(
  open,
  (isOpen) => {
    if (!isOpen) {
      if (shown.value) stop()
    } else if (performance.now() - closedAt < REOPEN_AFTER_MS) {
      open.value = false
    } else {
      start()
    }
  },
  { immediate: true },
)

// Asked once per opening, as soon as it is known.
watch(
  () => shown.value && state.value === 'ready',
  (ready) => {
    if (ready && listId.value === null) listId.value = preselect()
  },
  { immediate: true },
)

// "Nochmal versuchen" goes away as the lists load again, and the slip if there
// is no list any more: the focus stays in the sheet, on what is there instead.
const content = useTemplateRef<HTMLDivElement>('content')
watch(state, async () => {
  const held = content.value?.closest('dialog')?.contains(document.activeElement)
  await nextTick()
  if (held && document.activeElement === document.body) content.value?.focus()
})

async function add() {
  // The ones that are sent, whatever happens while they are stored.
  const sentServings = servings.value
  const result = await adding.submit()
  if (!result) return null
  emit('added', { ...result, servings: sentServings })
  open.value = false
  return result
}

let storing: Promise<AddedResult | null> | null = null
function submit() {
  // A second tap adds nothing, and must not hide that the first still runs.
  if (!busy.value) storing = add()
}

defineExpose({
  /**
   * What is being stored; null if nothing is. Resolves after `added` was
   * emitted, or with null if it failed, also when the sheet is gone by then.
   */
  storing: () => (busy.value ? storing : null),
})

// Above the keyboard there is only room for the ingredient. Only while an
// amount is open: the search of "Liste wählen" brings up a keyboard too, and
// the focus goes back to the footer from there. So the amount closes first.
const footerHidden = computed(() => keyboardOpen.value && editing.value !== null)
function pickList() {
  editing.value = null
  picking.value = true
}

// Escape (or "back" on Android) first closes only the amount, or everything
// that was chosen would be gone.
function onCancel(event: Event) {
  if (editing.value === null) return
  event.preventDefault()
  editing.value = null
}
</script>

<template>
  <BaseDialog
    class="add-to-list"
    :open="shown"
    :title="t('recipes.addToList.title')"
    :locked="busy"
    autofocus-close
    inner-scroll
    @update:open="open = $event"
    @cancel="onCancel"
  >
    <template v-if="opened" #subtitle>
      <span class="tag">
        <span class="hole" aria-hidden="true" />
        <span class="tag-title" :lang="opened.locale">{{ opened.title }}</span>
      </span>
    </template>

    <template v-if="shown && opened">
      <div
        v-if="state !== 'ready' && state !== 'loading'"
        ref="content"
        class="notice"
        tabindex="-1"
      >
        <ListTargetNotice :state="state" @retry="load" />
      </div>
      <template v-else>
        <!-- inert: what is being stored does not change any more. -->
        <div ref="content" class="body" tabindex="-1" :inert="busy || undefined">
          <!-- Not for a list this device does not know: nothing gets on it. -->
          <BaseOfflineNotice
            v-if="!online && listState !== 'failed'"
            class="offline"
            variant="solid"
            :text="t('recipes.addToList.offline')"
          />
          <NeedSlip
            v-model:servings="servings"
            v-model:editing="editing"
            :recipe="opened"
            :rows="rows"
            :stale-count="staleCount"
            @choose="adding.choose"
            @toggle-all="adding.toggleAll"
            @amount="adding.setAmount"
            @type="adding.typeAmount"
            @reset="adding.resetAmount"
            @recalculate="adding.recalculate"
          />
        </div>
        <AddToListFooter
          v-if="!footerHidden"
          :target="target"
          :loading="state === 'loading'"
          :gone-text="goneText"
          :unknown="listState === 'failed'"
          :failed="failed"
          :label="label"
          :locked="lockedText !== null"
          @change="pickList"
          @retry="adding.loadList"
          @submit="submit"
        />
      </template>
      <p class="announced sr-only" role="status">{{ announced }}</p>
      <!-- There from the start, so that screen readers say its text. -->
      <p class="gone sr-only" role="status">{{ goneText }}</p>
    </template>
  </BaseDialog>
  <ListPickerSheet v-model:open="picking" v-model:list-id="listId" />
</template>

<style scoped>
/* Above the keyboard on iOS (useKeyboardInset): the sheet gets less room. */
.add-to-list[open] {
  padding-bottom: var(--keyboard-inset, 0);
}

/* The page's color, so the paper stands out; almost up to the top. */
.add-to-list :deep(.panel--inner-scroll) {
  max-height: calc(100% - 2.5rem);
  padding-bottom: 0;
  background: var(--color-bg);
}

.add-to-list :deep(.heading) {
  gap: var(--space-1-5);
}

/* The price tag of the recipe view, smaller. */
.tag {
  max-width: 100%;
  display: flex;
  align-items: center;
  gap: 7px;
  padding: 3px 12px 4px 8px;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: 6px 14px 14px 6px;
  background: var(--color-accent-sun);
  color: var(--color-on-accent);
  transform: rotate(-1deg);
}

.hole {
  flex: none;
  width: 9px;
  height: 9px;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-bg);
}

.tag-title {
  min-width: 0;
  font-size: var(--font-size-sm);
  font-weight: var(--font-weight-black);
  line-height: 1.1875rem;
  letter-spacing: -0.01em;
  overflow-wrap: anywhere;
  hyphens: auto;
}

/* The slip scrolls; title and button stay. The margins give the tape and
   the shadow of the paper room. */
.body {
  flex: 0 1 auto;
  min-height: 0;
  overflow-y: auto;
  margin: calc(-1 * var(--space-1-5)) -6px 0;
  padding: var(--space-1) 0 18px;
}

.body:focus,
.notice:focus {
  outline: none;
}

.offline {
  margin: 0 6px 14px;
}

.notice {
  flex: none;
  margin-bottom: calc(var(--space-6) + env(safe-area-inset-bottom));
}

/* Large text or a low window (the phone at 200 %, on its side): the whole
   sheet scrolls and only the button sticks (AddToListFooter). In em, so the
   media query follows the font size the user set. */
@media (max-height: 36em) {
  .body {
    flex: none;
    overflow: visible;
  }
}

/* As on the board: no scrollbar beside the paper on the phone, and the title
   closer to the top, as the sheet is long. */
@media (max-width: 47.99rem) {
  .add-to-list :deep(.panel--inner-scroll) {
    padding-top: 0.625rem;
  }

  .add-to-list :deep(.handle) {
    margin-bottom: -0.375rem;
  }

  .body {
    scrollbar-width: none;
  }
}

@media (min-width: 48rem) {
  .add-to-list[open] {
    padding-bottom: max(var(--space-6), var(--keyboard-inset, 0px));
  }

  .add-to-list :deep(.panel--inner-scroll) {
    max-height: 100%;
  }
}
</style>
