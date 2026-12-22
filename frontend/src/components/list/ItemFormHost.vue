<script setup lang="ts">
import { computed } from 'vue'

import ContextColumn from '@/components/list/ContextColumn.vue'
import ItemFormCard from '@/components/list/ItemFormCard.vue'
import ItemFormDialog from '@/components/list/ItemFormDialog.vue'
import OverviewCard from '@/components/list/OverviewCard.vue'
import { createdOf, updatedOf } from '@/services/personName'
import { useContextOverview } from '@/composables/useContextOverview'
import {
  useItemFormControl,
  type ItemFormCardHandle,
  type OverviewCardHandle,
} from '@/composables/useItemFormControl'
import { isGrouped } from '@/services/groupedLists'
import { useListsStore } from '@/stores/lists'
import type { GroupMember, Item, List } from '@/types/api'

// Shows the item form of the control (useItemFormControl): as a dialog, or on
// a wide screen as a card in the context column, which ListView places as the
// second column of its grid. The card is always there; without a form opened
// it offers an empty one for a new item. Above it sits the overview card
// (activity feed and, with a second active list, the pinned list); one of the
// two cards is collapsed to a bar.
const props = defineProps<{ list: List; members: GroupMember[] }>()
// added: a new item from the form is in the list, with its ID.
const emit = defineEmits<{ added: [itemId: string] }>()

// Destructured, so the template unwraps the refs: only refs at the top level
// of <script setup> lose their .value there.
const {
  columnMode,
  card,
  overviewCard,
  newItemOpen,
  newItemName,
  newItemQuantity,
  newItemUnit,
  newItemKey,
  editing,
  formExpanded,
  close,
  removeEditing,
  moveEditing,
  switchToNew,
  expandForm,
  expandOverview,
} = useItemFormControl()
const { available: overviewAvailable } = useContextOverview()
const lists = useListsStore()

// Where an edited item can move to: the other active lists of the household.
const moveTargets = computed(() =>
  lists.activeLists(props.list.groupId).filter((other) => other.id !== props.list.id),
)

// Read once per list, as nothing in the app switches it yet (#139).
const grouped = computed(() => isGrouped(props.list.id))

// Who added the item; null if unknown (left the household).
function creatorOf(item: Item) {
  return props.members.find((m) => m.userId === item.createdBy)?.displayName ?? null
}

// A function ref, because the card is handed to the control, not kept here.
function setCard(instance: unknown) {
  card.value = (instance as ItemFormCardHandle | null) ?? null
}

function setOverviewCard(instance: unknown) {
  overviewCard.value = (instance as OverviewCardHandle | null) ?? null
}
</script>

<template>
  <template v-if="!columnMode">
    <ItemFormDialog
      :open="newItemOpen"
      :list-id="list.id"
      :group-id="list.groupId"
      :list-name="list.name"
      :grouped="grouped"
      :initial-name="newItemName"
      :initial-quantity="newItemQuantity"
      :initial-unit="newItemUnit"
      @added="emit('added', $event)"
      @update:open="!$event && close()"
    />
    <ItemFormDialog
      v-if="editing"
      :open="true"
      :list-id="list.id"
      :group-id="list.groupId"
      :list-name="list.name"
      :grouped="grouped"
      :item="editing"
      :creator-name="creatorOf(editing)"
      :move-targets="moveTargets"
      @update:open="close()"
      @remove="removeEditing"
      @move="moveEditing"
    />
  </template>
  <ContextColumn v-else>
    <OverviewCard
      v-if="overviewAvailable"
      :ref="setOverviewCard"
      :collapsed="formExpanded"
      @expand="expandOverview"
      @collapse="expandForm"
    />
    <!-- The key starts a new form for another item or after closing; a live
         change of the same item keeps what was typed. -->
    <ItemFormCard
      :ref="setCard"
      :key="editing ? editing.id : `new-${newItemKey}`"
      :list="list"
      :grouped="grouped"
      :item="editing"
      :initial-name="editing ? undefined : newItemName"
      :initial-quantity="editing ? undefined : newItemQuantity"
      :initial-unit="editing ? undefined : newItemUnit"
      :created="editing ? createdOf(editing, members) : undefined"
      :updated="editing ? updatedOf(editing, members) : undefined"
      :focus-on-mount="newItemOpen || editing !== undefined"
      :collapsed="!formExpanded"
      :collapsible="overviewAvailable"
      :move-targets="moveTargets"
      @added="emit('added', $event)"
      @close="close"
      @remove="removeEditing"
      @move="moveEditing"
      @new="switchToNew"
      @expand="expandForm"
      @collapse="expandOverview"
    />
  </ContextColumn>
</template>
