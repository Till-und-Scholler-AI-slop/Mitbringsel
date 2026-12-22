<script setup lang="ts">
import { computed, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseDialog from '@/components/base/BaseDialog.vue'
import BaseOfflineNotice from '@/components/base/BaseOfflineNotice.vue'
import { useAddToList, type AddedResult } from '@/composables/useAddToList'
import { useDelayedAnnouncement } from '@/composables/useDelayedAnnouncement'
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
const { state, targets, preselect, load } = useListTargets()

// `open` as asked for, `shown` as it is: opening too early is refused.
const shown = ref(false)
let closedAt = -Infinity

// The recipe as it was when the sheet opened.
const opened = shallowRef<Recipe | null>(null)
const servings = ref(props.servings)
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

const adding = useAddToList(opened, servings, target)
const { rows, listState, chosen, busy, failed } = adding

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
// not when someone else changes the list.
const { announced, announce, clear: clearAnnouncement } = useDelayedAnnouncement(() => label.value)
watch(chosen, () => {
  if (shown.value) announce()
})

function start() {
  opened.value = props.recipe
  servings.value = props.servings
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

async function submit() {
  const result = await adding.submit()
  if (!result) return
  emit('added', { ...result, servings: servings.value })
  open.value = false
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
  >
    <template v-if="opened" #subtitle>
      <span class="tag">
        <span class="hole" aria-hidden="true" />
        <span class="tag-title" :lang="opened.locale">{{ opened.title }}</span>
      </span>
    </template>

    <template v-if="shown && opened">
      <ListTargetNotice
        v-if="state !== 'ready' && state !== 'loading'"
        class="notice"
        :state="state"
        @retry="load"
      />
      <template v-else>
        <div class="body">
          <!-- Not for a list this device does not know: nothing gets on it. -->
          <BaseOfflineNotice
            v-if="!online && listState !== 'failed'"
            class="offline"
            variant="solid"
            :text="t('recipes.addToList.offline')"
          />
          <NeedSlip
            v-model:servings="servings"
            :recipe="opened"
            :rows="rows"
            @choose="adding.choose"
            @toggle-all="adding.toggleAll"
          />
        </div>
        <AddToListFooter
          :target="target"
          :loading="state === 'loading'"
          :gone-name="chosenName"
          :unknown="listState === 'failed'"
          :failed="failed"
          :label="label"
          :locked="lockedText !== null"
          @change="picking = true"
          @retry="adding.loadList"
          @submit="submit"
        />
      </template>
      <p class="announced sr-only" role="status">{{ announced }}</p>
    </template>
  </BaseDialog>
  <ListPickerSheet v-model:open="picking" v-model:list-id="listId" />
</template>

<style scoped>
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
  .add-to-list :deep(.panel--inner-scroll) {
    max-height: 100%;
  }
}
</style>
