<script setup lang="ts">
import { type ComponentPublicInstance, computed, nextTick, ref, shallowRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseEmptyState from '@/components/base/BaseEmptyState.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseLoadError from '@/components/base/BaseLoadError.vue'
import BaseLoadingState from '@/components/base/BaseLoadingState.vue'
import AssignCategoriesDialog from '@/components/list/AssignCategoriesDialog.vue'
import DoneSection from '@/components/list/DoneSection.vue'
import GroupSwitch from '@/components/list/GroupSwitch.vue'
import ItemGroup from '@/components/list/ItemGroup.vue'
import ItemRow from '@/components/list/ItemRow.vue'
import QuickAddBar from '@/components/list/QuickAddBar.vue'
import { useAddedItem } from '@/composables/useAddedItem'
import { visibleArea } from '@/composables/useAnchoredPopover'
import { useCategoryChange } from '@/composables/useCategoryChange'
import { useErrorMessage } from '@/composables/useErrorMessage'
import { useItemCategories } from '@/composables/useItemCategories'
import { useItemFormControl } from '@/composables/useItemFormControl'
import { useOpenCounts } from '@/composables/useOpenCounts'
import { useRecipeOrigins } from '@/composables/useRecipeOrigins'
import { useRemoveItems } from '@/composables/useRemoveItems'
import { useSortDrag } from '@/composables/useSortDrag'
import { type SortEdge, useSortKeyboard } from '@/composables/useSortKeyboard'
import { isItemCategory, ITEM_CATEGORIES } from '@/services/itemCategory/categories'
import { groupItems, unknownNames } from '@/services/itemCategory/grouping'
import { listRest, rowControlNow } from '@/services/rowControl'
import { moveInGroup, type Neighbours, neighboursInNewGroup } from '@/services/sortDrag'
import { type ItemMove, useItemsStore } from '@/stores/items'
import { useRecentChangesStore } from '@/stores/recentChanges'
import type { GroupMember, Item, List, Unit } from '@/types/api'

// The items of the open list: quick-add bar, open and done items. The item
// form itself is ItemFormHost; this component only opens it through the
// control (useItemFormControl). Switching lists keeps typed quick-add text
// and the folded state.
const props = defineProps<{ list: List; members: GroupMember[] }>()
// The view holds it, as the item form depends on it too (useGroupedList).
const grouped = defineModel<boolean>('grouped', { required: true })

const { t } = useI18n()
const items = useItemsStore()
const recentChanges = useRecentChangesStore()
const { removeChecked } = useRemoveItems()
const { columnMode, editingId, formExpanded, startEdit, openNew } = useItemFormControl()

const itemsError = useErrorMessage(() => items.errorCodeOf(props.list.id))

const open = computed(() => items.openItems(props.list.id))
const done = computed(() => items.checkedItems(props.list.id))
const status = computed(() => items.statusOf(props.list.id))
const hasItems = computed(() => items.itemsOf(props.list.id).length > 0)
// Without a count the list is not known, or it was stored as empty and is still
// loading (useOpenCounts). Of a list the store does not know, it may still have
// some items: own new ones or those an event brought. They show below the
// spinner or the error, so nobody takes them for the whole list (#509).
const { openInList } = useOpenCounts()
const incomplete = computed(() => openInList(props.list.id) === null)
const itemsLoading = computed(() => incomplete.value && status.value !== 'error')
const itemsFailed = computed(() => incomplete.value && status.value === 'error')
const isEmpty = computed(() => !incomplete.value && !hasItems.value)

// Who added an open item, who checked a done one; null if unknown.
function personOf(item: Item) {
  const id = item.checked ? item.checkedBy : item.createdBy
  const member = props.members.find((m) => m.userId === id)
  return member ? { name: member.displayName, avatarUrl: member.avatarUrl } : null
}

// Who else just changed an item; the name is null for a member we do not
// know yet (joined after the household was loaded).
function recentOf(item: Item) {
  const id = recentChanges.changedBy(item.id)
  if (!id) return null
  return { name: props.members.find((m) => m.userId === id)?.displayName ?? null }
}

// The recipe an open item comes from; done ones do not say it.
const { originOf } = useRecipeOrigins(() => open.value)

function toggle(item: Item) {
  void items.setChecked(item.id, !item.checked)
}

// The grouped view (ADR 0020). null: the list is flat, and nothing asks for a
// category.
const { categoryOf } = useItemCategories(() => props.list.groupId)
const groups = computed(() =>
  grouped.value ? groupItems(open.value, (name) => categoryOf(name).category) : null,
)
const groupByItem = computed(
  () => new Map(groups.value?.flatMap((group) => group.items.map((i) => [i.id, group] as const))),
)

// "Zuordnen" at "other" goes through the names nobody knows (AssignCategoriesDialog).
const unknown = computed(() => {
  const other = groups.value?.find((group) => group.category === 'other')
  return other ? unknownNames(other.items, (name) => categoryOf(name).source === 'none') : []
})
const assigning = ref(false)
watch(
  () => props.list.id,
  () => (assigning.value = false),
)

// Where the focus goes when "Zuordnen" is done or gone: to the button while
// some name is unknown, else to the last heading. That is "other", or the group
// before it once "other" is empty; without headings the sentence.
const root = ref<HTMLElement | null>(null)
function focusGroupHead() {
  const heads = root.value?.querySelectorAll<HTMLElement>('[data-group-head]') ?? []
  const target =
    root.value?.querySelector<HTMLElement>('[data-group-assign]') ?? heads[heads.length - 1]
  target?.focus({ preventScroll: true })
}

async function stopAssigning() {
  assigning.value = false
  await nextTick()
  focusGroupHead()
}

// A row that changes its group (renamed, or its name assigned here or by
// someone else) is built anew in the other <ul>, and the browser drops the
// focus of the old one: give it to the same button of the new row. The page
// does not scroll after it. The watcher runs before the rows change. The head of
// a group can vanish the same way, e.g. when someone else assigns the last name.
watch(groups, async () => {
  const focused = document.activeElement
  await nextTick()
  if (document.activeElement !== document.body || !(focused instanceof HTMLElement)) return
  if (focused.isConnected) return
  if (focused.matches('[data-group-head], [data-group-assign]')) focusGroupHead()
  else rowControlNow(focused)?.focus({ preventScroll: true })
})

// The switch "Nach Kategorien" goes with the last open item, e.g. when someone
// else checks it off. The focus it had goes to what comes next in the list.
watch(
  () => open.value.length > 0,
  async () => {
    const hadFocus = document.activeElement?.closest('[data-group-switch]')
    await nextTick()
    if (!hadFocus || document.activeElement !== document.body) return
    listRest()?.focus({ preventScroll: true })
  },
)

// Sorting the open items with the keyboard and by dragging (issue #140); the
// store finds the keys, this component only names the place. In the grouped
// view the keys only move an item within its group.
const openList = ref<HTMLElement | null>(null)
const groupList = ref<HTMLElement | null>(null)
// Shallow: Vue takes each row out one by one when the groups go, and searching
// a deeply reactive array for it takes seconds in a long list.
const groupedRows = shallowRef<InstanceType<typeof ItemRow>[]>([])
const sortArea = () => openList.value ?? groupList.value
const openIds = () => open.value.map((i) => i.id)
const groupOf = (itemId: string) =>
  groups.value ? (groupByItem.value.get(itemId)?.items.map((i) => i.id) ?? []) : openIds()
const addBar = ref<ComponentPublicInstance | null>(null)
const announcement = ref('')

async function announce(itemId: string, place: number, count: number, edge: SortEdge) {
  const name = open.value.find((i) => i.id === itemId)?.name ?? ''
  const key = edge === 'top' ? 'atTop' : edge === 'bottom' ? 'atBottom' : 'place'
  // Without a heading there is no group to name.
  const category = !headings.value ? undefined : groupByItem.value.get(itemId)?.category
  const text = category
    ? t(`list.sort.inGroup.${key}`, { name, place, count, group: t(`itemCategories.${category}`) })
    : t(`list.sort.${key}`, { name, place, count })
  // A screen reader only speaks a change: the same text again (a second key
  // at the edge) needs the region empty in between.
  if (text === announcement.value) {
    announcement.value = ''
    await nextTick()
  }
  announcement.value = text
}

const { onKeydown } = useSortKeyboard({
  list: sortArea,
  openIds,
  groupOf,
  onMove: (itemId, toIndex) => void items.reorder(props.list.id, itemId, toIndex),
  onAnnounce: (itemId, place, count, edge) => void announce(itemId, place, count, edge),
})

// Down to where rows are in sight; while a row is dragged, auto-scrolling
// starts there. On the phone the quick-add bar sticks to the bottom of the
// screen (or sits at the end of a short list), below the items: the zone ends
// above it. On larger screens it is above the list, so the screen edge counts.
// Telling the two apart by the position of the bar (not by a media query) also
// covers the bar lifted above the keyboard.
function bottomEdge(): number {
  const viewport = window.visualViewport?.height ?? window.innerHeight
  const bar = (addBar.value?.$el as HTMLElement | undefined)?.getBoundingClientRect()
  const list = sortArea()?.getBoundingClientRect()
  if (!bar || !list || bar.top <= list.top) return viewport
  return Math.min(bar.top, viewport)
}

// The same at the top: below the status bar, which the app draws under in the
// iOS PWA (viewport-fit=cover, base.css).
function topEdge(): number {
  const inset = getComputedStyle(document.documentElement).getPropertyValue('--safe-area-top')
  return Number.parseFloat(inset) || 0
}

// Dropped in another group: its name goes to that category for the whole
// household, and then the item to its place there. Both show at once, and
// "Undo" takes both back.
const { changeCategory } = useCategoryChange()
function dropInGroup(itemId: string, category: string, neighbours: Neighbours) {
  const item = open.value.find((i) => i.id === itemId)
  if (!item || !isItemCategory(category)) return
  const idsIn = () =>
    groups.value?.find((group) => group.category === category)?.items.map((i) => i.id) ?? []
  const before = idsIn()
  let move: Promise<ItemMove | null> | undefined
  void changeCategory(props.list.groupId, item.name, category, {
    place: async () => (await move)?.undo(),
  })
  const after = idsIn()
  if (!after.includes(itemId)) return
  const { beforeId, afterId } = neighboursInNewGroup(before, after, itemId, neighbours)
  // Null if it stands there already, or if the group has no rows left.
  const to = moveInGroup(openIds(), after, itemId, beforeId, afterId)
  if (to) move = items.reorder(props.list.id, itemId, to.toIndex)
  void announce(itemId, (to?.place ?? after.indexOf(itemId)) + 1, after.length, null)
}

const {
  displayedIds,
  heldGroups,
  liftOf,
  styleOf,
  headingStyleOf,
  slot,
  target: dropTarget,
  liftedId,
} = useSortDrag({
  list: sortArea,
  openIds,
  groupOf,
  topEdge,
  bottomEdge,
  onDrop: (itemId, toIndex) => void items.reorder(props.list.id, itemId, toIndex),
  onDropInGroup: dropInGroup,
  onAnnounce: (itemId, place, count) => void announce(itemId, place, count, null),
})

// Where a new item went, in the grouped view.
const { itemAdded, dismiss, shownId } = useAddedItem({
  groups: () => groups.value,
  rowOf(itemId) {
    const row = groupedRows.value.find((r) => r.$props.item.id === itemId)
    return row && { element: row.$el as HTMLElement, focus: row.focus }
  },
  area() {
    const { top, bottom } = visibleArea()
    return { top: Math.max(top, topEdge()), bottom: Math.min(bottom, bottomEdge()) }
  },
})
defineExpose({
  /** An item was added in the item form: a dialog, or the card in the column. */
  addedInForm: (itemId: string) => void itemAdded(itemId, { afterDialog: !columnMode.value }),
})

// The form may be a modal dialog, and "Zuordnen" always is one: the message
// would move into it, but "Zeigen" cannot focus a row behind it. So opening
// either closes the message, also one that still waits for the last dialog to
// be gone.
function openNewForm(name: string, quantity?: number, unit?: Unit) {
  dismiss()
  openNew(name, quantity, unit)
}
function openEditForm(item: Item) {
  dismiss()
  startEdit(item)
}
function startAssigning() {
  dismiss()
  assigning.value = true
}

// "Zeigen" and the item form move the focus here while the key may still be
// down: a held Enter would go on pressing there, check the item off or open the
// form again.
function onHeldEnter(event: KeyboardEvent) {
  if (event.repeat) event.preventDefault()
}

// While a row is dragged, the rows keep the order of the lift; the drop
// changes it in the store.
function displayed(rows: Item[], group?: string): Item[] {
  const byId = new Map(rows.map((i) => [i.id, i]))
  const ids = rows.map((i) => i.id)
  return displayedIds(ids, group).flatMap((id) => byId.get(id) ?? [])
}
const displayedOpen = computed(() => displayed(open.value))
// A group that someone else empties meanwhile stays until the drop, too: the row
// may just be over it.
const displayedGroups = computed(() => {
  const now = groups.value
  if (!now) return undefined
  const byCategory = new Map(now.map((group) => [group.category, group.items]))
  return ITEM_CATEGORIES.filter(
    (category) => byCategory.has(category) || heldGroups.value.includes(category),
  ).map((category) => ({
    category,
    items: displayed(byCategory.get(category) ?? [], category),
  }))
})
// Headings tell nothing if every item is in "other"; a sentence says why.
const headings = computed(() => displayedGroups.value?.some((g) => g.category !== 'other'))
/** The other category the dragged row would land in. */
const goal = computed(() => {
  const category = dropTarget.value?.group
  return category !== undefined && isItemCategory(category) ? category : null
})
/** The category that shows the gap for the dragged row. */
const slotCategory = computed(
  () => goal.value ?? (liftedId.value ? groupByItem.value.get(liftedId.value)?.category : null),
)
</script>

<template>
  <div ref="root" class="list-items">
    <!-- First in the DOM and on the desktop, so it comes first for the
       keyboard; on the phone CSS moves it to the bottom of the screen.
       input: with the next item being typed, the message about the last one
       would lie over the suggestions. -->
    <QuickAddBar
      ref="addBar"
      class="add-bar"
      :list-id="list.id"
      :group-id="list.groupId"
      :opens-dialog="!columnMode"
      :pressed="columnMode ? formExpanded && editingId === null : undefined"
      @details="openNewForm"
      @added="itemAdded"
      @input="dismiss"
    />

    <p v-if="list.archivedAt" class="archived">
      <BaseIcon name="archive" :size="18" /> {{ t('list.archivedBadge') }}
    </p>

    <BaseLoadingState v-if="itemsLoading" :text="t('list.items.loading')" />

    <BaseLoadError
      v-else-if="itemsFailed"
      :title="t('list.items.loadFailed')"
      :message="itemsError"
      @retry="items.load(list.id)"
    />

    <BaseEmptyState
      v-else-if="isEmpty"
      data-list-rest
      tabindex="-1"
      :title="t('list.empty.title')"
      :description="t('list.empty.description')"
    >
      <template #icon><BaseIcon name="cart" :size="24" /></template>
    </BaseEmptyState>

    <template v-if="hasItems">
      <!-- Without open items there is nothing to group. -->
      <GroupSwitch v-if="open.length > 0" :key="list.id" v-model="grouped" data-group-switch />

      <div
        v-if="displayedGroups && displayedGroups.length > 0"
        ref="groupList"
        class="groups"
        @keydown="onKeydown"
        @keydown.enter="onHeldEnter"
      >
        <!-- Around the other group the dragged row would land in; first in the
           DOM, so everything else paints above it. -->
        <div
          v-if="dropTarget"
          class="sort-target"
          aria-hidden="true"
          :style="{ '--top': `${dropTarget.top}px`, '--height': `${dropTarget.height}px` }"
        />
        <ItemGroup
          v-for="group in displayedGroups"
          :key="group.category"
          :category="group.category"
          :heading="headings ?? false"
          :assignable="group.category === 'other' && unknown.length > 0"
          :head-style="headingStyleOf(group.category)"
          :target="goal === group.category"
          @assign="startAssigning"
        >
          <!-- As in the flat list below; placed relative to .groups. -->
          <li
            v-if="slot && slotCategory === group.category"
            class="sort-slot"
            aria-hidden="true"
            :style="{ top: `${slot.top}px`, height: `${slot.height}px` }"
          />
          <ItemRow
            v-for="item in group.items"
            :key="item.id"
            ref="groupedRows"
            :item="item"
            :person="personOf(item)"
            :origin="originOf(item)"
            :recent="recentOf(item)"
            :editing="columnMode && editingId === item.id"
            :pending="items.isPending(item.id)"
            :opens-dialog="!columnMode"
            :selectable="columnMode"
            :shown="shownId === item.id"
            sortable
            :lift="liftOf(item.id)"
            :goal="liftedId === item.id ? goal : null"
            :style="styleOf(item.id)"
            @toggle="toggle(item)"
            @edit="openEditForm(item)"
          />
        </ItemGroup>
      </div>

      <ul
        v-else-if="open.length > 0"
        ref="openList"
        class="open"
        @keydown="onKeydown"
        @keydown.enter="onHeldEnter"
      >
        <!-- Where the dragged row lands; first in the DOM, so the rows sliding
           over it paint above it. It only shows once the row moves, after
           the hint is gone, so the hint's :first-child rule in ItemRow still
           finds the first row. -->
        <li
          v-if="slot"
          class="sort-slot"
          aria-hidden="true"
          :style="{ top: `${slot.top}px`, height: `${slot.height}px` }"
        />
        <ItemRow
          v-for="item in displayedOpen"
          :key="item.id"
          :item="item"
          :person="personOf(item)"
          :origin="originOf(item)"
          :recent="recentOf(item)"
          :editing="columnMode && editingId === item.id"
          :pending="items.isPending(item.id)"
          :opens-dialog="!columnMode"
          :selectable="columnMode"
          sortable
          :lift="liftOf(item.id)"
          :style="styleOf(item.id)"
          @toggle="toggle(item)"
          @edit="openEditForm(item)"
        />
      </ul>

      <DoneSection
        v-if="done.length > 0"
        :items="done"
        :person-of="personOf"
        :heading="grouped"
        @toggle="toggle"
        @remove="removeChecked(list.id, $event)"
        @keydown.enter="onHeldEnter"
      />
    </template>

    <AssignCategoriesDialog
      v-if="assigning"
      :group-id="list.groupId"
      :names="unknown"
      @close="stopAssigning"
    />

    <!-- Always in the DOM: a live region has to exist before its text
       changes, or screen readers miss it. -->
    <p class="sr-only" aria-live="polite">{{ announcement }}</p>
  </div>
</template>

<style scoped>
.list-items {
  flex: 1;
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

/* Phone: at the bottom of the screen, near the thumb, over the items that
   scroll past below it; at the end of a short list it sits at the bottom
   anyway (margin-top: auto). With the keyboard open it sits right above it
   (--keyboard-inset, useKeyboardInset); the keyboard covers the home
   indicator then, so its safe area drops out. */
.add-bar {
  order: 1;
  position: sticky;
  bottom: max(0px, var(--keyboard-inset, 0px) - env(safe-area-inset-bottom));
  z-index: 1;
  margin: auto calc(-1 * var(--space-3)) 0;
  padding: 10px var(--space-3) calc(var(--space-5) + env(safe-area-inset-bottom));
  background: var(--color-bg);
}

.open {
  /* The rows are measured relative to it while one is dragged. */
  position: relative;
  display: flex;
  flex-direction: column;
  gap: var(--space-1-5);
  margin: 0;
  padding: 0;
  list-style: none;
}

.groups {
  /* As .open: the rows of all groups are measured relative to it, so nothing
     in between is positioned (ItemGroup). */
  position: relative;
  display: flex;
  flex-direction: column;
  gap: 1.125rem;
}

/* The dashed gap where the dragged row lands (design "sortieren-ziehen"). */
.sort-slot {
  position: absolute;
  left: 0;
  right: 0;
  border: 2.5px dashed var(--color-text-muted);
  border-radius: var(--radius-md);
  background: var(--color-sort-slot-bg);
  pointer-events: none;
}

/* The group a row of another one would land in (design "kat-ziehen-andere"). */
.sort-target {
  position: absolute;
  top: calc(var(--top) - var(--space-2));
  left: calc(-1 * var(--space-1-5));
  right: calc(-1 * var(--space-1-5));
  height: calc(var(--height) + var(--space-2) + var(--space-1-5));
  border: 2.5px solid var(--color-border);
  border-radius: var(--radius-lg);
  background: var(--color-sort-slot-bg);
  pointer-events: none;
}

.archived {
  align-self: flex-start;
  display: inline-flex;
  align-items: center;
  gap: var(--space-2);
  margin: 0;
  padding: var(--space-1) var(--space-3);
  border: var(--border-width-sm) dashed var(--color-border);
  border-radius: var(--radius-full);
  font-size: var(--font-size-xs);
  font-weight: var(--font-weight-heavy);
}

/* Large screens: the gap between quick-add, list and done section, as between
   the chips above (80rem: CONTEXT_COLUMN_QUERY). */
@media (min-width: 80rem) {
  .list-items {
    gap: 1.375rem;
  }
}

@media (min-width: 48rem) {
  /* Above the list, where the design puts it. */
  .add-bar {
    order: 0;
    position: static;
    margin: 0;
    padding: 0;
    background: transparent;
  }
}
</style>
