<script setup lang="ts">
import { ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseDialog from '@/components/base/BaseDialog.vue'
import ItemForm from '@/components/list/ItemForm.vue'
import MoveTargetChips from '@/components/list/MoveTargetChips.vue'
import type { NamedCategory } from '@/composables/useItemForm'
import type { ItemChange } from '@/stores/items'
import type { Item, List, Unit } from '@/types/api'

// An item with all its details (design "markt2-sheet", as a bottom sheet on
// the phone, centered dialog from 48rem). Without `item` it adds a new one;
// `initialName` (and optional `initialQuantity`/`initialUnit`) fills the
// fields, e.g. with what was typed into the quick-add bar. With `item` it
// edits that item; `creatorName` says who added it (null if unknown), and
// `moveTargets` lists the other active lists it can move to together with any
// edited fields.
const props = withDefaults(
  defineProps<{
    listId: string
    groupId?: string
    listName: string
    initialName?: string
    initialQuantity?: number
    initialUnit?: Unit
    item?: Item
    creatorName?: string | null
    moveTargets?: List[]
    /** The list is grouped on this device: the form has the field "Kategorie". */
    grouped?: boolean
  }>(),
  { groupId: undefined, moveTargets: () => [] },
)
// fromKeyboard: Delete was pressed with Enter or Space (see DoneSection).
const emit = defineEmits<{
  added: [itemId: string]
  remove: [fromKeyboard: boolean]
  move: [target: List, change: ItemChange, category?: NamedCategory]
}>()
const open = defineModel<boolean>('open', { required: true })

const { t } = useI18n()
const form = ref<InstanceType<typeof ItemForm> | null>(null)

// An invalid form does not move: its errors show, as when saving.
function onMove(listId: string) {
  const target = props.moveTargets.find((candidate) => candidate.id === listId)
  const change = form.value?.editChanges()
  if (target && change) emit('move', target, change, form.value?.changedCategory)
}
</script>

<template>
  <BaseDialog
    v-model:open="open"
    :title="item ? t('list.itemForm.editTitle') : t('list.itemForm.newTitle')"
  >
    <ItemForm
      ref="form"
      :open="open"
      :list-id="listId"
      :group-id="groupId"
      :list-name="listName"
      :initial-name="initialName"
      :initial-quantity="initialQuantity"
      :initial-unit="initialUnit"
      :item="item"
      :grouped="grouped"
      :creator-name="creatorName"
      @added="emit('added', $event)"
      @close="open = false"
      @remove="emit('remove', $event)"
    >
      <template v-if="item && moveTargets.length > 0" #details>
        <MoveTargetChips :lists="moveTargets" @move="onMove" />
      </template>
    </ItemForm>
  </BaseDialog>
</template>
