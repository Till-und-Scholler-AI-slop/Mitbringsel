import { computed, ref, shallowRef, watch, type ComputedRef, type Ref } from 'vue'
import { useI18n } from 'vue-i18n'

import { rememberTarget } from '@/services/recentTargets'
import { needsOf, type MergeText } from '@/services/recipeMerge'
import {
  chosenRows,
  sheetRows,
  toggleAll as toggledAll,
  type HandAmount,
  type SheetRow,
} from '@/services/recipeToList'
import { useItemsStore } from '@/stores/items'
import type { Recipe } from '@/types/api'

import { useLineFormat } from './useLineFormat'
import type { ListTarget } from './useListTargets'

/** What went on which list, for the message afterwards. */
export interface AddedResult {
  target: ListTarget
  /** The number of ingredients, and how many of them raised an item. */
  count: number
  raised: number
}

/**
 * Whether the store knows what is on the chosen list. Until then nothing can
 * be added: everything would count as new. `none`: no list is chosen.
 */
export type TargetListState = 'none' | 'loading' | 'failed' | 'known'

export interface AddToList {
  /** One row per ingredient, for the list as it is right now. */
  rows: ComputedRef<SheetRow[]>
  listState: ComputedRef<TargetListState>
  /** Tries again to load the chosen list. */
  loadList(): void
  /** What the user selected and deselected; a new map with every change. */
  chosen: Readonly<Ref<ReadonlyMap<string, boolean>>>
  choose(key: string, chosen: boolean): void
  toggleAll(): void
  /** Sets the amount in the unit the row shows, and selects the row. */
  setAmount(key: string, quantity: number): void
  /**
   * The same for every key stroke in the amount. null: the text is no amount;
   * the amount and the selection from before the `first` key stroke are back.
   */
  typeAmount(key: string, quantity: number | null, first: boolean): void
  resetAmount(key: string): void
  /** The amounts changed for another number of servings. */
  staleCount: ComputedRef<number>
  /** Takes those from the recipe again. */
  recalculate(): void
  /**
   * Puts the chosen ingredients on the list. null: nothing was sent, as
   * there was nothing to send, a tap before did it, or storing failed.
   */
  submit(): Promise<AddedResult | null>
  /** From the first tap on, and until reset() if it worked. */
  busy: ComputedRef<boolean>
  /** Storing the last submit() failed. */
  failed: Readonly<Ref<boolean>>
  /** Forgets every choice: the sheet opens again. */
  reset(): void
}

// A copy of the map with this value for the key, or without it.
function withEntry<T>(map: ReadonlyMap<string, T>, key: string, value: T | undefined) {
  const next = new Map(map)
  if (value === undefined) next.delete(key)
  else next.set(key, value)
  return next
}

/**
 * The state of the sheet "Auf die Liste" (#460): it holds only what the user
 * decided and computes everything else from the recipe and the open items of
 * the list. So a change of someone else shows at once, and submit() never
 * writes an old total over it. The rules are in services/recipeToList.ts.
 */
