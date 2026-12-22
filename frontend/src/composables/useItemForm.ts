import { computed, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { useErrorText } from '@/composables/useErrorMessage'
import {
  isItemNoteTooLong,
  parseQuantity,
  QUANTITY_DECIMALS,
  validateItemName,
} from '@/services/itemForm'
import { useItemsStore, type ItemChange } from '@/stores/items'
import type { Item, Unit } from '@/types/api'

// A new item starts with this unit picked, as in the design; so does an
// item without a unit, in case the user adds a quantity.
const DEFAULT_UNIT: Unit = 'piece'

// The API code's text names the limit; the client checks the same limits.
const LIMIT_ERRORS = {
  name: 'ITEM_NAME_INVALID',
  quantity: 'ITEM_QUANTITY_INVALID',
  note: 'ITEM_NOTE_INVALID',
} as const

type Fields = { name: string; quantity: string; unit: Unit | null; note: string }

export interface UseItemFormOptions {
  /** Whether the form is visible; opening resets the fields. */
  open: () => boolean
  listId: () => string
  initialName?: () => string | undefined
  initialQuantity?: () => number | undefined
  initialUnit?: () => Unit | undefined
  item?: () => Item | undefined
  /** Called with the ID of a new item once it is in the list. */
  onAdded?: (itemId: string) => void
}

/**
 * State, validation, per-field LWW diff, and submission for creating or
 * editing a shopping list item. Every opening starts afresh from the current
 * item or initialName; later updates to the item by other members do not
 * overwrite unsaved input.
 */
export function useItemForm(options: UseItemFormOptions) {
  const { t, n } = useI18n()
  const errorText = useErrorText()
  const items = useItemsStore()

  const name = ref('')
  const quantity = ref('')
  const unit = ref<Unit | null>(DEFAULT_UNIT)
  const note = ref('')
  // An empty name is only an error once the user tried to save.
  const tried = ref(false)
  const submitting = ref(false)

  // The fields as they were filled at the opening. Saving an edit sends only
  // what the user changed from them: a field another member changes meanwhile
  // keeps their value (last writer wins per field, docs/adr/0004).
  let opened: Fields = { name: '', quantity: '', unit: DEFAULT_UNIT, note: '' }

  function formatQuantityInput(value: number): string {
    return n(value, { maximumFractionDigits: QUANTITY_DECIMALS, useGrouping: false })
  }

  function fieldsOf(item: Item | undefined): Fields {
    if (!item) {
      const initialQuantity = options.initialQuantity?.()
      return {
        name: options.initialName?.() ?? '',
        quantity: initialQuantity === undefined ? '' : formatQuantityInput(initialQuantity),
        unit: options.initialUnit?.() ?? (initialQuantity === undefined ? DEFAULT_UNIT : null),
        note: '',
      }
    }
    return {
      name: item.name,
      quantity: item.quantity === null ? '' : formatQuantityInput(item.quantity),
      unit: item.unit ?? DEFAULT_UNIT,
      note: item.note ?? '',
    }
  }

  function fill(fields: Fields) {
    opened = fields
    name.value = fields.name
    quantity.value = fields.quantity
    unit.value = fields.unit
    note.value = fields.note
    tried.value = false
  }

  // Every opening starts afresh. immediate: the parent may render it open.
  // Later changes of the item by others do not overwrite what is typed.
  watch(
    options.open,
    (isOpen) => {
      if (isOpen) fill(fieldsOf(options.item?.()))
    },
    { immediate: true },
  )

  /** Empties the form for the next new item (the form stays open after adding). */
  function clear() {
    fill({ name: '', quantity: '', unit: DEFAULT_UNIT, note: '' })
  }

  /** Fills name and (when quantity is still empty) quantity/unit from a remembered suggestion. */
  function applySuggestion(suggestion: {
    name: string
    quantity: number | null
    unit: Unit | null
  }) {
    name.value = suggestion.name
    if (quantity.value.trim() === '' && suggestion.quantity !== null) {
      quantity.value = formatQuantityInput(suggestion.quantity)
      unit.value = suggestion.unit
    }
  }

  const nameProblem = computed(() => validateItemName(name.value))
  const parsedQuantity = computed(() => parseQuantity(quantity.value))
  const noteTooLong = computed(() => isItemNoteTooLong(note.value))

  // "Too long" and a number that does not parse show while typing.
  const nameError = computed(() => {
    if (nameProblem.value === 'tooLong') return errorText(LIMIT_ERRORS.name)
    if (nameProblem.value === 'empty' && tried.value) return t('list.itemForm.nameEmpty')
    return null
  })
  const quantityError = computed(() => {
    const parsed = parsedQuantity.value
    if (!parsed.ok) {
      return parsed.problem === 'invalid'
        ? t('list.itemForm.quantityInvalid')
        : errorText(LIMIT_ERRORS.quantity)
    }
    return null
  })
  const noteError = computed(() => (noteTooLong.value ? errorText(LIMIT_ERRORS.note) : null))

  // Whether the fields differ from the opening: an edit with something to
  // save (a new item counts once something is typed).
  const dirty = computed(
    () =>
      name.value.trim() !== opened.name ||
      quantity.value.trim() !== opened.quantity ||
      unit.value !== opened.unit ||
      note.value.trim() !== opened.note,
  )

  const invalid = computed(
    () => nameProblem.value !== null || !parsedQuantity.value.ok || noteTooLong.value,
  )

  // What changed since the opening. The unit goes with a changed quantity
  // too: a unit without a quantity says nothing (useQuantityText shows none),
  // so clearing the quantity clears the unit as well.
  function changes(quantityValue: number | null): ItemChange {
    const change: ItemChange = {}
    const quantityChanged = quantity.value.trim() !== opened.quantity
    if (name.value.trim() !== opened.name) change.name = name.value.trim()
    if (quantityChanged) change.quantity = quantityValue
    if (quantityChanged || unit.value !== opened.unit) {
      change.unit = quantityValue === null ? null : unit.value
    }
    if (note.value.trim() !== opened.note) change.note = note.value.trim() || null
    return change
  }

  async function save(quantityValue: number | null) {
    const current = options.item?.()
    if (current) {
      const change = changes(quantityValue)
      // Nothing changed: no request.
      if (Object.keys(change).length > 0) await items.update(current.id, change)
      return
    }
    const id = await items.create(options.listId(), {
      name: name.value.trim(),
      quantity: quantityValue,
      unit: quantityValue === null ? null : unit.value,
      note: note.value.trim() || null,
    })
    if (id) options.onAdded?.(id)
  }

  // Shows the errors of the form, as saving does. Returns the parsed
  // quantity, or null if the form is invalid.
  function validate(): { quantity: number | null } | null {
    tried.value = true
    const parsed = parsedQuantity.value
    if (invalid.value || !parsed.ok) return null
    return { quantity: parsed.value }
  }

  /**
   * Validates an edit and returns what changed since the opening (possibly
   * nothing), without saving: for a caller that sends the change itself,
   * e.g. together with a move. Null if the form is invalid (the errors show)
   * or a save is still running, so the change does not go out twice.
   */
  function editChanges(): ItemChange | null {
    if (submitting.value) return null
    const valid = validate()
    return valid && changes(valid.quantity)
  }

  /**
   * Validates and submits the form. Returns true when saving succeeded (or an
   * edit had no changes) so the caller can close the form.
   */
  async function submit(): Promise<boolean> {
    const valid = validate()
    if (!valid || submitting.value) return false
    submitting.value = true
    try {
      await save(valid.quantity)
      return true
    } finally {
      submitting.value = false
    }
  }

  return {
    name,
    quantity,
    unit,
    note,
    nameError,
    quantityError,
    noteError,
    submitting,
    dirty,
    submit,
    editChanges,
    clear,
    applySuggestion,
  }
}
