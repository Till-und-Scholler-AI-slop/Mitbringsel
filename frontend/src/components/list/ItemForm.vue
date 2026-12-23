<script setup lang="ts">
import { computed, onMounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import BaseButton from '@/components/base/BaseButton.vue'
import BaseIcon from '@/components/base/BaseIcon.vue'
import BaseInput from '@/components/base/BaseInput.vue'
import BaseTextarea from '@/components/base/BaseTextarea.vue'
import CategoryField from '@/components/list/CategoryField.vue'
import ItemRecipeField from '@/components/list/ItemRecipeField.vue'
import ItemSuggestions from '@/components/list/ItemSuggestions.vue'
import QuantityStepper from '@/components/list/QuantityStepper.vue'
import UnitPicker from '@/components/list/UnitPicker.vue'
import { useItemForm } from '@/composables/useItemForm'
import { useItemSuggestions } from '@/composables/useItemSuggestions'
import type { Item, Unit } from '@/types/api'

// Form fields and actions for adding or editing an item (shared by the modal
// dialog and the card in the context column). Without `item` it adds a new
// one; `initialName` fills the name field, e.g. with what was typed into the
// quick-add bar. With `item` it edits that item; `creatorName` says who
// added it (null if unknown). `open` defaults to true for callers that mount
// and unmount the form via v-if.
// hideMeta: the caller shows where the item goes itself (the card's head).
// stayAfterAdd: after adding, the form empties for the next item instead of
// closing, and the focus goes back to the name. autofocus: focus the name
// when the form appears (a dialog); off for a form that is always there.
// grouped: the list is grouped by category on this device; only then the form
// has the field "Kategorie".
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
    open?: boolean
    hideMeta?: boolean
    stayAfterAdd?: boolean
    autofocus?: boolean
    grouped?: boolean
  }>(),
  { groupId: undefined, open: true, hideMeta: false, stayAfterAdd: false, autofocus: true },
)
// fromKeyboard: Delete was pressed with Enter or Space (see DoneSection).
const emit = defineEmits<{
  // A new item is in the list, with its ID.
  added: [itemId: string]
  close: []
  remove: [fromKeyboard: boolean]
  // Whether the fields differ from what the form opened with.
  dirty: [dirty: boolean]
}>()

const { t } = useI18n()

const {
  name,
  quantity,
  unit,
  note,
  category,
  changedCategory,
  nameAfterSaving,
  resets,
  nameError,
  quantityError,
  noteError,
  submitting,
  dirty,
  submit,
  editChanges,
  clear,
  applySuggestion,
} = useItemForm({
  open: () => props.open,
  listId: () => props.listId,
  // Without the field nobody sees a picked category, so it is not saved either.
  groupId: () => (props.grouped ? props.groupId : undefined),
  initialName: () => props.initialName,
  initialQuantity: () => props.initialQuantity,
  initialUnit: () => props.initialUnit,
  item: () => props.item,
  onAdded: (itemId) => emit('added', itemId),
})

watch(dirty, (now) => emit('dirty', now))

// The suggestions float below the name input in the top layer (dialog,
// bottom sheet and card alike), as wide as the input.
const nameField = ref<HTMLElement | null>(null)
const nameInput = ref<HTMLElement | null>(null)
onMounted(() => {
  nameInput.value = nameField.value?.querySelector('input') ?? null
})

const suggestions = useItemSuggestions({
  groupId: () => props.groupId,
  listId: () => props.listId,
  query: () => name.value,
  enabled: () => !props.item,
  onSelect: applySuggestion,
})

const meta = computed(() => {
  if (!props.item) return t('list.itemForm.newIn', { list: props.listName })
  return props.creatorName
    ? t('list.itemForm.by', { name: props.creatorName, list: props.listName })
    : props.listName
})

// Deleting needs no valid form: it closes, and the list offers undo.
function onRemove(event: MouseEvent) {
  emit('remove', event.detail === 0)
}

const form = ref<HTMLFormElement | null>(null)

/** Moves the focus into the name field, the first input of the form. */
function focusName() {
  form.value?.querySelector('input')?.focus()
}

async function onSubmit() {
  if (!(await submit())) return
  if (props.stayAfterAdd && !props.item) {
    clear()
    focusName()
    return
  }
  emit('close')
}

// editChanges and changedCategory: the card and the dialog send an edit
// together with a move.
defineExpose({ focusName, editChanges, changedCategory })
</script>

