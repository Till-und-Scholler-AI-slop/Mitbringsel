<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref, useId } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseDialog from '@/components/base/BaseDialog.vue'
import CategoryButton from '@/components/list/CategoryButton.vue'
import { useCategoryChange, type CategoryChange } from '@/composables/useCategoryChange'
import { useItemCategories } from '@/composables/useItemCategories'
import {
  ITEM_CATEGORIES,
  ITEM_CATEGORY_ICONS,
  type ItemCategory,
} from '@/services/itemCategory/categories'
import { suggestionHistoryKey } from '@/services/suggestions'
import { useToastsStore } from '@/stores/toasts'

// Asks for the category of one unknown name after the other (design
// "kat-sonstiges-zuordnen"). Every answer is saved at once, for the household.
// The parent mounts it to open it and unmounts it on `close`.
const props = defineProps<{
  groupId: string
  /** The unknown names on the list, each once; may change while this is open. */
  names: string[]
}>()
const emit = defineEmits<{ close: [] }>()

/** Long enough for the second tap of a double tap, too short to read a name. */
const UNREAD_MS = 350

const { t } = useI18n()
const toasts = useToastsStore()
const { assignCategory } = useCategoryChange()
const { categoryOf } = useItemCategories(() => props.groupId)

const CHOICES = ITEM_CATEGORIES.filter((category) => category !== 'other')

const id = useId()
const nameId = `${id}-name`
const progressId = `${id}-progress`
const nameElement = ref<HTMLElement | null>(null)

// The names as they were when it opened, so nothing moves under the finger.
// The current one stays until it is answered, even if someone else assigns it
// or checks its item off meanwhile.
const queue = [...props.names]
const index = ref(0)
const name = computed(() => queue[index.value] ?? '')

// The second tap of a double tap, also the one on "Zuordnen", would answer for
// a name nobody has read yet, so a new name takes no answer at first. By time
// and not by `event.detail`: touch screens may count every tap as the first,
// and a mouse counts on while someone answers quickly.
let shownAt = 0
const isUnread = () => performance.now() - shownAt < UNREAD_MS
onMounted(() => (shownAt = performance.now()))

const changes: Promise<CategoryChange | null>[] = []

function assign(category: ItemCategory) {
  changes.push(assignCategory(props.groupId, name.value, category))
}

// To the next name that still needs an answer: others may have assigned it,
// checked it off or deleted it since. The focus on the new name lets a screen
// reader say it and, with a large font, scrolls back up to it. It also keeps a
// held Enter from answering again.
async function next() {
  const unknown = new Set(props.names.map(suggestionHistoryKey))
  const following = queue.findIndex(
    (candidate, i) => i > index.value && unknown.has(suggestionHistoryKey(candidate)),
  )
  if (following === -1) {
    emit('close')
    return
  }
  index.value = following
  await nextTick()
  shownAt = performance.now()
  nameElement.value?.focus()
}

function pick(category: ItemCategory) {
  if (isUnread()) return
  assign(category)
  void next()
}

// "Stays" keeps what is there: if someone else has assigned the name
// meanwhile, that stays.
function keep() {
  if (isUnread()) return
  if (categoryOf(name.value).source === 'none') assign('other')
  void next()
}

// One message for all names, however this closes: after the last name, halfway,
// or because the page changes. "Undo" takes back every answer, also "stays in
// other"; each one checks itself whether it still counts.
async function report() {
  const done = (await Promise.all(changes)).filter((change) => change !== null)
  const count = done.filter((change) => change.moved).length
  if (count === 0) return
  toasts.show({
    kind: 'success',
    text: t('list.groups.assign.assigned', { count }),
    detail: t('list.category.changedDetail'),
    actionLabel: t('list.category.undo'),
    onEnd: (reason) => {
      if (reason === 'action') for (const change of done) void change.undo()
    },
  })
}
onBeforeUnmount(() => void report())
</script>

<template>
  <BaseDialog :open="true" :title="t('list.groups.assign.title')" @update:open="emit('close')">
    <div class="content">
      <!-- The key makes a new element for every name: Safari leaves the focus
         on the old one, and focusing it again would say nothing.
         autofocus: the first name is said like the later ones, and an Enter
         still held from "Zuordnen" does not press the ×. -->
      <div :key="index" class="current">
        <h3
          :id="nameId"
          ref="nameElement"
          class="name"
          tabindex="-1"
          autofocus
          :aria-describedby="queue.length > 1 ? progressId : undefined"
        >
          {{ name }}
        </h3>
        <p v-if="queue.length > 1" :id="progressId" class="hint">
          {{ t('list.groups.assign.progress', { place: index + 1, count: queue.length }) }}
        </p>
      </div>
      <div class="choices" role="group" :aria-labelledby="nameId">
        <CategoryButton
          v-for="category in CHOICES"
          :key="category"
          :icon="ITEM_CATEGORY_ICONS[category]"
          :label="t(`itemCategories.${category}`)"
          @click="pick(category)"
        />
        <CategoryButton
          :icon="ITEM_CATEGORY_ICONS.other"
          :label="t('list.groups.assign.stays')"
          wide
          dashed
          @click="keep"
        />
      </div>
      <p class="hint">{{ t('list.groups.assign.scope') }}</p>
    </div>
  </BaseDialog>
</template>

<style scoped>
.content {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

.current {
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
}

.name {
  margin: 0;
  font-size: 1.375rem;
  line-height: 1.75rem;
  font-weight: var(--font-weight-display);
  letter-spacing: -0.02em;
  overflow-wrap: anywhere;
  hyphens: auto;
}

.hint {
  margin: 0;
  color: var(--color-text-muted);
  font-size: var(--font-size-xs);
  line-height: 1.25rem;
  font-weight: var(--font-weight-medium);
  overflow-wrap: break-word;
}

/* As in the item form (CategoryField). */
.choices {
  display: grid;
  grid-template-columns: repeat(auto-fill, minmax(min(9.25rem, 100%), 1fr));
  gap: var(--space-2);
}
</style>