export function useAddToList(
  recipe: Readonly<Ref<Recipe | null>>,
  servings: Readonly<Ref<number>>,
  target: Readonly<Ref<ListTarget | null>>,
): AddToList {
  const { t } = useI18n()
  const format = useLineFormat()
  const items = useItemsStore()

  const chosen = shallowRef<ReadonlyMap<string, boolean>>(new Map())
  const amounts = shallowRef<ReadonlyMap<string, HandAmount>>(new Map())
  const failed = ref(false)

  const targetId = computed(() => target.value?.list.id ?? null)

  const listState = computed<TargetListState>(() => {
    const id = targetId.value
    if (id === null) return 'none'
    if (items.knows(id)) return 'known'
    return items.statusOf(id) === 'error' ? 'failed' : 'loading'
  })

  function loadList() {
    if (targetId.value !== null) void items.load(targetId.value)
  }
  // Also a list the store knows, like the list view: it may be outdated.
  watch(targetId, loadList, { immediate: true })

  const text = computed<MergeText>(() => ({
    ...format.value,
    share: (amount, title) => t('recipes.merge.share', { amount, title }),
  }))

  const needs = computed(() => {
    if (!recipe.value) return []
    const { ingredients, servings: from, locale } = recipe.value
    return needsOf(ingredients, { from, to: servings.value }, format.value, locale)
  })

  const currentRows = computed(() => {
    if (!recipe.value) return []
    const open =
      listState.value === 'known' && targetId.value !== null
        ? items.openItems(targetId.value)
        : null
    const choices = { chosen: chosen.value, amounts: amounts.value }
    return sheetRows(needs.value, open, choices, recipe.value, text.value)
  })

  // The rows that are being stored, only to look at: the list has them
  // already, so the sheet would add them up a second time before it closes.
  const sent = shallowRef<SheetRow[] | null>(null)
  const busy = computed(() => sent.value !== null)
  const rows = computed(() => sent.value ?? currentRows.value)

  function choose(key: string, value: boolean) {
    chosen.value = new Map(chosen.value).set(key, value)
  }

  function toggleAll() {
    chosen.value = toggledAll(currentRows.value)
  }

  function setAmount(key: string, quantity: number) {
    const row = currentRows.value.find((r) => r.key === key)
    if (!row) return
    const { unit } = row.wanted
    // Back at the recipe's amount it follows the servings again.
    const same = quantity === row.need.quantity && unit === row.need.unit
    const hand = same ? undefined : { quantity, unit, servings: servings.value }
    amounts.value = withEntry(amounts.value, key, hand)
    if (!row.chosen) choose(key, true)
  }

  // What the user had decided about the row when they began to type.
  let beforeTyping: { hand: HandAmount | undefined; chosen: boolean | undefined } | null = null

  function typeAmount(key: string, quantity: number | null, first: boolean) {
    if (first) beforeTyping = { hand: amounts.value.get(key), chosen: chosen.value.get(key) }
    if (quantity !== null) {
      setAmount(key, quantity)
    } else if (beforeTyping) {
      amounts.value = withEntry(amounts.value, key, beforeTyping.hand)
      // Unchanged, the map stays: a new one says that the user chose something.
      if (chosen.value.get(key) !== beforeTyping.chosen) {
        chosen.value = withEntry(chosen.value, key, beforeTyping.chosen)
      }
    }
  }

  function resetAmount(key: string) {
    amounts.value = withEntry(amounts.value, key, undefined)
  }

  const isStale = (hand: HandAmount | undefined) =>
    hand !== undefined && hand.servings !== servings.value

  const staleCount = computed(
    () => rows.value.filter((row) => row.changed && isStale(amounts.value.get(row.key))).length,
  )

  function recalculate() {
    amounts.value = new Map([...amounts.value].filter(([, hand]) => !isStale(hand)))
  }

  async function submit(): Promise<AddedResult | null> {
    const to = target.value
    if (busy.value || !to || !recipe.value) return null
    // Read now, and no await before addBatch: a row holds the new total of
    // an item, and an old one would undo what someone else just changed.
    // While the list is unknown no row has a result, so nothing is sent.
    const batch = chosenRows(currentRows.value)
    if (batch.length === 0) return null
    sent.value = currentRows.value
    failed.value = false
    try {
      await items.addBatch(to.list.id, recipe.value, batch)
    } catch {
      // The sheet says so and stays open.
      sent.value = null
      failed.value = true
      return null
    }
    rememberTarget(to.list.id)
    const raised = batch.filter((row) => row.kind === 'update').length
    return { target: to, count: batch.length, raised }
  }

  function reset() {
    chosen.value = new Map()
    amounts.value = new Map()
    sent.value = null
    failed.value = false
  }

  return {
    rows,
    listState,
    loadList,
    chosen,
    choose,
    toggleAll,
    setAmount,
    typeAmount,
    resetAmount,
    staleCount,
    recalculate,
    submit,
    busy,
    failed,
    reset,
  }
}
