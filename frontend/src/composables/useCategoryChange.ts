import { useI18n } from 'vue-i18n'

import { resolveCategory } from '@/composables/useItemCategories'
import type { CategoryAssignment, ItemCategory } from '@/services/itemCategory/categories'
import { formButtonOf } from '@/services/rowControl'
import { suggestionHistoryKey } from '@/services/suggestions'
import { hlcParts, parseHLC, type HLC } from '@/services/sync/hlc'
import { useItemsStore } from '@/stores/items'
import { useSuggestionsStore } from '@/stores/suggestions'
import { useToastsStore } from '@/stores/toasts'

/** A category that was assigned, and the way back. */
export interface CategoryChange {
  /**
   * Whether the name is in another category now. False if someone only
   * confirmed by hand what the word list says.
   */
  moved: boolean
  /**
   * Assigns what was there before, as a new change (ADR 0020). Does nothing if
   * this change no longer counts, e.g. because someone else chose since.
   */
  undo: () => Promise<void>
}

/** What "Undo" needs to know besides the category. */
export interface CategoryUndo {
  /** The item the change was made at: its row takes the focus afterwards. */
  itemId?: string
  /** What else the change did: puts the item back where it was; checks itself whether it still may. */
  place?: () => Promise<void>
}

// The part of the clock that says which tab made the change.
function nodeOf(clock: string): string | null {
  const parsed = parseHLC(clock)
  return parsed && hlcParts(parsed).node
}

// The clock of the last change of this tab per household and name. Shared by
// everything that uses useCategoryChange; one short string for each name
// someone assigned since the page loaded.
const lastOwnClocks = new Map<string, HLC>()

const ownClockKey = (groupId: string, name: string) => `${groupId} ${suggestionHistoryKey(name)}`

/**
 * Changes the category of an item name for the whole household: from the item
 * form, from "Zuordnen" and by dragging (#139). Works offline; a
 * refusal reaches useItemRejections.
 */
export function useCategoryChange() {
  const { t } = useI18n()
  const items = useItemsStore()
  const suggestions = useSuggestionsStore()
  const toasts = useToastsStore()

  function assignmentOf(groupId: string, name: string): CategoryAssignment | undefined {
    return items.pendingCategoryOf(groupId, name) ?? suggestions.assignmentOf(groupId, name)
  }

  // Assigns and remembers the clock as the last one of this tab.
  async function assign(
    groupId: string,
    name: string,
    category: ItemCategory | null,
  ): Promise<HLC | null> {
    const clock = await items.setCategory(groupId, name, category)
    if (clock !== null) lastOwnClocks.set(ownClockKey(groupId, name), clock)
    return clock
  }

  /** Whether assigning this (null: back to automatic) differs from what is assigned. */
  function wouldChange(groupId: string, name: string, category: ItemCategory | null): boolean {
    return (assignmentOf(groupId, name)?.category ?? null) !== category
  }

  /**
   * Assigns the category without a message, for a caller that shows its own.
   * Null if there was nothing to change.
   */
  async function assignCategory(
    groupId: string,
    name: string,
    category: ItemCategory | null,
  ): Promise<CategoryChange | null> {
    if (!wouldChange(groupId, name, category)) return null
    const before = assignmentOf(groupId, name)
    const clock = await assign(groupId, name, category)
    if (clock === null) return null

    // Whether an assignment is this change. The server lowers the clock of a
    // device that runs more than five minutes ahead and keeps only its node.
    // The node says no more than "this tab", so it must also be the last
    // change of the tab; and the category must match, as an earlier one of
    // the tab counts again if the server refused this one.
    const isThisChange = (assignment: CategoryAssignment): boolean =>
      assignment.clock === clock ||
      (assignment.clock < clock &&
        assignment.category === category &&
        nodeOf(assignment.clock) === nodeOf(clock) &&
        lastOwnClocks.get(ownClockKey(groupId, name)) === clock)

    const undo = async () => {
      const now = assignmentOf(groupId, name)
      if (!now || !isThisChange(now)) return
      // While this change waits in the outbox it hides what the server has,
      // which others may have changed since, or which loaded only afterwards.
      const confirmed = suggestions.assignmentOf(groupId, name)
      if (confirmed && confirmed.clock > clock) return
      const loadedSince =
        confirmed && !isThisChange(confirmed) && (!before || confirmed.clock > before.clock)
      await assign(groupId, name, (loadedSince ? confirmed : before)?.category ?? null)
    }

    const categoryBefore = resolveCategory(name, before?.category).category
    return { moved: categoryBefore !== resolveCategory(name, category).category, undo }
  }

  /**
   * Assigns the category and offers "Undo" in a toast if the name moved to
   * another category. `undo.place` runs with it, whether or not the category
   * may still be taken back.
   */
  async function changeCategory(
    groupId: string,
    name: string,
    category: ItemCategory | null,
    undo: CategoryUndo = {},
  ): Promise<void> {
    const change = await assignCategory(groupId, name, category)
    if (!change?.moved) return
    toasts.show({
      kind: 'success',
      text: t('list.category.changed', {
        name,
        category: t(`itemCategories.${resolveCategory(name, category).category}`),
      }),
      detail: t('list.category.changedDetail'),
      actionLabel: t('list.category.undo'),
      focusAfterAction: () => (undo.itemId === undefined ? null : formButtonOf(undo.itemId)),
      onEnd: (reason) => {
        if (reason !== 'action') return
        void change.undo()
        void undo.place?.()
      },
    })
  }

  return { wouldChange, assignCategory, changeCategory }
}