<template>
  <form ref="form" class="form" novalidate @submit.prevent="onSubmit">
    <p v-if="!hideMeta" class="meta">{{ meta }}</p>
    <ItemRecipeField v-if="item?.recipeId" :recipe-id="item.recipeId" />
    <div ref="nameField" class="name-field">
      <BaseInput
        v-model="name"
        :label="t('list.itemForm.name')"
        :aside="t('list.itemForm.required')"
        :error="nameError"
        autocomplete="off"
        aria-required="true"
        :autofocus="autofocus"
        v-bind="suggestions.inputAttrs.value"
        @focus="suggestions.onFocus"
        @blur="suggestions.onBlur"
        @input="suggestions.onInput"
        @compositionstart="suggestions.onCompositionStart"
        @compositionend="suggestions.onCompositionEnd"
        @keydown="suggestions.onKeydown"
      />
      <ItemSuggestions
        v-if="suggestions.isOpen.value"
        :suggestions="suggestions.results.value"
        :active-index="suggestions.activeIndex.value"
        :listbox-id="suggestions.listboxId"
        :option-id="suggestions.optionId"
        :anchor="nameInput"
        :show-quantity="quantity.trim() === ''"
        :can-forget="suggestions.canForget"
        :forgetting-ids="suggestions.forgettingIds.value"
        @select="suggestions.select"
        @forget="suggestions.forget"
      />
      <span class="sr-only" aria-live="polite" aria-atomic="true">{{
        suggestions.liveMessage.value
      }}</span>
    </div>
    <!-- The key closes the choices when the form starts afresh. -->
    <CategoryField
      v-if="grouped && groupId"
      :key="resets"
      v-model="category"
      :name="nameAfterSaving"
      :group-id="groupId"
    />
    <QuantityStepper
      v-model="quantity"
      :label="t('list.itemForm.quantity')"
      :error="quantityError"
    />
    <UnitPicker v-model="unit" :label="t('list.itemForm.unit')" />
    <BaseTextarea
      v-model="note"
      :label="t('list.itemForm.note')"
      :aside="t('list.itemForm.optional')"
      :placeholder="t('list.itemForm.notePlaceholder')"
      :error="noteError"
    />
    <slot name="details" />
    <div v-if="item" class="actions">
      <BaseButton variant="danger" class="remove" @click="onRemove">
        <BaseIcon name="trash" :size="18" />
        {{ t('list.itemForm.remove') }}
      </BaseButton>
      <BaseButton type="submit" class="submit" :loading="submitting">
        {{ t('list.itemForm.save') }}
      </BaseButton>
    </div>
    <div v-else class="actions">
      <BaseButton variant="secondary" class="cancel" @click="emit('close')">
        {{ t('list.itemForm.cancel') }}
      </BaseButton>
      <BaseButton type="submit" class="submit" :loading="submitting">
        {{ t('list.itemForm.add') }}
      </BaseButton>
    </div>
  </form>
</template>

<style scoped>
.form {
  display: flex;
  flex-direction: column;
  gap: var(--space-4);
}

/* Where the item goes, as a pill under the title. */
.meta {
  align-self: flex-start;
  margin: calc(-1 * var(--space-2)) 0 0;
  padding: 3px 10px;
  border-radius: var(--radius-full);
  background: var(--color-qty-bg);
  color: var(--color-qty-text);
  font-size: 0.8125rem;
  line-height: 1.125rem;
  font-weight: var(--font-weight-bold);
}

.actions {
  display: flex;
  gap: var(--space-3);
  padding-top: var(--space-1);
}

.cancel {
  flex: 1;
}

.submit {
  flex: 1.5;
}

/* As wide as its word; saving takes the rest, as in the design. Outlined
   only, without the red fill of the base variant. */
.remove {
  flex: none;
  background: transparent;
}

.remove + .submit {
  flex: 1;
}

/* With a large font on the phone one below the other, in full width. The
   window, as the form stands in a dialog and in a card. No flex-wrap: on a
   320px phone "Abbrechen" and "Hinzufügen" would wrap at 100 % already, as
   they are 2px wider than the form there (nobody sees it). */
@media (width < 20rem) {
  .actions {
    display: grid;
  }

  /* Less room at the sides, so "Hinzufügen" fits a 320px phone at 200 %. */
  .actions .cancel,
  .actions .remove,
  .actions .submit {
    padding-inline: var(--space-3);
  }
}

/* The placeholder of the note takes three lines there. */
@media (width < 12rem) {
  .form :deep(textarea) {
    min-height: 5.875rem;
  }
}
</style>
