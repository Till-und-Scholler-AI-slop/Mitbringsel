<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseSticker from '@/components/base/BaseSticker.vue'
import ContextCard from '@/components/list/ContextCard.vue'
import ItemForm from '@/components/list/ItemForm.vue'
import ItemMetaBox from '@/components/list/ItemMetaBox.vue'
import MoveTargetChips from '@/components/list/MoveTargetChips.vue'
import type { Action } from '@/services/personName'
import type { NamedCategory } from '@/composables/useItemForm'
import type { ItemChange } from '@/stores/items'
import type { Item, List, Unit } from '@/types/api'

// The item form as a card of the context column (design
// "markt2-kontext-fhd-neu-hell", "...-details-dunkel"). Without `item` it
// adds new items and stays open after each one; with `item` it edits that
// item, with a box that says who added and last changed it (`created`,
// `updated`; see ItemMetaBox) and a link that switches to a new item
// instead. Not modal: the list stays usable beside it, so the card handles
// Escape itself. focusOnMount: the user just opened it (not on page load).
// collapsed: the card is a bar while the overview card above it is open.
// collapsible: it has a button that collapses it (there is an overview).
// moveTargets: the lists an edited item can move to; a chip validates the
// form and emits `move` with the list and the changed fields, which go to
// the server in one update (ADR 0008).
const props = withDefaults(
  defineProps<{
    list: List
    item?: Item
    initialName?: string
    initialQuantity?: number
    initialUnit?: Unit
    created?: Action
    updated?: Action
    focusOnMount?: boolean
    collapsed?: boolean
    collapsible?: boolean
    moveTargets?: List[]
    /** The list is grouped on this device: the form has the field "Kategorie". */
    grouped?: boolean
  }>(),
  { moveTargets: () => [] },
)
// fromKeyboard: Delete was pressed with Enter or Space (see DoneSection).
const emit = defineEmits<{
  added: [itemId: string]
  close: []
  remove: [fromKeyboard: boolean]
  move: [target: List, change: ItemChange, category?: NamedCategory]
  new: []
  expand: []
  collapse: []
}>()

const { t } = useI18n()
const form = ref<InstanceType<typeof ItemForm> | null>(null)

const title = computed(() => props.item?.name ?? t('list.itemForm.newTitle'))
// Where the item goes.
const tag = computed(() =>
  t(props.item ? 'list.itemForm.in' : 'list.itemForm.newIn', { list: props.list.name }),
)

const editing = computed(() => props.item !== undefined)
const barTitle = computed(() =>
  props.item
    ? t('list.context.form.barTitleEdit', { name: props.item.name })
    : t('list.itemForm.newTitle'),
)
// Whether the edited fields differ from the item (reported by the form).
const dirty = ref(false)
const barSummary = computed(() => {
  if (!props.item) return t('list.context.form.barSummaryNew', { list: props.list.name })
  return t(dirty.value ? 'list.context.form.barSummaryEditDirty' : 'list.itemForm.in', {
    list: props.list.name,
  })
})

function focusName() {
  form.value?.focusName()
}

// An invalid form does not move: its errors show, as when saving.
function onMove(listId: string) {
  const target = props.moveTargets.find((candidate) => candidate.id === listId)
  const change = form.value?.editChanges()
  if (target && change) emit('move', target, change, form.value?.changedCategory)
}

onMounted(() => {
  if (props.focusOnMount) focusName()
})
defineExpose({ focusName })
</script>

<template>
  <ContextCard
    :label="t(editing ? 'list.context.form.labelEdit' : 'list.context.form.labelNew')"
    :collapsed="collapsed"
    :collapsible="collapsible"
    :collapse-label="
      t(editing ? 'list.context.form.collapseEdit' : 'list.context.form.collapseNew')
    "
    :bar-title="barTitle"
    :bar-summary="barSummary"
    bar-chevron="up"
    @keydown.esc="emit('close')"
    @expand="emit('expand')"
    @collapse="emit('collapse')"
  >
    <template #bar-icon>
      <span class="bar-icon" aria-hidden="true">
        <BaseIcon :name="editing ? 'pencil' : 'plus'" :size="22" :stroke-width="2.75" />
      </span>
    </template>
    <template #head>
      <h2 class="title">{{ title }}</h2>
      <span class="tag">
        <BaseSticker :icon="list.icon" :size="22" />
        {{ tag }}
      </span>
    </template>
    <ItemForm
      ref="form"
      :list-id="list.id"
      :group-id="list.groupId"
      :list-name="list.name"
      :initial-name="initialName"
      :initial-quantity="initialQuantity"
      :initial-unit="initialUnit"
      :item="item"
      :grouped="grouped"
      hide-meta
      stay-after-add
      :autofocus="false"
      @added="emit('added', $event)"
      @close="emit('close')"
      @remove="emit('remove', $event)"
      @dirty="dirty = $event"
    >
      <template v-if="item && (created || moveTargets.length > 0)" #details>
        <div class="details">
          <ItemMetaBox v-if="created" :created="created" :updated="updated" />
          <MoveTargetChips v-if="moveTargets.length > 0" :lists="moveTargets" @move="onMove" />
        </div>
      </template>
    </ItemForm>
    <!-- Below the buttons of the form, so it is a link and not a third one. -->
    <BaseButton v-if="item" variant="ghost" class="to-new" @click="emit('new')">
      {{ t('list.context.form.switchToNew') }}
    </BaseButton>
  </ContextCard>
</template>

<style scoped>
.title {
  max-width: 100%;
  margin: 0;
  font-size: 1.6875rem;
  line-height: 2rem;
  font-weight: var(--font-weight-display);
  letter-spacing: -0.025em;
  overflow-wrap: break-word;
}

.details {
  display: flex;
  flex-direction: column;
  gap: 0.875rem;
}

.to-new {
  display: flex;
  margin: var(--space-1) auto 0;
}

.bar-icon {
  flex: none;
  display: grid;
  place-items: center;
  width: 2.75rem;
  height: 2.75rem;
  border: var(--border-width-sm) solid var(--color-on-accent);
  border-radius: var(--radius-full);
  background: var(--color-primary);
  color: var(--color-on-accent);
}

.tag {
  display: flex;
  align-items: center;
  gap: var(--space-1-5);
  padding: 3px var(--space-3) 3px var(--space-1);
  border-radius: var(--radius-full);
  background: var(--color-qty-bg);
  color: var(--color-qty-text);
  font-size: var(--font-size-xs);
  line-height: 1.25rem;
  font-weight: var(--font-weight-heavy);
}
</style>
